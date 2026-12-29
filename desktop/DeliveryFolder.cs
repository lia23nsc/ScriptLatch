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
        public sealed class Item {
            public string path { get; set; }
            public string action { get; set; }
            public long size { get; set; }
            public long modified { get; set; }
        }
        public string folder { get; set; }
        public string filename { get; set; }
        public Item[] items { get; set; }
        private const StringComparison Same=StringComparison.OrdinalIgnoreCase;
        private static readonly Regex UnsafeName=new Regex(
            @"[\x00-\x1f<>:""/\\|?*\u202a-\u202e\u2066-\u2069]|[. ]\z|^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)",
            RegexOptions.IgnoreCase|RegexOptions.CultureInvariant);

        private static void CheckName(string part)
        {
            if(string.IsNullOrEmpty(part) || UnsafeName.IsMatch(part))
                throw new InvalidDataException("文件或目录名称无效，请检查项目路径。");
        }

        internal static void CheckDirectory(string path)
        {
            var attrs=File.GetAttributes(path);
            if((attrs & (FileAttributes.Directory|FileAttributes.ReparsePoint))!=FileAttributes.Directory)
                throw new InvalidDataException("项目路径包含链接或重定向目录，请选择实际的本地文件夹。");
        }

        private static void CheckFile(string path,Item item)
        {
            var file=new FileInfo(path);
            if(!file.Exists || (file.Attributes & FileAttributes.ReparsePoint)!=0 || file.Length!=item.size ||
               Math.Abs(new DateTimeOffset(file.LastWriteTimeUtc).ToUnixTimeMilliseconds()-item.modified)>1)
                throw new InvalidDataException("文件已变化、为链接或不可用，请重新选择文件夹。"+item.path);
        }

        private string Source(string[] fullPaths,CancellationToken cancel,out long bytes)
        {
            CheckName(folder);
            CheckName(filename);
            if(!filename.EndsWith(".exe",Same) || items==null || items.Length==0 ||
                items.Length>10000 || items.Length!=fullPaths.Length) throw new InvalidDataException("交付清单不完整。");
            var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string root=null;
            bytes=0;
            bool hasScript=false;
            for(int i=0;i<items.Length;i++) {
                cancel.ThrowIfCancellationRequested();
                var item=items[i];
                if(item==null || string.IsNullOrEmpty(item.path) || item.path.Length>180 || !seen.Add(item.path))
                    throw new InvalidDataException("交付清单包含重名或无效路径。");
                foreach(string part in item.path.Split('/')) CheckName(part);
                string path=fullPaths[i], suffix="\\"+item.path.Replace('/','\\');
                if(String.IsNullOrEmpty(path) || !Regex.IsMatch(path,@"^[a-zA-Z]:\\") ||
                   !path.EndsWith(suffix,Same) || !path.Equals(Path.GetFullPath(path),Same))
                    throw new InvalidDataException("无法识别本地目录，请用「选择文件夹」重新导入。");
                if(root==null) {
                    root=path.Substring(0,path.Length-suffix.Length);
                    if(!folder.Equals(Path.GetFileName(root),Same) || Directory.GetParent(root)==null)
                        throw new InvalidDataException("请选择单个项目文件夹，不要选择盘符。");
                    for(var dir=new DirectoryInfo(root);dir!=null;dir=dir.Parent) CheckDirectory(dir.FullName);
                }
                if(!path.Equals(root+suffix,Same))
                    throw new InvalidDataException("所选文件不在同一项目目录内，请重新导入。");
                if(item.action=="external") bytes=checked(bytes+item.size);
                else if(item.action=="encrypt") hasScript=true;
                else throw new InvalidDataException("交付清单中出现未确认的文件。");
            }
            if(!hasScript) throw new InvalidDataException("缺少加密文件。");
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

        internal static string Write(string message,string[] paths,string launcher,CancellationToken cancel,Action<int> progress)
        {
            int split=message.IndexOf('\n');
            if(split<1 || split>5*1024*1024 || message.Length-split>36*1024*1024)
                throw new InvalidDataException("交付数据无效或过大。");
            var js=new JavaScriptSerializer {MaxJsonLength=5*1024*1024,RecursionLimit=8};
            var job=js.Deserialize<DeliveryFolder>(message.Substring(0,split));
            var trailer=Convert.FromBase64String(message.Substring(split+1));
            if(trailer.Length<60 || BitConverter.ToInt32(trailer,trailer.Length-12)!=trailer.Length-44 ||
                System.Text.Encoding.ASCII.GetString(trailer,trailer.Length-8,8)!="SLPKG1\r\n")
                throw new InvalidDataException("加密包不完整，请重新生成。");
            return job.Copy(paths,launcher,trailer,cancel,progress);
        }

        private string Copy(string[] paths,string launcher,byte[] trailer,CancellationToken cancel,Action<int> progress)
        {
            long bytes;
            string root=Source(paths,cancel,out bytes);
            string parent=Path.GetDirectoryName(root);
            var directories=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var checkedDirs=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for(int i=0;i<items.Length;i++) {
                cancel.ThrowIfCancellationRequested();
                for(string dir=Path.GetDirectoryName(paths[i]);!root.Equals(dir,Same);dir=Path.GetDirectoryName(dir)) {
                    if(checkedDirs.Add(dir)) CheckDirectory(dir);
                    if(items[i].action=="external") directories.Add(dir);
                }
                CheckFile(paths[i],items[i]);
            }
            Inspect(root,directories,cancel);
            long required=checked(bytes+new FileInfo(launcher).Length+trailer.Length);
            if(new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace<required)
                throw new InvalidDataException("原目录所在磁盘空间不足，独立副本至少需要 "+Math.Ceiling(required/1048576d)+" MB。");
            string stage=Path.Combine(parent,".sl-"+Guid.NewGuid().ToString("N").Substring(0,12)+".partial");
            var createdFiles=new List<string>();
            var createdDirs=new Stack<string>();
            if(Directory.Exists(stage)) throw new IOException();
            Directory.CreateDirectory(stage);
            createdDirs.Push(stage);
            try {
                // Parents first, so cleanup can remove children first without recursive deletion.
                var ordered=new List<string>(directories);
                ordered.Sort(StringComparer.OrdinalIgnoreCase);
                foreach(var dir in ordered) {
                    cancel.ThrowIfCancellationRequested();
                    string output=stage+dir.Substring(root.Length);
                    Directory.CreateDirectory(output);
                    createdDirs.Push(output);
                    CheckDirectory(output);
                }
                var buffer=new byte[1024*1024];
                long copied=0;
                int last=-1;
                for(int i=0;i<items.Length;i++) {
                    cancel.ThrowIfCancellationRequested();
                    var item=items[i];
                    if(item.action!="external") continue;
                    string target=Path.Combine(stage,item.path);
                    CheckDirectory(Path.GetDirectoryName(target));
                    CheckFile(paths[i],item);
                    using(var from=new FileStream(paths[i],FileMode.Open,FileAccess.Read,FileShare.Read,65536,FileOptions.SequentialScan))
                    using(var to=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                        createdFiles.Add(target);
                        int count;
                        while((count=from.Read(buffer,0,buffer.Length))>0) {
                            cancel.ThrowIfCancellationRequested();
                            to.Write(buffer,0,count);
                            copied+=count;
                            int percent=(int)(copied*99d/Math.Max(1,bytes));
                            if(percent!=last) progress(last=percent);
                        }
                        if(to.Length!=item.size) throw new IOException();
                        CheckFile(paths[i],item);
                    }
                    File.SetLastWriteTimeUtc(target,File.GetLastWriteTimeUtc(paths[i]));
                }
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
    }
}
