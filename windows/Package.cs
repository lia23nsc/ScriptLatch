using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Jose;

namespace ScriptLatch
{
    public class Asset { public string path; public long size; }
    public class PublicPoint { public string x, y; }
    public class Manifest
    {
        public int v;
        public bool view;
        public Asset data;
        public string product, name, mode, build, server, direct, entry;
        public PublicPoint publicKey;
        public Asset[] assets;
        public string Addresses {
            get { return direct==null ? server : "直连  "+direct+"\n备用  "+server; }
        }
    }
    public class Header { public string alg, enc, zip; public Manifest sl; }
    public class Permit { public int v; public string product, mode, build, device, attempt, wrapped; }

    internal sealed class Package
    {
        public readonly string Root, FilePath;
        public readonly Manifest Info;
        private readonly string token;
        internal const int MaxBytes = 16 * 1024 * 1024;
        internal static readonly Encoding Utf8 = new UTF8Encoding(false, true);

        public Package(string file)
        {
            FilePath = Path.GetFullPath(file);
            Root = Path.GetDirectoryName(FilePath);
            using (var input = new BinaryReader(File.OpenRead(FilePath)))
            {
                input.BaseStream.Seek(-12, SeekOrigin.End);
                int size = input.ReadInt32();
                if (Encoding.ASCII.GetString(input.ReadBytes(8)) != "SLPKG1\r\n" ||
                    size < 16 || size > 26 * 1024 * 1024 || size + 44 > input.BaseStream.Length)
                    throw new InvalidDataException("未找到有效的 ScriptLatch 安装包");
                input.BaseStream.Seek(-size - 44, SeekOrigin.End);
                var data = input.ReadBytes(size);
                using (var sha = SHA256.Create())
                    if (!sha.ComputeHash(data).SequenceEqual(input.ReadBytes(32)))
                        throw new InvalidDataException("安装包不完整，请向发布者重新获取");
                token = Encoding.ASCII.GetString(data);
            }
            var h = JWT.Headers<Header>(token);
            Info = h.sl;
            Uri server;
            Guid id;
            if (h.alg != "dir" || h.enc != "A256GCM" || h.zip != null || Info == null ||
                Info.v != (Info.view || Info.data!=null ? 2 : 1) ||
                !Guid.TryParseExact(Info.build,"D",out id) || !Guid.TryParseExact(Info.product,"D",out id) ||
                (Info.mode != "once" && Info.mode != "offline") ||
                string.IsNullOrWhiteSpace(Info.name) || Info.name.Length > 48 ||
                !Uri.TryCreate(Info.server, UriKind.Absolute, out server) ||
                server.GetLeftPart(UriPartial.Authority) != Info.server || !String.IsNullOrEmpty(server.UserInfo) ||
                (server.Scheme != "https" && !(server.Scheme == "http" && server.Host == "127.0.0.1")) ||
                (Info.direct!=null && !ValidPair(Info.direct,Info.server)) ||
                Info.assets == null || Info.assets.Length > 10000 ||
                (Info.view ? Info.entry!="" || Info.assets.Length!=0 :
                    !Regex.IsMatch(Info.entry??"", @"\.(ps1|py|cmd|bat)$", RegexOptions.IgnoreCase)))
                throw new InvalidDataException("不支持的安装包格式或授权地址");
            if(!Info.view) CheckPath(Info.entry);
            if(Info.data!=null) {
                CheckPath(Info.data.path);
                if(Info.data.path.Contains("/") || !Info.data.path.EndsWith(".sldata",StringComparison.OrdinalIgnoreCase) ||
                    Info.data.size<0 || Info.data.size>(17L<<40))
                    throw new InvalidDataException("加密数据文件信息无效。");
            }
            foreach (Asset asset in Info.assets) CheckPath(asset.path);
        }

        private static bool ValidPair(string direct,string gateway)
        {
            const string label=@"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
            return Regex.IsMatch(direct,@"\Ahttps://"+label+@"\."+label+@"\.workers\.dev\z") &&
                !gateway.Contains("--") && Regex.IsMatch(gateway,@"\Ahttps://"+label+@"\.netlify\.app\z");
        }

        internal static void CheckPath(string relative)
        {
            if (String.IsNullOrEmpty(relative) || relative.Length > 180 ||
                Regex.IsMatch(relative, @"[\x00-\x1f<>:""\\|?*\u202a-\u202e\u2066-\u2069]") ||
                relative.Split('/').Any(p => p.Length==0 || p.EndsWith(".") || p.EndsWith(" ") ||
                    Regex.IsMatch(p,@"^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)",RegexOptions.IgnoreCase)))
                throw new InvalidDataException("无效的包内相对路径");
        }

        public void Preflight()
        {
            if(Info.data!=null) {
                var data=new FileInfo(Path.Combine(Root,Info.data.path));
                if(!data.Exists || data.Length!=Info.data.size)
                    throw new IOException("加密数据文件缺失或长度异常，请与 EXE 放在同一目录\n"+Info.data.path);
            }
            foreach (var asset in Info.assets)
            {
                var file = new FileInfo(Path.Combine(Root, asset.path));
                if (!file.Exists || file.Length != asset.size)
                    throw new IOException("外部文件缺失或大小变化，请恢复原目录后重试\n" + asset.path);
            }
        }

        public byte[] Open(string license, Device device, string attempt)
        {
            var pub = Info.publicKey;
            var point = new byte[]{69,67,83,49,32,0,0,0}.Concat(Device.Decode(pub.x)).Concat(Device.Decode(pub.y)).ToArray();
            Permit permit;
            using (var key = CngKey.Import(point, CngKeyBlobFormat.EccPublicBlob))
                permit = Device.Parse<Permit>(JWT.Verify(license, key, JwsAlgorithm.ES256));
            if (permit.v != 1 || permit.product != Info.product || permit.build != Info.build ||
                permit.mode != Info.mode || permit.device != device.Id || permit.attempt != attempt)
                throw new InvalidDataException("许可与本机或产品不匹配");
            var contentKey = device.Unwrap(permit.wrapped);
            try { return JWT.DecryptBytes(token, contentKey, JweAlgorithm.DIR, JweEncryption.A256GCM); }
            finally { Array.Clear(contentKey, 0, contentKey.Length); }
        }
    }
}
