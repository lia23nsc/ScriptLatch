using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Security.Authentication;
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
    internal sealed class Unreachable : NetworkError {}
    internal class Service
    {
        private readonly Manifest info;
        private readonly Device device;
        private bool claimedViaGateway;
        public Service(Manifest info, Device device) { this.info=info; this.device=device; }

        public Reply Post(string op, Dictionary<string,object> values)
        {
            if (op!="claim" && op!="finish" && op!="reinstall") throw new ArgumentException("不支持的客户操作");
            values["build"]=info.build;
            // The original request may already have committed. Send the exact same
            // signed envelope on the second route, never a new attempt or device.
            var body=Encoding.UTF8.GetBytes(device.Envelope(op,values));
            string first=op=="finish" && claimedViaGateway ? info.server : (info.direct??info.server);
            Reply result;
            try { result=Send(first,op,body); }
            catch (Unreachable) {
                if (info.direct==null) throw;
                first=first==info.direct ? info.server : info.direct;
                result=Send(first,op,body);
            }
            if (op=="claim") claimedViaGateway=first==info.server;
            return result;
        }

        private static bool Transient(Exception error)
        {
            bool network=false;
            for (var e=error;e!=null;e=e.InnerException) {
                // TLS errors may be wrapped by a receive or write exception.
                if (e is AuthenticationException || e is CryptographicException) return false;
                var web=e as WebException;
                if (web!=null) {
                    switch (web.Status) {
                        case WebExceptionStatus.NameResolutionFailure:
                        case WebExceptionStatus.ConnectFailure:
                        case WebExceptionStatus.Timeout:
                        case WebExceptionStatus.SendFailure:
                        case WebExceptionStatus.ReceiveFailure:
                        case WebExceptionStatus.ConnectionClosed:
                            network=true; break;
                        default: return false;
                    }
                } else if (e is SocketException) {
                    switch (((SocketException)e).SocketErrorCode) {
                        case SocketError.HostNotFound: case SocketError.TryAgain:
                        case SocketError.ConnectionReset: case SocketError.ConnectionRefused:
                        case SocketError.ConnectionAborted: case SocketError.TimedOut:
                        case SocketError.NetworkUnreachable: case SocketError.HostUnreachable:
                            network=true; break;
                        default: return false;
                    }
                } else if (e is System.ComponentModel.Win32Exception) return false;
            }
            return network;
        }

        private Reply Send(string origin,string op,byte[] body)
        {
            var request=(HttpWebRequest)WebRequest.Create(origin+"/api/client/"+op);
            request.Method="POST";
            request.ContentType="application/json";
            request.AllowAutoRedirect=false;
            request.Timeout=request.ReadWriteTimeout=origin==info.direct?4500:15000;
            request.KeepAlive=false;
            if (request.Address.IsLoopback) request.Proxy=null;
            request.ContentLength=body.Length;
            int status=0;
            try {
                using (var stream=request.GetRequestStream()) stream.Write(body,0,body.Length);
                HttpWebResponse response;
                try { response=(HttpWebResponse)request.GetResponse(); }
                catch (WebException err) {
                    response=err.Response as HttpWebResponse;
                    if (response==null || err.Status!=WebExceptionStatus.ProtocolError) throw;
                }
                using (response) {
                    status=(int)response.StatusCode;
                    if (status==502 || status==503 || status==504 || (status>=521 && status<=524))
                        throw new Unreachable();
                    if (status!=200 && (status<400 || status>=500)) throw new NetworkError();
                    long length=response.ContentLength;
                    if (length>16384) throw new NetworkError();
                    byte[] buffer;
                    using (var reader=new BinaryReader(response.GetResponseStream()))
                        buffer=reader.ReadBytes(16385);
                    if (buffer.Length>16384) throw new NetworkError();
                    if (status==200 && length>buffer.Length) throw new Unreachable();
                    Reply result;
                    try { result=Device.Parse<Reply>(Package.Utf8.GetString(buffer)); }
                    catch { throw new NetworkError(); }
                    if (status>=400 && status<500 && result!=null && !String.IsNullOrEmpty(result.error))
                        throw new Denied(status,result.error);
                    if (status!=200 || result==null) throw new NetworkError();
                    return result;
                }
            } catch (WebException error) {
                if ((status==0 || status==200) && Transient(error)) throw new Unreachable();
                throw new NetworkError();
            } catch (IOException error) {
                if ((status==0 || status==200) && Transient(error)) throw new Unreachable();
                throw new NetworkError();
            }
        }
    }
}
