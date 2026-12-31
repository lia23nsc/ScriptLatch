using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace ScriptLatch.Desktop
{
    // Separate executable, never distributed. Drive a real WebView2 with a disposable service.
    internal static partial class DesktopTests
    {
        private static string output,folder;
        private static Desktop ui;
        private static int status=1;

        [STAThread]
        static int Main(string[] args)
        {
            var app=new Application {ShutdownMode=ShutdownMode.OnExplicitShutdown};
            folder=args[0];
            if(args[1]=="account") {
                using(var view=new WebView2()) {
                    var host=new Window {Content=view,ShowInTaskbar=false,ShowActivated=false,Opacity=0};
                    host.Loaded+=async (s,e)=>{
                        try {await VerifyAccount(view,args[2]);VerifySettings(host);status=0;}
                        catch(Exception error) {Console.Error.WriteLine("Account test: "+error.GetType().Name+" "+error.Message);}
                        finally {host.Close();app.Shutdown();}
                    };
                    app.Run(host);
                }
                return status;
            }
            ui=new Desktop(args[2],folder,0,name=>output=Path.Combine(folder,Path.GetFileName(name)));
            ui.Window.ShowInTaskbar=false;
            ui.Window.Width=1160;
            ui.Window.Height=830;
            ui.Window.Loaded+=async (sender,e)=>{
                try {
                    await Verify();
                    status=0;
                } catch (Exception error) {
                    Console.Error.WriteLine("Desktop test failed: "+error.GetType().Name+" "+error.Message);
                } finally {ui.Window.Close();app.Shutdown();}
            };
            app.Run(ui.Window);
            return status;
        }

        private static void Require(bool ok,string check)
        {
            if(!ok) throw new InvalidOperationException(check);
        }

        private static void Click(Window window,string name)
        {
            var button=(Button)window.FindName(name);
            Require(button.IsEnabled && button.IsVisible,name+" action available");
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        }

        private static void Capture(Window window,string name)
        {
            var view=(FrameworkElement)window.Content;
            var image=new RenderTargetBitmap((int)view.ActualWidth,(int)view.ActualHeight,96,96,PixelFormats.Pbgra32);
            image.Render(view);
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(image));
            using(var file=File.Create(Path.Combine(folder,name+".png"))) encoder.Save(file);
        }

        private static void VerifySettings(Window owner)
        {
            string data=Path.Combine(folder,"wizard");
            string fixture=Path.Combine(folder,"offline");
            const string site="https://console.invalid";
            Require(Desktop.DefaultPort==47832 && !CommunitySettings.Load(data).UseServer,"Fresh install must be local");
            Require(CommunitySettings.Normalize(" HTTPS://CONSOLE.invalid:443/ ")==site,"Normalize origin");
            Require(CommunitySettings.Normalize("https://host.invalid:8443/")=="https://host.invalid:8443","Custom port");
            foreach(string raw in new[]{"","http://console.invalid","https://console.invalid/path","https://user@host.invalid",
                "https://console.invalid?token=1","https://console.invalid/#x","https://console.invalid:0","https://host.invalid:70000"}) {
                bool rejected=false;
                try {CommunitySettings.Normalize(raw);} catch(InvalidDataException) {rejected=true;}
                Require(rejected,"Invalid address accepted");
            }
            Require(CloudDeployment.LoginPage("https://dash.cloudflare.com/oauth2/auth?state=example") &&
                !CloudDeployment.LoginPage("https://dash.cloudflare.com.other.invalid/oauth2/auth") &&
                !CloudDeployment.LoginPage("https://example.invalid/oauth2/auth"),"OAuth host");
            const string login="https://app.netlify.com/authorize?response_type=ticket&ticket=example&utm_source=cli&utm_campaign=integrations";
            Require(GatewayPlan.LoginPage(login) && !GatewayPlan.LoginPage(login+"&return=https://other.invalid") &&
                !GatewayPlan.LoginPage(login.Replace(".com/",".com.other.invalid/")),"Netlify authorization page");
            foreach(string bad in new[]{"https://preview--gateway.netlify.app","https://gateway.netlify.app/api",
                "http://gateway.netlify.app","https://gateway.netlify.app.invalid"}) {
                bool rejected=false;
                try {GatewayPlan.Address(bad);} catch(InvalidDataException) {rejected=true;}
                Require(rejected,"Invalid gateway accepted");
            }
            var account=new AdminLogin(data,site);
            Require(account.Profile!=new AdminLogin(data,"https://other.invalid").Profile,"Distinct server profiles");
            string sample=Guid.NewGuid().ToString("N");
            var prefs=new CommunitySettings{Origin=site,UseServer=true};
            prefs.Save(data);
            Require(CommunitySettings.Load(data).UseServer && CommunitySettings.Load(data).Origin==site,"Save server");
            File.WriteAllText(Path.Combine(data,"connection.json"),"{\"UseServer\":true,\"Origin\":\"http://example.invalid\"}");
            Require(!CommunitySettings.Load(data).UseServer,"Invalid preference must fall back to local");
            new CommunitySettings().Save(data);
            Exception failure=null;
            var manual=new ServerWindow(owner,fixture,data,null);
            var window=manual.Window;
            window.ShowActivated=false;
            window.Opacity=0;
            window.ContentRendered+=async(s,e)=>{
                try {
                    var password=(PasswordBox)window.FindName("Token");
                    var address=(TextBox)window.FindName("Address");
                    var remember=(CheckBox)window.FindName("Remember");
                    Require(address.Text=="" && remember.IsChecked==false && !account.Saved,"No preset account or token");
                    Click(window,"GatewayTab");
                    Require(!((Button)window.FindName("Primary")).IsEnabled && ((Button)window.FindName("CheckGateway")).IsEnabled,
                        "Direct diagnostics work without a configured issuer, deployment does not");
                    Click(window,"ConnectTab");
                    address.Text=site;
                    await Task.Delay(220);
                    Capture(window,"settings");
                    password.Password=sample;
                    remember.IsChecked=true;
                    address.Text="https://other.invalid";
                    Require(password.Password=="" && remember.IsChecked==false,"Changing servers clears credentials");
                    address.Text=site;
                    password.Password=sample;
                    Click(window,"Primary");
                } catch(Exception err) {failure=err;window.Close();}
            };
            bool result=window.ShowDialog()==true;
            if(failure!=null) throw failure;
            Require(result && manual.Origin==site && !manual.Remember && account.Unseal(manual.Supplied)==sample &&
                !account.Saved,"Connect without saving");

            var wizard=new ServerWindow(owner,fixture,data,null);
            window=wizard.Window;
            window.ShowActivated=false;
            window.Opacity=0;
            window.ContentRendered+=async(s,e)=>{
                try {
                    Click(window,"DeployTab");
                    await Task.Delay(220);
                    Capture(window,"deployment");
                    Click(window,"Primary");
                    var accounts=(ComboBox)window.FindName("Accounts");
                    var primary=(Button)window.FindName("Primary");
                    await Wait(()=>Task.FromResult(accounts.Items.Count==2 || primary.IsEnabled),"Account plans",30000);
                    Require(accounts.Items.Count==2 && !primary.IsEnabled,"Explicit account selection: "+((TextBlock)window.FindName("Status")).Text);
                    Require(!Directory.Exists(Path.Combine(data,"Deployments")),"No cloud setup prior to confirmation");
                    accounts.SelectedIndex=0;
                    ((CheckBox)window.FindName("RememberNew")).IsChecked=true;
                    await Task.Delay(230);
                    Capture(window,"account-plan");
                    Click(window,"Primary");
                    await Wait(()=>Task.FromResult(!window.IsVisible || primary.IsEnabled),"Deployment",25000);
                    Require(!window.IsVisible,"Deployment did not finish: "+((TextBlock)window.FindName("Status")).Text);
                } catch(Exception err) {failure=err;window.Close();}
            };
            result=window.ShowDialog()==true;
            if(failure!=null) throw failure;
            Require(result && wizard.Deployed && wizard.Origin.EndsWith(".fixture.workers.dev") && wizard.Remember,"Configure returned address");
            var fresh=new AdminLogin(data,wizard.Origin);
            Require(!fresh.Saved && fresh.Unseal(wizard.Supplied).Length>=32,"Remember only after server accepts");
            var gateway=new ServerWindow(owner,fixture,data,wizard.Origin);
            window=gateway.Window;
            window.ShowActivated=false;
            window.Opacity=0;
            window.ContentRendered+=async(s,e)=>{
                try {
                    Click(window,"GatewayTab");
                    var primary=(Button)window.FindName("Primary");
                    var sites=(ComboBox)window.FindName("GatewaySites");
                    var address=(TextBox)window.FindName("GatewayAddress");
                    var message=(TextBlock)window.FindName("Status");
                    Require(primary.IsEnabled && !primary.IsDefault && address.Text=="","Explicit Netlify consent");
                    await Task.Delay(230);
                    Capture(window,"gateway");
                    Click(window,"Primary");
                    await Wait(()=>Task.FromResult(sites.Items.Count>0 || primary.IsEnabled),"Netlify team plans");
                    Require(sites.Items.Count==2 && !primary.IsEnabled,"Explicit Netlify team and project selection");
                    sites.SelectedIndex=0;
                    Require(primary.IsEnabled && primary.Content.ToString()=="一键部署网关","New dedicated project");
                    await Task.Delay(230);
                    Capture(window,"gateway-plan");
                    Click(window,"Primary");
                    await Wait(()=>Task.FromResult(primary.IsEnabled),"Netlify visibility");
                    Require(primary.Content.ToString()=="重新检测" && ((Button)window.FindName("OpenSite")).IsVisible,"Retry private project");
                    await Task.Delay(230);
                    Capture(window,"gateway-visibility");
                    Click(window,"Primary");
                    await Wait(()=>Task.FromResult(primary.IsEnabled),"Confirm worker authorization");
                    Require(primary.Content.ToString()=="授权并切换" && address.IsReadOnly,"Separate Cloudflare consent");
                    Click(window,"Primary");
                    await Wait(()=>Task.FromResult(primary.IsEnabled),"Verify Worker switch");
                    Require(message.Text.Contains("双线路") && message.Text.Contains("优先直连") &&
                        !address.IsReadOnly && gateway.Origin==null,"Verified routes without changing the admin origin");
                    Click(window,"CheckGateway");
                    await Wait(()=>Task.FromResult(primary.IsEnabled),"Direct check");
                    Require(message.Text.Contains("未测试真实激活") && message.Text.Contains("27 毫秒"),"Check accurately labelled");
                } catch(Exception err) {failure=err;}
                finally {window.Close();}
            };
            window.ShowDialog();
            if(failure!=null) throw failure;
            Require(!fresh.Saved,"Gateway flow must not save or reuse the administrator login");
            Console.WriteLine("PASS: native Netlify wizard with simulated plan, private project retry, explicit switch and direct check.");
            Console.WriteLine("PASS: native settings, origin isolation, offline two-account wizard, selected Worker address and credential handoff.");
        }

        // Only the isolated test profile and a synthetic account are used here.
        private static async Task VerifyAccount(WebView2 view,string root)
        {
            const string site="https://console.invalid";
            var account=new AdminLogin(folder,site);
            var fixture=Path.Combine(folder,"fixture");
            Directory.CreateDirectory(fixture);
            string sample=Guid.NewGuid().ToString("N");
            File.WriteAllText(Path.Combine(fixture,"secrets.json"),"{\"ADMIN_TOKEN\":\""+sample+"\"}");
            File.WriteAllText(Path.Combine(fixture,"origin.txt"),site);
            var encoded=account.Import(fixture);
            Require(!account.Saved && account.Unseal(encoded)==sample,"Import must not persist a credential");
            var other=new AdminLogin(folder,"https://other.invalid");
            bool mismatch=false;
            try {other.Import(fixture);} catch(InvalidDataException) {mismatch=true;}
            Require(mismatch,"Import blocked for a different origin");
            mismatch=false;
            try {other.Unseal(encoded);} catch(System.Security.Cryptography.CryptographicException) {mismatch=true;}
            Require(mismatch,"Credential bound to the correct origin");
            string state=site+"/api/admin/state";
            Require(account.Allows(site+"/#pack","POST",state),"Admin route");
            foreach(var url in new[]{site+"/api/client/claim",site+"/api/admin/state?x=1",
                "https://console.invalid.other/api/admin/state","http://127.0.0.1:47831/api/admin/state"})
                Require(!account.Allows(site+"/","POST",url),"Unexpected credential destination");
            Require(!account.Allows("https://other.invalid/","POST",state) && !account.Allows(site+"/","GET",state),"Origin and method guards");

            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(folder,"account-webview"));
            await view.EnsureCoreWebView2Async(env);
            var core=view.CoreWebView2;
            core.Profile.IsPasswordAutosaveEnabled=false;
            Desktop.UseInstalledConsole(core,env,root,site);
            for(int attempt=0;attempt<4;attempt++) {
                var loaded=new TaskCompletionSource<bool>();
                EventHandler<CoreWebView2NavigationCompletedEventArgs> complete=(s,e)=>loaded.TrySetResult(e.IsSuccess);
                core.NavigationCompleted+=complete;
                core.Navigate(site+"/");
                Require(await loaded.Task,"Fixture navigation");
                core.NavigationCompleted-=complete;
                var login=new AdminLogin(folder,site);
                bool received=false;
                var signingIn=login.SignIn(core,attempt==3?null:encoded,attempt!=1,()=>true);
                EventHandler<CoreWebView2WebResourceRequestedEventArgs> answer=(s,e)=>{
                    if(e.Request.Uri!=state) return;
                    received=e.Request.Headers.GetHeader("Authorization")=="Bearer "+sample;
                    bool ok=attempt>0 && received;
                    string json=ok?@"{""products"":[],""stats"":{},""licenses"":[],""pending"":[],""events"":[]}":"{}";
                    e.Response=env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(json)),ok?200:401,
                        ok?"OK":"Unauthorized","Content-Type: application/json");
                };
                core.WebResourceRequested+=answer;
                bool success=await signingIn;
                core.WebResourceRequested-=answer;
                Require(received && success==(attempt>0) && account.Saved==(attempt>=2),"Remember after successful login only, step "+attempt);
                Require(await core.ExecuteScriptAsync("document.getElementById('token').value===''")=="true","Empty login input");
            }
            Require(!other.Saved,"Isolated account");
            account.Forget();
            Require(!account.Saved && File.Exists(Path.Combine(fixture,"secrets.json")),"Forget leaves the original configuration intact");
            Console.WriteLine("PASS: local WebView2 form, rejected login, one-time login, saved login, re-open, origin checks and forget.");
        }

        private static async Task Wait(Func<Task<bool>> test,string name,int ms=18000)
        {
            var clock=Stopwatch.StartNew();
            while(clock.ElapsedMilliseconds<ms) {
                if(await test()) return;
                await Task.Delay(120);
            }
            throw new TimeoutException(name);
        }

        private static Task<string> Local(string expression)
        {
            Require(ui.Local && ui.Origin.StartsWith("http://127.0.0.1:"),"Test origin");
            return ui.View.CoreWebView2.ExecuteScriptAsync(expression);
        }

        private static async Task Snapshot(string name)
        {
            // WPF and WebView2 paint separate surfaces. Capture only this test window.
            var view=(FrameworkElement)ui.Window.Content;
            var image=new RenderTargetBitmap((int)view.ActualWidth,(int)view.ActualHeight,96,96,PixelFormats.Pbgra32);
            image.Render(view);
            using(var web=new MemoryStream()) {
                await ui.View.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,web);
                web.Position=0;
                var layer=new DrawingVisual();
                using(var dc=layer.RenderOpen()) dc.DrawImage(BitmapFrame.Create(web),
                    new Rect(ui.View.TranslatePoint(new Point(0,0),view),ui.View.RenderSize));
                image.Render(layer);
            }
            var encoder=new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(image));
            using(var file=File.Create(Path.Combine(folder,name+".png"))) encoder.Save(file);
        }

        private static async Task Save(string button,string extension)
        {
            output=null;
            await Local("document.getElementById('"+button+"').click()");
            await Wait(()=>Task.FromResult(output!=null && Path.GetExtension(output)==extension && File.Exists(output) &&
                ((TextBlock)ui.Window.FindName("State")).Text=="文件已保存"),"Save "+extension,35000);
        }

        private static async Task Verify()
        {
            Require(Desktop.Trusted("https://issuer.example/#pack","https://issuer.example"),"fragment");
            foreach(var url in new[]{"https://issuer.example.other/","https://a@issuer.example/","http://issuer.example/","file:///C:/","https://issuer.example/path"})
                Require(!Desktop.Trusted(url,"https://issuer.example"),"Unexpected navigation allowed");
            await Wait(()=>Task.FromResult(ui.Ready || ui.Window.Title.Contains("连接失败")),"Startup",60000);
            Require(ui.Ready && ui.Local,"Initial navigation "+((TextBlock)ui.Window.FindName("Detail")).Text);
            var core=ui.View.CoreWebView2;
            Require(!core.Profile.IsPasswordAutosaveEnabled && !core.Settings.AreHostObjectsAllowed && core.Settings.IsWebMessageEnabled,"Restricted settings with folder messaging");
            await Wait(async()=>await Local("!document.getElementById('app').hidden && !location.hash")== "true","Local session handoff");
            Require(!((TextBlock)ui.Window.FindName("Address")).Text.Contains("#"),"Local ticket hidden");
            await Task.Delay(450);
            await Snapshot("local");
            Require(ui.View.AllowExternalDrop,"WebView2 external drops");
            Require(await Local("typeof showSaveFilePicker==='function'")=="true","Streaming archive support");
            bool persisted=false;
            ui.View.CoreWebView2.PermissionRequested+=(s,e)=>{
                if(e.PermissionKind==CoreWebView2PermissionKind.MultipleAutomaticDownloads)
                    persisted|=e.SavesInProfile;
            };
            await Local("document.getElementById('sample').click()");
            Require(await Local("document.getElementById('folder-output').hidden")=="true","Sample is not a directory");
            Require(await Local("document.getElementById('entry').value==='demo.cmd'")== "true","Sample entry");
            await Save("build",".exe");
            Require(new FileInfo(output).Length>10000,"Complete EXE");
            Require(await Local("document.getElementById('body').textContent.includes(location.origin)")=="true","Activation address");
            await Local("document.getElementById('for-product').click()");
            await Local("document.getElementById('submit-issue').click()");
            await Wait(async()=>await Local("!!document.getElementById('tokens')")=="true","Issue code");
            string key=(await Local("document.getElementById('tokens').textContent")).Trim('"');
            Require(key.Length==24,"Test-only code length");
            Require(await Run(key)==0,"First activation");
            Require(await Run(key)==1,"Spent code");
            Console.WriteLine("PASS: loopback login, example packaging, WebView2 download, test activation and spent code.");
            await Local("document.getElementById('close').click()");
            await Wait(async()=>await Local("!document.getElementById('modal').open")=="true","Close issued codes");
            await Local(@"(() => {
                document.getElementById('clear').click();
                const dataTransfer=new DataTransfer();
                dataTransfer.items.add(new File(['@echo off\r\nexit /b 0\r\n'],'entry.cmd'));
                dataTransfer.items.add(new File(['media'],'resource.txt'));
                dataTransfer.items.add(new File(['excluded-test-canary'],'secrets.json'));
                document.getElementById('empty').dispatchEvent(new DragEvent('drop',{dataTransfer}));
            })()");
            await Wait(async()=>await Local("document.getElementById('entry').value==='entry.cmd'")=="true","Drop");
            Require(await Local("document.getElementById('folder-output').hidden")=="true","Loose files cannot create a sibling folder");
            await Local("document.getElementById('build').click()");
            Require(await Local("document.getElementById('check-exclude').textContent.includes('secrets.json')")=="true","Preflight exclusions");
            Require(await Local("!document.getElementById('check-external').textContent.includes('secrets.json')")=="true","No excluded files in external list");
            await Save("make-exe",".exe");
            await Save("manifest",".txt");
            Require(File.ReadAllText(output)=="resource.txt","External resource list");
            await Save("zip",".zip");
            Require(!persisted,"Multi-file save permission was persisted");
            Console.WriteLine("PASS: simulated drop, EXE, external file list and ZIP saved.");
            await VerifyFolder();
        }

        private static async Task ResetPack()
        {
            await Local("document.getElementById('close').click()");
            await Wait(async()=>await Local("!document.getElementById('modal').open")=="true","Close output");
            await Local("document.getElementById('clear').click()");
        }

        // Real filesystem-backed File objects, in an isolated WebView2 and service.
        private static async Task SelectFolder(string source,bool drag,bool invalid=false)
        {
            var core=ui.View.CoreWebView2;
            var json=new JavaScriptSerializer();
            var files=new[]{source};
            if(drag) {
                string point=await Local("(()=>{const d=document.getElementById('empty');d.scrollIntoView({block:'center'});const r=d.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
                var xy=json.Deserialize<double[]>(point);
                var data=new {items=new object[0],files,dragOperationsMask=1};
                foreach(var type in new[]{"dragEnter","dragOver","drop"})
                    await core.CallDevToolsProtocolMethodAsync("Input.dispatchDragEvent",json.Serialize(new {type,x=xy[0],y=xy[1],data}));
            } else {
                var doc=json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(await core.CallDevToolsProtocolMethodAsync("DOM.getDocument","{}"));
                var root=(System.Collections.Generic.IDictionary<string,object>)doc["root"];
                string node=await core.CallDevToolsProtocolMethodAsync("DOM.querySelector",json.Serialize(new {nodeId=root["nodeId"],selector=Directory.Exists(source)?"#tree":"#source"}));
                int nodeId=json.Deserialize<System.Collections.Generic.Dictionary<string,int>>(node)["nodeId"];
                await core.CallDevToolsProtocolMethodAsync("DOM.setFileInputFiles",json.Serialize(new {nodeId,files}));
            }
            if(invalid) {
                await Wait(async()=>await Local("document.getElementById('preflight').dataset.kind==='blocked' && document.getElementById('build').disabled")=="true","Invalid project diagnosis");
                return;
            }
            await Wait(async()=>await Local("!document.getElementById('folder-output').hidden && !document.getElementById('build-folder').disabled")=="true",
                drag?"Real folder drop":"Real folder picker",6000);
        }

        private static async Task SetAction(string file,string action)
        {
            await Local("(()=>{const select=Array.from(document.querySelectorAll('label.file')).find(l=>l.querySelector('span').textContent==='"+file+"').querySelector('select');"+
                "select.value='"+action+"';select.dispatchEvent(new Event('change',{bubbles:true}))})()");
        }

        private static async Task BuildFolder(int timeout=35000)
        {
            output=null;
            await Local("document.getElementById('build-folder').click()");
            await Wait(async()=>await Local("!!document.getElementById('folder-result') || !!document.getElementById('return-pack')")=="true","Directory result",timeout);
            Require(output==null,"Folder mode must not trigger a separate download");
            if(await Local("!!document.getElementById('return-pack')")=="true")
                throw new InvalidOperationException(await Local("document.querySelector('#body p').textContent"));
        }

        private static async Task VerifyFolder()
        {
            await ResetPack();
            string source=Path.Combine(folder,"工位 测试"), dest=source+"_交付";
            Directory.CreateDirectory(Path.Combine(source,"媒体","空目录"));
            Directory.CreateDirectory(dest);
            File.WriteAllText(Path.Combine(dest,"keep.txt"),"untouched");
            File.WriteAllText(dest+"_2","existing");
            string entry=Path.Combine(source,"main.cmd"), media=Path.Combine(source,"媒体","data.bin");
            string script="@echo off\r\nrem dont-copy-raw-script\r\necho OK>>\"%SCRIPTLATCH_ROOT%\\receipt.txt\"\r\nexit /b 0\r\n";
            File.WriteAllText(entry,script);
            File.WriteAllText(media,"original");
            File.WriteAllText(Path.Combine(source,"settings.json"),"local-only");
            File.WriteAllBytes(Path.Combine(source,"empty.txt"),new byte[0]);
            Directory.CreateDirectory(Path.Combine(source,"配置"));
            Directory.CreateDirectory(Path.Combine(source,".git","empty"));
            File.WriteAllText(Path.Combine(source,"配置","secrets.json"),"dummy-excluded");
            File.WriteAllText(Path.Combine(source,"ScriptLatch-授权码.txt"),"dummy-excluded");
            File.WriteAllText(Path.Combine(source,"omit.txt"),"dummy-excluded");
            await SelectFolder(source,false);
            Require(await Local("document.getElementById('build-folder').getBoundingClientRect().bottom<=innerHeight")=="true","Folder action in view");
            await SetAction("settings.json","encrypt");
            await SetAction("omit.txt","exclude");
            Require(await Local("document.getElementById('summary').textContent.includes('排除 3 项')")=="true","Explicit exclusions and automatic exclusions");
            Require(await Local("document.getElementById('summary').textContent.includes('加密 2 项')")=="true","Protect custom data");
            await Task.Delay(280);
            await Snapshot("delivery-ready");
            await BuildFolder();
            await Task.Delay(280);
            await Snapshot("delivery-result");
            string result=dest+"_3";
            Require(File.ReadAllText(Path.Combine(dest,"keep.txt"))=="untouched" && File.ReadAllText(dest+"_2")=="existing","Do not replace an existing file or folder");
            Require(await Local("document.getElementById('folder-result').textContent==='工位 测试_交付_3'")=="true","Numbered output name");
            Require(Directory.Exists(Path.Combine(result,"媒体","空目录")) && File.Exists(Path.Combine(result,"empty.txt")),"Empty entries preserved");
            Require(Directory.GetFiles(result,"*",SearchOption.AllDirectories).Length==3 &&
                !File.Exists(Path.Combine(result,"main.cmd")) && !File.Exists(Path.Combine(result,"settings.json")),"Only the launcher and external files");
            Require(!Directory.Exists(Path.Combine(result,"配置")) && !Directory.Exists(Path.Combine(result,".git")),"Excluded folder names omitted");
            output=Path.Combine(result,"工位 测试.exe");
            Require(!Encoding.ASCII.GetString(File.ReadAllBytes(output)).Contains("dont-copy-raw-script"),"No plaintext script");
            Require(File.ReadAllText(Path.Combine(result,"媒体","data.bin"))=="original","External data");
            await Local("document.getElementById('for-product').click();document.getElementById('submit-issue').click()");
            await Wait(async()=>await Local("!!document.getElementById('tokens')")=="true","Delivery code");
            string code=(await Local("document.getElementById('tokens').textContent")).Trim('"');
            Require(await Run(code)==0 && await Run(code)==1,"Run the generated directory once, reject reuse");
            Require(File.ReadAllLines(Path.Combine(result,"receipt.txt")).Length==1,"Single actual execution");
            File.WriteAllText(Path.Combine(result,"媒体","data.bin"),"modified");
            Require(File.ReadAllText(media)=="original" && File.ReadAllText(entry)==script &&
                Directory.GetFiles(source,"*",SearchOption.AllDirectories).Length==7,"Independent copies; source unchanged");
            await ResetPack();
            string scripts=Path.Combine(folder,"脚本目录");
            Directory.CreateDirectory(scripts);
            File.WriteAllText(Path.Combine(scripts,"start.cmd"),script);
            await SelectFolder(scripts,true);
            await BuildFolder();
            Require(Directory.GetFiles(scripts+"_交付").Single()==Path.Combine(scripts+"_交付","脚本目录.exe"),"Script-only dropped folder");
            Console.WriteLine("PASS: real disk-backed folder picker and drag/drop, external data, empty dirs, protected files, isolated copies, collisions, activation + spent code.");
            await ResetPack();
            File.WriteAllText(Path.Combine(scripts,".env"),"test-only");
            await SelectFolder(scripts,false);
            await SetAction(".env","external");
            await Local("document.getElementById('build-folder').click()");
            Require(await Local("document.getElementById('review-files')?.textContent.includes('.env') && document.getElementById('make-exe').disabled")=="true","Plaintext warning before writing");
            await Local("document.getElementById('edit-files').click()");
            await Wait(async()=>await Local("!document.getElementById('modal').open")=="true","Back to workbench");
            Require(!Directory.Exists(scripts+"_交付_2"),"No files after backing out");
            Require(await Local("document.getElementById('existing').textContent==='选择已有产品'")=="true","Backing out must not select an existing product");
            await Local("document.getElementById('build-folder').click();document.getElementById('confirmed').click();document.getElementById('make-exe').click()");
            await Wait(async()=>await Local("!!document.getElementById('folder-result') || !!document.getElementById('return-pack')")=="true","Confirmed external override");
            Require(await Local("!!document.getElementById('folder-result')")=="true","Reused matching product after confirmation");
            Require(File.ReadAllText(Path.Combine(scripts+"_交付_2",".env"))=="test-only","Only confirmed override delivered");
            await ResetPack();
            await SelectFolder(source,true);
            File.AppendAllText(media,"-changed");
            await Local("document.getElementById('build-folder').click()");
            Require(await Local("document.getElementById('reuse-product')?.textContent.includes('工位 测试')")=="true","Prompt for existing product");
            await Local("document.getElementById('make-exe').click()");
            await Wait(async()=>await Local("!!document.getElementById('return-pack')")=="true","Changed input rejected");
            Require(await Local("document.getElementById('body').textContent.includes('文件已变化')")=="true","Actual changed-file warning");
            Require(!Directory.Exists(dest+"_4") && !Directory.EnumerateDirectories(folder,".sl-*.partial").Any(),"No partial or stale delivery");
            Console.WriteLine("PASS: sensitive file confirmation and changed external input rejection.");
            if(Directory.Exists(Path.Combine(folder,"large"))) await VerifyLarge();
            await VerifyZip();
            await VerifyProtected();
        }

        private static async Task VerifyLarge()
        {
            await ResetPack();
            string src=Path.Combine(folder,"large"),dest=src+"_交付";
            await SelectFolder(src,true);
            await Local(@"(()=>{
                function interrupt({data}) {
                    if(data.type!=='progress' || data.percent<1) return;
                    chrome.webview.removeEventListener('message',interrupt);
                    document.getElementById('cancel-copy').click();
                }
                chrome.webview.addEventListener('message',interrupt);
                document.getElementById('build-folder').click();
            })()");
            await Wait(async()=>await Local("!!document.getElementById('return-pack')")=="true","Cancel during copying",30000);
            Require(await Local("document.getElementById('body').textContent.includes('已取消复制')")=="true","Cancelled explicitly");
            Require(!Directory.Exists(dest) && !Directory.EnumerateDirectories(folder,".sl-*.partial").Any(),"No partial copy after interruption");
            await Local("document.getElementById('return-pack').click()");
            await Wait(async()=>await Local("!document.getElementById('modal').open")=="true","Close interruption");
            await BuildFolder(300000);
            Require(new FileInfo(Path.Combine(dest,"media.bin")).Length==15L*1024*1024*1024+37,"64-bit file length");
            Require(File.Exists(Path.Combine(dest,"large.exe")) && !File.Exists(Path.Combine(dest,"run.cmd")),"Protected entry and launcher");
            Console.WriteLine("PASS: cancel after real progress, cleanup, retry the same selection, 15 GiB + 37 bytes.");
        }

        private static Task<int> Run(string key,int timeout=25000)
        {
            return Task.Run(()=>{
                var start=new ProcessStartInfo(output,"--console") {WorkingDirectory=folder,UseShellExecute=false,
                    CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true};
                using (var p=Process.Start(start)) {
                    p.StandardInput.WriteLine("RUN");
                    p.StandardInput.WriteLine(key);
                    p.StandardInput.Close();
                    Require(p.WaitForExit(timeout),"Runner timed out");
                    return p.ExitCode;
                }
            });
        }
    }
}
