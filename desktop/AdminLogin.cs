using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

namespace ScriptLatch.Desktop
{
    // One Windows user, one HTTPS management origin. No credentials in application packages.
    internal sealed class AdminLogin
    {
        private readonly string origin,file;
        internal readonly string Profile;
        private readonly byte[] scope;
        internal bool Saved { get { return File.Exists(file); } }
        internal const string SignOutPath="/.scriptlatch/sign-out";

        internal AdminLogin(string data,string origin)
        {
            var site=new Uri(origin);
            if(site.Scheme!="https" || site.UserInfo!="" || site.GetLeftPart(UriPartial.Authority)!=origin)
                throw new InvalidDataException();
            this.origin=origin;
            scope=Encoding.UTF8.GetBytes("ScriptLatch Community\n"+origin);
            using(var sha=SHA256.Create()) {
                var id=BitConverter.ToString(sha.ComputeHash(scope)).Replace("-","");
                file=Path.Combine(data,"Desktop","Accounts",id+".bin");
                Profile="Server-"+id.Substring(0,24);
            }
        }

        private sealed class Settings { public string ADMIN_TOKEN { get; set; } }

        // Only the Community deployment wizard passes its own deployment folder here.
        internal byte[] Import(string folder)
        {
            string site=File.ReadAllText(Path.Combine(folder,"origin.txt")).Trim();
            if(site!=origin && site!=origin+"/")
                throw new InvalidDataException("管理地址不匹配");
            var config=new JavaScriptSerializer().Deserialize<Settings>(
                File.ReadAllText(Path.Combine(folder,"secrets.json")));
            return Protect(config==null?null:config.ADMIN_TOKEN);
        }

        internal byte[] Protect(string value)
        {
            if(string.IsNullOrEmpty(value) || value.Length<32 || value.Length>512 ||
                !System.Text.RegularExpressions.Regex.IsMatch(value,@"\A[!-~]+\z"))
                throw new InvalidDataException("管理员配置无效");
            var bytes=Encoding.UTF8.GetBytes(value);
            try {return ProtectedData.Protect(bytes,scope,DataProtectionScope.CurrentUser);}
            finally {Array.Clear(bytes,0,bytes.Length);}
        }

        internal string Unseal(byte[] saved)
        {
            var bytes=ProtectedData.Unprotect(saved,scope,DataProtectionScope.CurrentUser);
            try {return Encoding.UTF8.GetString(bytes);}
            finally {Array.Clear(bytes,0,bytes.Length);}
        }

        internal void Remember(byte[] saved)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            string temp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
            try {
                File.WriteAllBytes(temp,saved);
                if(Saved) File.Replace(temp,file,null);
                else File.Move(temp,file);
            } finally {if(File.Exists(temp)) File.Delete(temp);}
        }

        internal void Forget() {if(Saved) File.Delete(file);}

        internal bool Allows(string source,string method,string url)
        {
            string prefix=origin+"/api/admin/";
            if(method!="POST" || !Desktop.Trusted(source,origin) || !url.StartsWith(prefix,StringComparison.Ordinal))
                return false;
            switch(url.Substring(prefix.Length)) {
                case "state": case "product": case "build": case "issue": case "code": case "decide": return true;
                default: return false;
            }
        }

        // The existing form gets an opaque, window-only reference. The actual credential is
        // attached natively only to this console's known POST requests, never to navigation.
        internal async Task<bool> SignIn(CoreWebView2 core,byte[] supplied,bool remember,Func<bool> current)
        {
            if(!current() || !Desktop.Trusted(core.Source,origin)) return false;
            byte[] saved=supplied??File.ReadAllBytes(file);
            var marker="desktop-"+Guid.NewGuid().ToString("N");
            bool sent=false,accepted=false;
            core.AddWebResourceRequestedFilter(origin+"/api/admin/*",CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.Document);
            EventHandler<CoreWebView2WebResourceRequestedEventArgs> authorize=(s,e)=>{
                var request=e.Request;
                if(!current() || !Allows(core.Source,request.Method,request.Uri)) return;
                var headers=request.Headers;
                if(!headers.Contains("Authorization") || headers.GetHeader("Authorization")!="Bearer "+marker) return;
                if(headers.Contains("Origin") && headers.GetHeader("Origin")!=origin) return;
                if(!accepted && request.Uri!=origin+"/api/admin/state") return;
                if(accepted && (supplied==null || remember) && !Saved) return;
                try {headers.SetHeader("Authorization","Bearer "+Unseal(saved));}
                catch(CryptographicException) {return;}
                sent=true;
            };
            // Fail before sending any request if the saved account is unavailable.
            if(supplied==null) Unseal(saved);
            core.WebResourceRequested+=authorize;
            try {
                await core.ExecuteScriptAsync("(() => {const input=document.getElementById('token');"+
                    "input.value='"+marker+"';document.getElementById('sign-in').requestSubmit();input.value='';})()");
                var clock=System.Diagnostics.Stopwatch.StartNew();
                while(current() && clock.ElapsedMilliseconds<22000) {
                    var state=await core.ExecuteScriptAsync("!document.getElementById('app').hidden ? 1 : "+
                        "(document.querySelector('#sign-in button').disabled ? 0 : -1)");
                    if(!current() || !Desktop.Trusted(core.Source,origin)) return false;
                    if(state=="1" && sent) {
                        await core.ExecuteScriptAsync("document.getElementById('logout').onclick=()=>location.replace('"+SignOutPath+"')");
                        if(!current() || !Desktop.Trusted(core.Source,origin)) return false;
                        if(supplied!=null) {
                            if(remember) Remember(saved);
                            else Forget();
                        }
                        accepted=true;
                        return true;
                    }
                    if(state=="-1") break;
                    await Task.Delay(120);
                }
                return false;
            } finally {
                if(!accepted && current()) core.WebResourceRequested-=authorize;
            }
        }
    }
}
