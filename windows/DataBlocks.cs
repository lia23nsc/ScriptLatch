using System;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace ScriptLatch
{
    // Shared by the desktop writer and the stand-alone reader. See web/data.mjs.
    internal static class DataBlocks
    {
        internal const int Block=1024*1024, Overhead=12+16;
        internal static long Length(long size)
        {
            return checked(size+((size+Block-1)/Block)*Overhead);
        }

        internal static byte[] Context(int index,long part,long size)
        {
            return Encoding.ASCII.GetBytes(String.Format(CultureInfo.InvariantCulture,"SLDATA1:{0}:{1}:{2}",index,part,size));
        }

        internal static void ReadAll(Stream stream,byte[] buffer)
        {
            for(int offset=0;offset<buffer.Length;) {
                int n=stream.Read(buffer,offset,buffer.Length-offset);
                if(n==0) throw new InvalidDataException("数据不完整，请重新获取原文件。");
                offset+=n;
            }
        }

        internal static void Encrypt(Stream input,Stream output,byte[] key,int index,long size,Action<byte[]> consumed)
        {
            var iv=new byte[12];
            var plain=new byte[Math.Min(Block,size)];
            using(var rng=RandomNumberGenerator.Create()) {
                for(long pos=0;pos<size;pos+=Block) {
                    if(size-pos<plain.Length) plain=new byte[size-pos];
                    try {
                        ReadAll(input,plain);
                        consumed(plain);
                        rng.GetBytes(iv);
                        var parts=Jose.AesGcm.Encrypt(key,iv,Context(index,pos/Block,size),plain);
                        output.Write(iv,0,iv.Length);
                        foreach(var part in parts) output.Write(part,0,part.Length);
                    } finally { Array.Clear(plain,0,plain.Length); }
                }
            }
            if(input.ReadByte()!=-1) throw new InvalidDataException("源文件长度发生变化，请重新导入。");
        }
    }
}
