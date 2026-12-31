using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Web.Script.Serialization;

namespace ScriptLatch
{
    // A private file table is decoded only after the existing device-bound JWE opens.
    internal sealed class Payload : IDisposable
    {
        public class Index { public string key {get;set;} public Asset[] files {get;set;} }
        internal readonly Asset[] Files;
        private readonly byte[] bytes,key;
        private readonly ZipArchive zip;
        private readonly FileStream source;
        private readonly long[] offsets;
        internal long Total {get; private set;}

        internal Payload(Package package,byte[] plain)
        {
            bytes=plain;
            try {
                var info=package.Info;
                if(info.data==null) {
                    zip=new ZipArchive(new MemoryStream(bytes,false),ZipArchiveMode.Read);
                    if(zip.Entries.Count>512) throw new InvalidDataException("包内文件过多");
                    Files=zip.Entries.Select(e=>new Asset{path=e.FullName,size=e.Length}).ToArray();
                } else {
                    var json=new JavaScriptSerializer {MaxJsonLength=8*1024*1024,RecursionLimit=6};
                    var index=json.Deserialize<Index>(Package.Utf8.GetString(bytes));
                    key=Device.Decode(index.key);
                    Files=index.files;
                    if(key.Length!=32 || Files==null || Files.Length>10000)
                        throw new InvalidDataException("加密数据索引异常。");
                    offsets=new long[Files.Length];
                    source=new FileStream(Path.Combine(package.Root,info.data.path),FileMode.Open,FileAccess.Read,FileShare.Read);
                }
                var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(var item in info.assets) names.Add(item.path);
                long stored=0;
                for(int i=0;i<Files.Length;i++) {
                    var item=Files[i];
                    Package.CheckPath(item.path);
                    if(!names.Add(item.path) || item.size<0 || item.size>(zip==null?16L<<40:Package.MaxBytes)-Total)
                        throw new InvalidDataException("包内文件重名或大小无效。");
                    Total+=item.size;
                    if(zip==null) {
                        offsets[i]=stored;
                        stored+=DataBlocks.Length(item.size);
                    }
                }
                if(Files.Length==0 || names.Count>10000 || (!info.view && !Files.Any(f=>f.path==info.entry)))
                    throw new InvalidDataException("缺少入口或文件清单无效。");
                if(source!=null && (stored!=source.Length || stored!=info.data.size))
                    throw new InvalidDataException("加密数据文件大小与清单不符。");
            } catch {Dispose();throw;}
        }

        // Scripts are prepared sequentially. The viewer opens only its selected item.
        internal Stream Open(int index)
        {
            if(zip==null) return new BlockStream(source,key,index,offsets[index],Files[index].size);
            return zip.Entries[index].Open();
        }

        internal Stream Seekable(int index)
        {
            if(zip==null) return Open(index);
            var buffer=new byte[Files[index].size];
            using(var item=Open(index)) {
                DataBlocks.ReadAll(item,buffer);
                if(item.ReadByte()!=-1) throw new InvalidDataException("资料长度异常。");
            }
            return new ClearStream(buffer);
        }

        private sealed class ClearStream : MemoryStream
        {
            private readonly byte[] buffer;
            public ClearStream(byte[] value):base(value,false) {buffer=value;}
            protected override void Dispose(bool disposing)
            {
                Array.Clear(buffer,0,buffer.Length);
                base.Dispose(disposing);
            }
        }

        public void Dispose()
        {
            if(zip!=null) zip.Dispose();
            if(source!=null) source.Dispose();
            if(key!=null) Array.Clear(key,0,key.Length);
            Array.Clear(bytes,0,bytes.Length);
        }
    }

    // Seekable authenticated reads let Windows PDF render a page without an
    // unencrypted temporary file or a full in-memory copy of a large document.
    internal sealed class BlockStream : Stream
    {
        private readonly FileStream source;
        private readonly byte[] key;
        private readonly int index;
        private readonly long start,size;
        private long position,loaded=-1;
        private byte[] buffer;
        private bool closed;
        internal BlockStream(FileStream file,byte[] dataKey,int number,long offset,long length)
        {
            source=file; key=dataKey; index=number; start=offset; size=length;
        }

        public override bool CanRead { get {return !closed;} }
        public override bool CanWrite { get {return false;} }
        public override bool CanSeek { get {return !closed;} }
        public override long Length { get {return size;} }
        public override long Position {
            get {return position;}
            set {if(value<0) throw new IOException(); position=value;}
        }
        public override long Seek(long value,SeekOrigin origin)
        {
            Position=checked(value+(origin==SeekOrigin.Current?position:origin==SeekOrigin.End?size:0));
            return position;
        }
        public override void Flush() {}
        public override void SetLength(long length) {throw new NotSupportedException();}
        public override void Write(byte[] data,int offset,int count) {throw new NotSupportedException();}

        public override int Read(byte[] data,int offset,int count)
        {
            if(closed) throw new ObjectDisposedException("BlockStream");
            if(data==null || offset<0 || count<0 || offset>data.Length-count) throw new ArgumentOutOfRangeException();
            if(position>=size || count==0) return 0;
            long part=position/DataBlocks.Block;
            if(loaded!=part) {
                var iv=new byte[12];
                var cipher=new byte[Math.Min(DataBlocks.Block,size-part*DataBlocks.Block)];
                var tag=new byte[16];
                lock(source) {
                    source.Position=start+part*(DataBlocks.Block+DataBlocks.Overhead);
                    DataBlocks.ReadAll(source,iv);
                    DataBlocks.ReadAll(source,cipher);
                    DataBlocks.ReadAll(source,tag);
                }
                Clear();
                try { buffer=Jose.AesGcm.Decrypt(key,iv,DataBlocks.Context(index,part,size),cipher,tag); }
                catch(Exception ex) { throw new InvalidDataException("加密数据校验失败，请获取匹配的 EXE 和 .sldata 文件。",ex); }
                loaded=part;
            }
            int inner=(int)(position%DataBlocks.Block);
            int length=Math.Min(count,buffer.Length-inner);
            Buffer.BlockCopy(buffer,inner,data,offset,length);
            position+=length;
            return length;
        }

        private void Clear()
        {
            if(buffer!=null) Array.Clear(buffer,0,buffer.Length);
            loaded=-1;
        }
        protected override void Dispose(bool disposing)
        {
            closed=true;
            Clear();
            base.Dispose(disposing);
        }
    }
}
