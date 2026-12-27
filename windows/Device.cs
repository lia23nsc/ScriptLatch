using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace ScriptLatch
{
    internal sealed class Device : IDisposable
    {
        private readonly ECDsaCng sign;
        private readonly RSACng unwrap;
        private readonly string pub, wrap;
        public readonly string Id;
        public static string Encode(byte[] bytes) { return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+','-').Replace('/','_'); }
        public static byte[] Decode(string text)
        {
            string b64 = text.Replace('-','+').Replace('_','/');
            return Convert.FromBase64String(b64.PadRight((b64.Length+3)/4*4,'='));
        }
        public static T Parse<T>(string json) { return new JavaScriptSerializer().Deserialize<T>(json); }
        public static string Json(object obj) { return new JavaScriptSerializer().Serialize(obj); }
        public static string Hash(string text)
        {
            using (var sha = SHA256.Create()) return Encode(sha.ComputeHash(Encoding.UTF8.GetBytes(text)));
        }

        private static CngKey Key(string name, CngAlgorithm algorithm)
        {
            if (CngKey.Exists(name)) return CngKey.Open(name);
            var options = new CngKeyCreationParameters {
                ExportPolicy = CngExportPolicies.None,
                KeyUsage = algorithm==CngAlgorithm.Rsa ? CngKeyUsages.Decryption : CngKeyUsages.Signing
            };
            if (algorithm==CngAlgorithm.Rsa)
                options.Parameters.Add(new CngProperty("Length",BitConverter.GetBytes(2048),CngPropertyOptions.None));
            try { return CngKey.Create(algorithm,name,options); }
            catch (CryptographicException) { if (!CngKey.Exists(name)) throw; return CngKey.Open(name); }
        }

        public Device(string identity)
        {
            using (var signKey=Key(identity+".sign",CngAlgorithm.ECDsaP256)) sign=new ECDsaCng(signKey);
            using (var rsaKey=Key(identity+".wrap",CngAlgorithm.Rsa)) unwrap=new RSACng(rsaKey);
            sign.HashAlgorithm=CngAlgorithm.Sha256;
            var point=sign.Key.Export(CngKeyBlobFormat.EccPublicBlob);
            pub=Encode(new byte[]{4}.Concat(point.Skip(8)).ToArray());
            wrap=Encode(unwrap.ExportParameters(false).Modulus);
            Id=Hash(pub+"."+wrap);
        }

        public byte[] Unwrap(string value)
        {
            return unwrap.Decrypt(Decode(value),RSAEncryptionPadding.OaepSHA256);
        }

        public string Envelope(string op, Dictionary<string,object> values)
        {
            values["op"]=op;
            values["pub"]=pub;
            values["wrap"]=wrap;
            values["time"]=DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var payload=Encode(Encoding.UTF8.GetBytes(Json(values)));
            var signature=Encode(sign.SignData(Encoding.ASCII.GetBytes(payload)));
            return Json(new {payload,signature});
        }

        public void Dispose() { sign.Dispose(); unwrap.Dispose(); }
    }

    public class Reply { public string token, error, state, id; }
    internal class Denied : Exception
    {
        public readonly int Status;
        public Denied(int status,string text) : base(text) { Status=status; }
    }
    internal class NetworkError : Exception
    {
        public NetworkError() : base("无法确认授权服务的响应，请检查网络和服务地址后重试") {}
    }
    internal class Service
    {
        private readonly Manifest info;
        private readonly Device device;
        public Service(Manifest info, Device device) { this.info=info; this.device=device; }

        public Reply Post(string op, Dictionary<string,object> values)
        {
            values["build"]=info.build;
            var request=(HttpWebRequest)WebRequest.Create(info.server+"/api/client/"+op);
            request.Method="POST";
            request.ContentType="application/json";
            request.AllowAutoRedirect=false;
            request.Timeout=15000;
            request.ReadWriteTimeout=15000;
            request.KeepAlive=false;
            if (request.Address.IsLoopback) request.Proxy=null;
            var body=Encoding.UTF8.GetBytes(device.Envelope(op,values));
            request.ContentLength=body.Length;
            try {
                using (var stream=request.GetRequestStream()) stream.Write(body,0,body.Length);
                HttpWebResponse response;
                try { response=(HttpWebResponse)request.GetResponse(); }
                catch (WebException err) {
                    response=err.Response as HttpWebResponse;
                    if (response==null) throw;
                }
                using (response)
                using (var reader=new StreamReader(response.GetResponseStream(),Encoding.UTF8)) {
                    var buffer=new char[16385];
                    int len=reader.ReadBlock(buffer,0,buffer.Length);
                    if (len>=buffer.Length) throw new NetworkError();
                    Reply result;
                    try { result=Device.Parse<Reply>(new string(buffer,0,len)); }
                    catch { throw new NetworkError(); }
                    int status=(int)response.StatusCode;
                    if (status>=400 && status<500 && result!=null && !String.IsNullOrEmpty(result.error))
                        throw new Denied(status,result.error);
                    if (status!=200 || result==null) throw new NetworkError();
                    return result;
                }
            } catch (WebException) { throw new NetworkError(); }
            catch (IOException) { throw new NetworkError(); }
        }
    }
}
