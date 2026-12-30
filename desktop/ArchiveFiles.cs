using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Threading;

namespace ScriptLatch.Desktop
{
    // Read the original archive under a read-only share. No protected script is
    // extracted onto disk. Only verified, selected external files are streamed out.
    internal sealed class ArchiveFiles : IDisposable
    {
        private readonly ZipArchive archive;
        private readonly Dictionary<string,ZipArchiveEntry> files=new Dictionary<string,ZipArchiveEntry>(StringComparer.Ordinal);
        internal readonly List<string> Directories=new List<string>();

        internal ArchiveFiles(string path,string prefix,DeliveryFolder.Item[] items,CancellationToken cancel)
        {
            var stream=new FileStream(path,FileMode.Open,FileAccess.Read,FileShare.Read,65536);
            try {
                archive=new ZipArchive(stream,ZipArchiveMode.Read,false,Encoding.GetEncoding(54936));
                if(prefix==null || (prefix!="" && (!prefix.EndsWith("/") || prefix.IndexOf('/')!=prefix.Length-1)))
                    throw new InvalidDataException("ZIP 根目录无效，请重新导入。");
                if(prefix!="") DeliveryFolder.CheckName(prefix.TrimEnd('/'));
                if(archive.Entries.Count>10000) throw new InvalidDataException("ZIP 超过 10000 项，请拆分项目。");
                var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                var parents=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(var entry in archive.Entries) {
                    cancel.ThrowIfCancellationRequested();
                    string name=entry.FullName.Replace('\\','/');
                    if(!name.StartsWith(prefix,StringComparison.Ordinal) ||
                       (entry.ExternalAttributes & 0x400)!=0 || ((entry.ExternalAttributes>>16)&0xf000)==0xa000)
                        throw new InvalidDataException("ZIP 路径不一致或包含链接。请用真实文件重新压缩。");
                    name=name.Substring(prefix.Length);
                    if(name.Length==0 && prefix!="") continue;
                    bool dir=name.EndsWith("/",StringComparison.Ordinal);
                    if(dir) name=name.Substring(0,name.Length-1);
                    DeliveryFolder.CheckPath(name);
                    if(!seen.Add(name)) throw new InvalidDataException("ZIP 含有重名文件或目录。");
                    for(int i=name.IndexOf('/');i>=0;i=name.IndexOf('/',i+1)) parents.Add(name.Substring(0,i));
                    if(dir) {
                        bool visible=Array.TrueForAll(name.Split('/'),part=>!part.StartsWith(".") &&
                            !part.Equals("__pycache__",StringComparison.OrdinalIgnoreCase));
                        if(visible) Directories.Add(name);
                    }
                    else files.Add(name,entry);
                }
                // Preserve real empty directories, never paths that only held excluded or encrypted files.
                Directories.RemoveAll(parents.Contains);
                foreach(string name in files.Keys)
                    if(parents.Contains(name)) throw new InvalidDataException("ZIP 内文件与目录同名。");
                if(files.Count!=items.Length) throw new InvalidDataException("ZIP 文件清单已变化，请重新选择。");
                foreach(var item in items) {
                    ZipArchiveEntry entry;
                    if(!files.TryGetValue(item.path,out entry) || entry.Length!=item.size || !item.crc.HasValue)
                        throw new InvalidDataException("ZIP 文件名、编码或长度不一致，请重新选择或先解压再导入。");
                }
            } catch {
                stream.Dispose();
                throw;
            }
        }

        internal Stream Open(string name) {return files[name].Open();}
        public void Dispose() {archive.Dispose();}

        // .NET Framework ZipArchive does not verify the ZIP entry CRC on read.
        private static readonly uint[] crcTable=MakeTable();
        private static uint[] MakeTable()
        {
            var table=new uint[256];
            for(uint n=0;n<256;n++) {
                uint v=n;
                for(int i=0;i<8;i++) v=(v&1)==1?(v>>1)^0xedb88320u:v>>1;
                table[n]=v;
            }
            return table;
        }
        internal static uint UpdateCrc(uint crc,byte[] data,int count)
        {
            for(int i=0;i<count;i++) crc=(crc>>8)^crcTable[(crc^data[i])&255];
            return crc;
        }
    }
}
