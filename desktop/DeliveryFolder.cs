using System;
using System.Collections.Generic;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace ScriptLatch.Desktop
{
    // File paths come from WebView2's disk-backed File objects. The page supplies
    // relative names and selections, never an output path or a directory to walk.
    internal sealed class DeliveryFolder
    {
        public class Item {
            public string path { get; set; }
            public string action { get; set; }
            public long size { get; set; }
            public long modified { get; set; }
            public uint? crc { get; set; }
        }
        public sealed class Archive : Item {
            public string prefix { get; set; }
            public bool standalone { get; set; }
        }
        public Archive archive { get; set; }
        public string folder { get; set; }
        public string filename { get; set; }
        // A per-build data key, never the issuer key. Received only from the
        // installed workbench and never written to the project or a log.
        public string dataKey { get; set; }
        public Item[] items { get; set; }
        private const StringComparison Same=StringComparison.OrdinalIgnoreCase;
        private static readonly Regex UnsafeName=new Regex(
            @"[\x00-\x1f<>:""/\\|?*\u202a-\u202e\u2066-\u2069]|[. ]\z|^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)",
            RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);

        internal static void CheckName(string part)
        {
            if(string.IsNullOrEmpty(part) || UnsafeName.IsMatch(part))
                throw new InvalidDataException("文件或目录名称无效，请检查项目路径。");
        }

        internal static void CheckDirectory(string path)
        {
            ProjectFiles.Check(path,true);
        }

        internal static void CheckPath(string path)
        {
            if(string.IsNullOrEmpty(path) || path.Length>180)
                throw new InvalidDataException("项目中的相对路径无效或长于 180 个字符。");
            foreach(string part in path.Split('/')) CheckName(part);
        }

        private static bool CheckFile(string path,Item item)
        {
            bool cloud=ProjectFiles.Check(path,false);
            var file=new FileInfo(path);
            if(!file.Exists || file.Length!=item.size ||
               Math.Abs(new DateTimeOffset(file.LastWriteTimeUtc).ToUnixTimeMilliseconds()-item.modified)>1)
                throw new InvalidDataException("文件已变化或不可用，请重新选择项目。"+item.path);
            return cloud;
        }

        private string Anchor(string path,string relative,bool standalone)
        {
            string suffix="\\"+relative.Replace('/','\\');
            if(String.IsNullOrEmpty(path) || !Regex.IsMatch(path,@"^[a-zA-Z]:\\") ||
               !path.EndsWith(suffix,Same) || !path.Equals(Path.GetFullPath(path),Same))
                throw new InvalidDataException("无法识别本地目录，请重新选择本机文件夹或 ZIP。");
            if(standalone) {
                if(!relative.Equals(Path.GetFileName(path),Same) || !folder.Equals(Path.GetFileNameWithoutExtension(path),Same))
                    throw new InvalidDataException("ZIP 文件名与导入项目不一致。");
                return Path.Combine(Path.GetDirectoryName(path),folder);
            }
            string root=path.Substring(0,path.Length-suffix.Length);
            if(!folder.Equals(Path.GetFileName(root),Same) || Directory.GetParent(root)==null)
                throw new InvalidDataException("请选择单个项目文件夹，不要选择盘符。");
            return root;
        }

        private string Source(string[] fullPaths,CancellationToken cancel,out long bytes,out bool cloud)
        {
            CheckName(folder);
            if(items==null || items.Length>10000 || fullPaths.Length==0 ||
               (archive==null?items.Length:1)!=fullPaths.Length) throw new InvalidDataException("交付清单不完整。");
            var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string root=null;
            bytes=0;
            cloud=false;
            if(archive!=null) {
                CheckPath(archive.path);
                if(!archive.path.EndsWith(".zip",Same)) throw new InvalidDataException("请重新选择 ZIP。");
                root=Anchor(fullPaths[0],archive.path,archive.standalone);
                cloud=ProjectFiles.CheckParents(Path.GetDirectoryName(fullPaths[0]));
                cloud|=CheckFile(fullPaths[0],archive);
            }
            for(int i=0;i<items.Length;i++) {
                cancel.ThrowIfCancellationRequested();
                var item=items[i];
                if(item==null || item.size<0 || !seen.Add(item.path))
                    throw new InvalidDataException("交付清单包含重名或无效路径。");
                CheckPath(item.path);
                if(archive==null) {
                    if(root==null) {
                        root=Anchor(fullPaths[i],item.path,false);
                        cloud=ProjectFiles.CheckParents(root);
                    }
                    if(!fullPaths[i].Equals(root+"\\"+item.path.Replace('/','\\'),Same))
                        throw new InvalidDataException("所选文件不在同一项目目录内，请重新导入。");
                }
                if(item.action=="external") bytes=checked(bytes+item.size);
                else if(item.action=="encrypt" && dataKey!=null) bytes=checked(bytes+DataBlocks.Length(item.size));
                else if(item.action!="encrypt" && !(archive!=null && item.action=="exclude"))
                    throw new InvalidDataException("交付清单中出现未确认的文件。");
            }
            return root;
        }

        // Keep real empty folders, but do not reproduce excluded or encrypted-only trees.
        private static bool Inspect(string source,HashSet<string> dirs,CancellationToken cancel)
        {
            cancel.ThrowIfCancellationRequested();
            CheckDirectory(source);
            var children=Directory.GetDirectories(source);
            bool keep=dirs.Contains(source) || (children.Length==0 && Directory.GetFiles(source).Length==0);
            foreach(var dir in children) {
                string name=Path.GetFileName(dir);
                if(!dirs.Contains(dir) && (name.StartsWith(".") || name.Equals("__pycache__",Same))) continue;
                if(Inspect(dir,dirs,cancel)) {
                    CheckName(name);
                    dirs.Add(dir);
                    keep=true;
                }
            }
            return keep;
        }

        // Check the selected files only. Excluded files need not be available locally.
        private bool CheckFiles(string root,string[] paths,HashSet<string> directories,CancellationToken cancel)
        {
            var checkedDirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool cloud=false;
            for(int i=0;i<items.Length;i++) {
                cancel.ThrowIfCancellationRequested();
                for(string dir=Path.GetDirectoryName(paths[i]);!root.Equals(dir,Same);dir=Path.GetDirectoryName(dir)) {
                    if(checkedDirs.Add(dir)) cloud|=ProjectFiles.Check(dir,true);
                    if(directories!=null && items[i].action=="external") directories.Add(dir);
                }
                cloud|=CheckFile(paths[i],items[i]);
            }
            return cloud;
        }

        private static DeliveryFolder ReadJob(string text)
        {
            var js=new JavaScriptSerializer {MaxJsonLength=5*1024*1024,RecursionLimit=8};
            return js.Deserialize<DeliveryFolder>(text);
        }

        internal static object Preflight(string text,int id,string[] paths,CancellationToken cancel)
        {
            var job=ReadJob(text);
            long bytes;
            bool cloud;
            string root=job.Source(paths,cancel,out bytes,out cloud);
            if(job.archive==null) {
                cloud|=job.CheckFiles(root,paths,null,cancel);
            } else if(job.items.Length>0) {
                using(new ArchiveFiles(paths[0],job.archive.prefix,job.items,cancel)) {}
            }
            long free=new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace;
            return new {type="inspected",id,cloud,free};
        }

        internal static string Write(string message,string[] paths,string launcher,CancellationToken cancel,Action<int> progress)
        {
            int split=message.IndexOf('\n');
            if(split<1 || split>5*1024*1024 || message.Length-split>36*1024*1024)
                throw new InvalidDataException("交付数据无效或过大。");
            var job=ReadJob(message.Substring(0,split));
            var trailer=Convert.FromBase64String(message.Substring(split+1));
            if(trailer.Length<60 || BitConverter.ToInt32(trailer,trailer.Length-12)!=trailer.Length-44 ||
                System.Text.Encoding.ASCII.GetString(trailer,trailer.Length-8,8)!="SLPKG1\r\n")
                throw new InvalidDataException("加密包不完整，请重新生成。");
            return job.Copy(paths,launcher,trailer,cancel,progress);
        }

        private string Copy(string[] paths,string launcher,byte[] trailer,CancellationToken cancel,Action<int> progress)
        {
            CheckName(filename);
            if(!filename.EndsWith(".exe",Same) || items==null || items.Length==0) throw new InvalidDataException("交付清单不完整。");
            long bytes;
            bool cloud;
            string root=Source(paths,cancel,out bytes,out cloud);
            if(!Array.Exists(items,item=>item.action=="encrypt")) throw new InvalidDataException("缺少加密文件。");
            using(var zip=archive==null?null:new ArchiveFiles(paths[0],archive.prefix,items,cancel)) {
                return CopyToSibling(paths,root,bytes,zip,launcher,trailer,cancel,progress);
            }
        }

        private string CopyToSibling(string[] paths,string root,long bytes,ArchiveFiles zip,string launcher,
                                     byte[] trailer,CancellationToken cancel,Action<int> progress)
        {
            string parent=Path.GetDirectoryName(root);
            var dirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool hasExternal=Array.Exists(items,item=>item.action=="external");
            if(zip==null) {
                CheckFiles(root,paths,dirs,cancel);
                if(hasExternal) Inspect(root,dirs,cancel);
            } else if(hasExternal) {
                foreach(var name in zip.Directories) AddParents(name,dirs,root);
                foreach(var item in items)
                    if(item.action=="external") AddParents(Path.GetDirectoryName(item.path),dirs,root);
            }
            var directories=new List<string>(dirs);
            directories.Sort(StringComparer.OrdinalIgnoreCase);
            long required=checked(bytes+new FileInfo(launcher).Length+trailer.Length);
            if(dataKey!=null && bytes>(17L<<40)) throw new InvalidDataException("交付文件过大。");
            if(new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace<required)
                throw new InvalidDataException("原目录所在磁盘空间不足，独立副本至少需要 "+Math.Ceiling(required/1048576d)+" MB。");
            string stage=Path.Combine(parent,".sl-"+Guid.NewGuid().ToString("N").Substring(0,12)+".partial");
            var createdFiles=new List<string>();
            var createdDirs=new Stack<string>();
            if(Directory.Exists(stage)) throw new IOException();
            ProjectFiles.CheckParents(parent);
            Directory.CreateDirectory(stage);
            createdDirs.Push(stage);
            try {
                CheckDirectory(stage);
                foreach(var dir in directories) {
                    cancel.ThrowIfCancellationRequested();
                    string output=stage+dir.Substring(root.Length);
                    CheckDirectory(Path.GetDirectoryName(output));
                    Directory.CreateDirectory(output);
                    createdDirs.Push(output);
                    CheckDirectory(output);
                }
                var buffer=new byte[1024*1024];
                long copied=0;
                int last=-1;
                Action<int> moved=count=>{
                    copied+=count;
                    int percent=(int)(copied*99d/Math.Max(1,bytes));
                    if(percent!=last) progress(last=percent);
                };
                if(dataKey!=null) {
                    var key=Convert.FromBase64String(dataKey);
                    dataKey=null;
                    if(key.Length!=32) throw new InvalidDataException("加密数据参数错误。");
                    string target=Path.Combine(stage,Path.ChangeExtension(filename,".sldata"));
                    try {
                        CheckDirectory(stage);
                        using(var to=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                            createdFiles.Add(target);
                            int index=0;
                            for(int i=0;i<items.Length;i++) {
                                cancel.ThrowIfCancellationRequested();
                                var item=items[i];
                                if(item.action!="encrypt") continue;
                                if(zip==null) CheckFile(paths[i],item);
                                uint crc=uint.MaxValue;
                                using(var from=zip!=null?zip.Open(item.path):new FileStream(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.SequentialScan)) {
                                    DataBlocks.Encrypt(from,to,key,index++,item.size,chunk=>{
                                        cancel.ThrowIfCancellationRequested();
                                        if(zip!=null) crc=ArchiveFiles.UpdateCrc(crc,chunk,chunk.Length);
                                        moved(chunk.Length+DataBlocks.Overhead);
                                    });
                                }
                                if(zip==null) CheckFile(paths[i],item);
                                else if((~crc)!=item.crc) throw new InvalidDataException("加密文件校验失败。"+item.path);
                            }
                        }
                    } finally {Array.Clear(key,0,key.Length);}
                }
                for(int i=0;i<items.Length;i++) {
                    cancel.ThrowIfCancellationRequested();
                    var item=items[i];
                    if(item.action!="external") continue;
                    string target=Path.Combine(stage,item.path);
                    CheckDirectory(Path.GetDirectoryName(target));
                    if(zip==null) CheckFile(paths[i],item);
                    using(var from=zip!=null?zip.Open(item.path):new FileStream(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.SequentialScan))
                    using(var to=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                        createdFiles.Add(target);
                        uint crc=uint.MaxValue;
                        int count;
                        while((count=from.Read(buffer,0,buffer.Length))>0) {
                            cancel.ThrowIfCancellationRequested();
                            if(count>item.size-to.Position) throw new InvalidDataException("文件长度异常，交付已停止。");
                            if(zip!=null) crc=ArchiveFiles.UpdateCrc(crc,buffer,count);
                            to.Write(buffer,0,count);
                            moved(count);
                        }
                        if(to.Length!=item.size || (zip!=null && (~crc)!=item.crc))
                            throw new InvalidDataException("外置文件校验失败，未生成交付目录。"+item.path);
                        if(zip==null) CheckFile(paths[i],item);
                    }
                    if(zip==null) File.SetLastWriteTimeUtc(target,File.GetLastWriteTimeUtc(paths[i]));
                }
                if(zip!=null) CheckFile(paths[0],archive);
                CheckDirectory(stage);
                // Always attach the encrypted payload to the locally installed launcher.
                string exe=Path.Combine(stage,filename);
                using(var to=new FileStream(exe,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    createdFiles.Add(exe);
                    using(var template=File.OpenRead(launcher)) template.CopyTo(to);
                    to.Write(trailer,0,trailer.Length);
                }
                for(int n=1;;n++) {
                    cancel.ThrowIfCancellationRequested();
                    string dest=root+"_交付"+(n==1?"":"_"+n);
                    if(Directory.Exists(dest) || File.Exists(dest)) continue;
                    try {Directory.Move(stage,dest);}
                    catch(IOException) {
                        if(Directory.Exists(dest) || File.Exists(dest)) continue;
                        throw;
                    }
                    return dest;
                }
            } catch {
                // Remove only entries that this job created, never recursively delete a user directory.
                try {
                    foreach(var path in createdFiles) File.Delete(path);
                    foreach(var path in createdDirs) Directory.Delete(path,false);
                } catch(Exception) {throw new InvalidDataException("未完成交付。临时目录可能正被占用，请检查 "+Path.GetFileName(stage));}
                throw;
            }
        }

        private static void AddParents(string name,HashSet<string> dirs,string root)
        {
            while(!string.IsNullOrEmpty(name) && dirs.Add(Path.Combine(root,name.Replace('/','\\'))))
                name=Path.GetDirectoryName(name);
        }
    }
}
