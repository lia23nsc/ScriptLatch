using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace ScriptLatch.Desktop
{
    internal sealed class CloudPlan
    {
        public string id { get; set; }
        public string label { get; set; }
        public string name { get; set; }
        public bool existing { get; set; }

        public override string ToString() { return label+"  ·  "+id.Substring(0,8); }

        internal bool Valid()
        {
            return !string.IsNullOrWhiteSpace(label) && Regex.IsMatch(id??"",@"\A[a-f0-9]{32}\z")
                && Regex.IsMatch(name??"",@"\Ascriptlatch-[a-f0-9]{12}\z");
        }

        internal bool Matches(string origin)
        {
            return Valid() && Regex.IsMatch(origin??"",@"\Ahttps://"+name+@"\.[a-z0-9-]+\.workers\.dev\z");
        }
    }

    internal sealed class CloudNotice
    {
        public string kind { get; set; }
        public string phase { get; set; }
        public string url { get; set; }
        public CloudPlan[] plans { get; set; }
        public GatewayPlan[] sites { get; set; }
        public int elapsed { get; set; }
        public string id { get; set; }
        public string origin { get; set; }
    }

    // Only native controls can start the helper or select an account. No web page has a bridge.
    internal sealed class CloudDeployment : IDisposable
    {
        private Process process;
        private bool stopped,submitted;

        internal static bool LoginPage(string value)
        {
            Uri url;
            return Uri.TryCreate(value,UriKind.Absolute,out url) && url.Scheme=="https" && url.IsDefaultPort &&
                url.UserInfo=="" && url.Host=="dash.cloudflare.com" && url.AbsolutePath=="/oauth2/auth" &&
                url.Fragment=="" && value.IndexOfAny(new[]{'"','\r','\n',' '})<0;
        }

        internal static string Extract(string root,string data)
        {
            string expected;
            using(var reader=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("Cloudflare.sha256")))
                expected=reader.ReadToEnd().Trim();
            var tools=Path.Combine(data,"Tools");
            var target=Path.Combine(tools,expected.Substring(0,16));
            using(var file=File.OpenRead(Path.Combine(root,"Cloudflare.zip")))
            using(var sha=SHA256.Create()) {
                var actual=BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
                if(actual!=expected) throw new InvalidDataException();
                if(File.Exists(Path.Combine(target,"node_modules","wrangler","wrangler-dist","cli.js"))) return target;
                file.Position=0;
                var temp=Path.Combine(tools,"new-"+Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(temp);
                try {
                    using(var zip=new ZipArchive(file,ZipArchiveMode.Read)) zip.ExtractToDirectory(temp);
                    // A virus scanner may hold a new executable briefly. Allow a concurrent
                    // launcher to finish installing this same, verified toolkit, too.
                    for(int attempt=0;;attempt++) {
                        try {Directory.Move(temp,target);break;}
                        catch(IOException) {
                            if(File.Exists(Path.Combine(target,"node_modules","wrangler","wrangler-dist","cli.js"))) break;
                            if(attempt>=3) throw;
                            System.Threading.Thread.Sleep(200*(attempt+1));
                        }
                    }
                } finally {
                    if(Directory.Exists(temp)) Directory.Delete(temp,true);
                }
            }
            return target;
        }

        internal async Task Run(string root,string data,Action<CloudNotice> report,string gatewayRequest=null)
        {
            string tools=await Task.Run(()=>Extract(root,data));
            if(stopped) return;
            var start=new ProcessStartInfo(Path.Combine(root,"runtime","node.exe"),gatewayRequest==null?"deploy.mjs":"deploy.mjs gateway") {
                WorkingDirectory=root,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8
            };
            start.EnvironmentVariables.Clear();
            foreach(string name in new[]{"SystemRoot","WINDIR","ComSpec","PATHEXT","PROCESSOR_ARCHITECTURE",
                "NUMBER_OF_PROCESSORS","HTTP_PROXY","HTTPS_PROXY","ALL_PROXY","NO_PROXY","TEMP","TMP"}) {
                var value=Environment.GetEnvironmentVariable(name);
                if(value!=null) start.EnvironmentVariables[name]=value;
            }
            start.EnvironmentVariables["SLC_DATA"]=data;
            start.EnvironmentVariables["SLC_TOOLS"]=tools;
            var json=new JavaScriptSerializer();
            using(process=Process.Start(start)) {
                try {
                    process.BeginErrorReadLine();
                    if(gatewayRequest!=null) process.StandardInput.WriteLine(gatewayRequest);
                    while(!stopped) {
                        var line=await process.StandardOutput.ReadLineAsync();
                        if(stopped) break;
                        if(line==null || line.Length>65536) throw new InvalidDataException();
                        var notice=json.Deserialize<CloudNotice>(line);
                        report(notice);
                        if(notice.kind=="ready" || notice.kind=="error") break;
                    }
                } finally {
                    Dispose();
                }
                // The helper owns its temporary OAuth session and revokes it before exiting.
                var child=process;
                await Task.Run(()=>child.WaitForExit(16000));
            }
        }

        internal void Select(CloudPlan plan)
        {
            if(stopped || process==null || submitted || !plan.Valid()) throw new InvalidOperationException();
            submitted=true;
            process.StandardInput.WriteLine(plan.id);
        }

        internal void GatewayChoice(string value)
        {
            if(stopped || process==null || !Regex.IsMatch(value??"",@"\A(n[0-9]{1,5}|retry|switch)\z"))
                throw new InvalidOperationException();
            process.StandardInput.WriteLine(value);
        }

        public void Dispose()
        {
            if(stopped) return;
            stopped=true;
            if(process==null) return;
            try {process.StandardInput.Close();}
            catch(IOException) { }
            catch(InvalidOperationException) { }
        }
    }
}
