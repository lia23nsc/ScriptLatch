using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Win32;

[assembly:System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]
[assembly:AssemblyTitle("ScriptLatch Community")]
[assembly:AssemblyProduct("ScriptLatch Community")]
[assembly:AssemblyVersion("0.1.0.2")]
[assembly:AssemblyInformationalVersion("0.1.0-beta.2")]

namespace ScriptLatch.Desktop
{
    internal sealed class Desktop
    {
        internal readonly Window Window;
        internal WebView2 View { get; private set; }
        internal bool Ready { get; private set; }
        internal bool Local { get; private set; }
        internal string Origin { get; private set; }
        private readonly string root, data;
        private readonly CommunitySettings preferences;
        private string cloud {get {return preferences.Origin;}}
        internal const int DefaultPort=47832;
        private readonly int port;
        private readonly Grid surface;
        private readonly StackPanel notice;
        private readonly TextBlock state, address, heading, detail;
        private readonly Button remoteButton,localButton,retry,refresh,accountButton;
        private AdminLogin account;
        private readonly System.Windows.Shapes.Ellipse light;
        private readonly Func<string,string> chooseFile;
        private readonly HashSet<CoreWebView2DownloadOperation> saving=new HashSet<CoreWebView2DownloadOperation>();
        private LocalService server;
        private int generation;
        private bool closed,changing;
        private const string Title="ScriptLatch Community";

        [STAThread]
        static int Main()
        {
            var app=new Application();
            try {
                CoreWebView2Environment.GetAvailableBrowserVersionString();
                var parent=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if(string.IsNullOrEmpty(parent)) throw new DirectoryNotFoundException();
                return app.Run(new Desktop(AppDomain.CurrentDomain.BaseDirectory,Path.Combine(parent,Title),DefaultPort,null).Window);
            } catch (WebView2RuntimeNotFoundException) {
                MessageBox.Show("请先安装 Microsoft Edge WebView2 运行时，再打开桌面版。安装地址见使用说明。",Title,MessageBoxButton.OK,MessageBoxImage.Warning);
            } catch (Exception) {
                MessageBox.Show("无法启动。请确认程序目录完整，并已安装 WebView2 运行时。",Title,MessageBoxButton.OK,MessageBoxImage.Warning);
            }
            return 1;
        }

        internal Desktop(string root,string data,int port,Func<string,string> saveAs)
        {
            this.root=root; this.data=data; this.port=port;
            chooseFile=saveAs??SaveAs;
            var assembly=Assembly.GetExecutingAssembly();
            preferences=CommunitySettings.Load(data);
            using (var stream=assembly.GetManifestResourceStream("Desktop.xaml")) Window=(Window)XamlReader.Load(stream);
            using (var stream=assembly.GetManifestResourceStream("Mark.png")) {
                var icon=BitmapFrame.Create(stream,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
                Window.Icon=icon;
                ((Image)Window.FindName("Mark")).Source=icon;
            }
            Window.Width=Math.Min(Window.Width,SystemParameters.WorkArea.Width);
            Window.Height=Math.Min(Window.Height,SystemParameters.WorkArea.Height);
            surface=(Grid)Window.FindName("Surface");
            notice=(StackPanel)Window.FindName("Notice");
            state=(TextBlock)Window.FindName("State");
            address=(TextBlock)Window.FindName("Address");
            light=(System.Windows.Shapes.Ellipse)Window.FindName("Light");
            heading=(TextBlock)Window.FindName("Heading");
            detail=(TextBlock)Window.FindName("Detail");
            remoteButton=(Button)Window.FindName("Cloud");
            localButton=(Button)Window.FindName("Local");
            refresh=(Button)Window.FindName("Refresh");
            accountButton=(Button)Window.FindName("Account");
            retry=(Button)Window.FindName("Retry");
            foreach (var button in new[]{remoteButton,localButton,refresh,retry,accountButton}) Feedback(button);
            remoteButton.Click+=(s,e)=>{ if(Local) Change(false,string.IsNullOrEmpty(cloud)); };
            localButton.Click+=(s,e)=>{ if(!Local) Change(true); };
            refresh.Click+=(s,e)=>Change(Local);
            accountButton.Click+=(s,e)=>Change(false,true);
            retry.Click+=(s,e)=>Open(Local);
            Window.Loaded+=(s,e)=>Open(!preferences.UseServer);
            Window.Closing+=(s,e)=>{
                if(saving.Count>0) e.Cancel=MessageBox.Show(Window,"文件仍在保存，退出会中断保存。确定退出吗？",
                    Title,MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes;
            };
            Window.Closed+=(s,e)=>{closed=true;generation++;Release();};
        }

        internal static void Feedback(Button button)
        {
            var scale=new ScaleTransform(1,1);
            button.RenderTransformOrigin=new Point(.5,.5);
            button.RenderTransform=scale;
            button.MouseEnter+=(s,e)=>Scale(scale,1.025);
            button.MouseLeave+=(s,e)=>Scale(scale,1);
            button.PreviewMouseLeftButtonDown+=(s,e)=>Scale(scale,.965);
            button.PreviewMouseLeftButtonUp+=(s,e)=>Scale(scale,button.IsMouseOver?1.025:1);
        }

        private static void Scale(ScaleTransform scale,double end)
        {
            if (!SystemParameters.ClientAreaAnimation) return;
            var animation=new DoubleAnimation(end,TimeSpan.FromMilliseconds(110));
            scale.BeginAnimation(ScaleTransform.ScaleXProperty,animation);
            scale.BeginAnimation(ScaleTransform.ScaleYProperty,animation);
        }

        private void Forget()
        {
            if(saving.Count>0) {Status("请等待文件保存完成",Brushes.DarkOrange);return;}
            try {account.Forget();}
            catch(Exception) {Status("无法清除保存的登录",Brushes.Firebrick);return;}
            Open(false);
        }

        private void SaveMode(bool local)
        {
            preferences.UseServer=!local;
            try { preferences.Save(data); }
            catch(Exception) { Status("无法保存连接设置",Brushes.Firebrick); }
        }

        private async void Change(bool local,bool configure=false)
        {
            if (closed || changing) return;
            if(saving.Count>0) {Status("请等待文件保存完成",Brushes.DarkOrange);return;}
            changing=true;
            int id=generation;
            try {
                if(Ready) {
                    bool dirty=true;
                    try {
                        dirty=await View.CoreWebView2.ExecuteScriptAsync(
                            "Boolean(document.getElementById('modal')?.open || document.getElementById('selection')?.hidden===false || "+
                            "document.getElementById('name')?.value || document.getElementById('token')?.value)")!="false";
                    } catch(Exception) { /* Ask before discarding a session of unknown state. */ }
                    if(closed || id!=generation) return;
                    if(dirty && MessageBox.Show(Window,"切换或刷新将结束当前会话。请先保存工作和新生成的授权码。继续吗？",
                        Title,MessageBoxButton.OKCancel,MessageBoxImage.Information,MessageBoxResult.Cancel)!=MessageBoxResult.OK) return;
                }
                if(closed || id!=generation) return;
                if(configure) {
                    var dialog=new ServerWindow(Window,root,data,cloud);
                    if(dialog.Window.ShowDialog()!=true) {
                        if(!Local && dialog.ForgotCurrent && !closed) Open(false);
                        return;
                    }
                    if(closed) return;
                    preferences.Origin=dialog.Origin;
                    local=string.IsNullOrEmpty(cloud);
                    if(local || dialog.Deployed) SaveMode(local);
                    Open(local,dialog.Supplied,dialog.Remember);
                    return;
                }
                if(local) SaveMode(true);
                Open(local);
            } catch(Exception) {Status("无法打开服务器设置",Brushes.Firebrick);}
            finally {changing=false;}
        }

        private void Release()
        {
            Ready=false;
            saving.Clear();
            if(View!=null) {
                var previous=View;
                View=null;
                surface.Children.Clear();
                previous.Dispose();
            }
            if(server!=null) {server.Dispose();server=null;}
        }

        private void Status(string label,Brush color)
        {
            state.Text=label;
            light.Fill=color;
            if(SystemParameters.ClientAreaAnimation)
                state.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(.3,1,TimeSpan.FromMilliseconds(155)));
        }

        private void Fail(int id,string message)
        {
            if(closed || id!=generation) return;
            generation++;
            Release();
            Window.Title=Title+" · 连接失败";
            Status("未连接",Brushes.Firebrick);
            heading.Text=Local?"无法启动本机测试":"暂时无法打开你的管理台";
            detail.Text=message;
            retry.Visibility=notice.Visibility=Visibility.Visible;
            refresh.IsEnabled=true;
            accountButton.IsEnabled=true;
        }

        private async void Open(bool local,byte[] supplied=null,bool remember=false)
        {
            int id=++generation;
            Release();
            Local=local;
            account=local?null:new AdminLogin(data,cloud);
            remoteButton.Tag=local?null:"Selected";
            localButton.Tag=local?"Selected":null;
            refresh.IsEnabled=false;
            Window.Title=Title+" · 正在连接";
            Status("正在连接",Brushes.SlateGray);
            address.Text=local?"仅本机可用":cloud;
            heading.Text=local?"正在启动本机测试":"正在连接你的管理台";
            detail.Text=local?"测试数据保存在当前 Windows 用户目录。":"文件和脚本在本机打包。";
            retry.Visibility=Visibility.Collapsed;
            notice.Visibility=Visibility.Visible;
            string failure=local?"请关闭其他本机服务窗口，确认 "+port+" 端口可用后重试。":"请检查网络及管理台地址后重试。也可以切换到本机测试。";
            try {
                Uri destination;
                if(local) {
                    server=new LocalService(root,Path.Combine(data,"service"),port);
                    server.Stopped+=()=>Window.Dispatcher.BeginInvoke(new Action(()=>Fail(id,"本机服务已退出。请检查端口和数据目录，再重新连接。")));
                    destination=await server.Start();
                } else destination=new Uri(cloud);
                if(closed || id!=generation) return;
                Origin=destination.GetLeftPart(UriPartial.Authority);
                address.Text=Origin;
                var browser=new WebView2 {Visibility=Visibility.Hidden,AllowExternalDrop=true};
                View=browser;
                surface.Children.Add(browser);
                var profile=Path.Combine(data,"Desktop",local?"Local":account.Profile);
                var environment=await CoreWebView2Environment.CreateAsync(null,profile);
                if(closed || id!=generation) return;
                await browser.EnsureCoreWebView2Async(environment);
                if(closed || id!=generation) return;
                var core=browser.CoreWebView2;
                Restrict(core,id);
                bool first=true;
                core.NavigationCompleted+=async (sender,e)=>{
                    if(closed || id!=generation || e.WebErrorStatus==CoreWebView2WebErrorStatus.OperationCanceled) return;
                    try {
                        if(!e.IsSuccess || e.HttpStatusCode>=400 || !Trusted(core.Source,Origin)) {
                            await Window.Dispatcher.InvokeAsync(()=>Fail(id,failure));
                            return;
                        }
                        // Check the console before making a sign-in attempt.
                        if(await core.ExecuteScriptAsync("typeof document.getElementById('sign-in')?.onsubmit === 'function'")!="true") {
                            Fail(id,failure);
                            return;
                        }
                        if(closed || id!=generation) return;
                        bool automatic=false, attempted=!local && first && (supplied!=null || account.Saved);
                        first=false;
                        if(attempted) {
                            Status("正在登录",Brushes.RoyalBlue);
                            heading.Text="正在登录你的管理台";
                            detail.Text="正在验证当前 Windows 账户的管理员凭据。";
                            bool configurationError=false;
                            try {
                                automatic=await account.SignIn(core,supplied,remember,()=>!closed && id==generation);
                            } catch(Exception) {configurationError=true;}
                            if(configurationError && !closed && id==generation)
                                await core.ExecuteScriptAsync("document.getElementById('signin-tip').textContent='无法读取或保存登录，请在顶部服务器设置中重新输入管理员令牌。'");
                        }
                        if(closed || id!=generation) return;
                        if(local) await core.ExecuteScriptAsync("document.getElementById('signin-tip').textContent='请点窗口顶部的刷新按钮重新进入本机测试。'");
                        if(closed || id!=generation) return;
                        Ready=true;
                        accountButton.IsEnabled=true;
                        refresh.IsEnabled=true;
                        notice.Visibility=Visibility.Collapsed;
                        browser.Visibility=Visibility.Visible;
                        Window.Title=Title+(local?" · 本机测试":automatic?" · 服务器 · 已登录":" · 服务器");
                        if(attempted && !automatic) Status("自动登录未完成",Brushes.Firebrick);
                        else Status(local?"仅限本机":automatic?"服务器已登录":"服务器已连接",local?Brushes.DarkOrange:Brushes.RoyalBlue);
                        if(!local && (!attempted || automatic)) SaveMode(false);
                        browser.Focus();
                    } catch (Exception) {Fail(id,failure);}
                };
                core.Navigate(destination.AbsoluteUri);
                await Task.Delay(55000);
                if(!Ready) Fail(id,failure);
            } catch (Exception) {Fail(id,failure);}
        }

        internal static bool Trusted(string value,string origin)
        {
            Uri uri;
            return Uri.TryCreate(value,UriKind.Absolute,out uri) && uri.UserInfo=="" &&
                uri.GetLeftPart(UriPartial.Authority)==origin && uri.PathAndQuery=="/";
        }

        private void Restrict(CoreWebView2 core,int id)
        {
            core.Profile.IsPasswordAutosaveEnabled=false;
            core.Profile.IsGeneralAutofillEnabled=false;
            var settings=core.Settings;
            settings.AreHostObjectsAllowed=false;
            settings.IsWebMessageEnabled=false;
            settings.AreDevToolsEnabled=false;
            settings.AreDefaultContextMenusEnabled=false;
            settings.AreBrowserAcceleratorKeysEnabled=false;
            settings.IsStatusBarEnabled=false;
            settings.IsBuiltInErrorPageEnabled=false;
            core.NavigationStarting+=(s,e)=>{
                e.Cancel=id!=generation || !Trusted(e.Uri,Origin);
                if(!Local && id==generation && e.Uri==cloud+AdminLogin.SignOutPath && Trusted(core.Source,cloud)) {
                    Window.Dispatcher.BeginInvoke(new Action(()=>{if(!closed && id==generation) Forget();}));
                }
            };
            core.FrameNavigationStarting+=(s,e)=>e.Cancel=true;
            core.LaunchingExternalUriScheme+=(s,e)=>e.Cancel=true;
            core.PermissionRequested+=(s,e)=>{
                if(e.PermissionKind!=CoreWebView2PermissionKind.MultipleAutomaticDownloads) return;
                // Route each download to the Save As dialog below. Never persist a site-wide grant.
                e.SavesInProfile=false;
                e.State=id==generation && Ready && Trusted(e.Uri,Origin) && Trusted(core.Source,Origin)
                    ?CoreWebView2PermissionState.Allow:CoreWebView2PermissionState.Deny;
            };
            core.NewWindowRequested+=(s,e)=>{
                e.Handled=true;
                if(!e.IsUserInitiated || id!=generation) return;
                Uri uri;
                if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) || uri.UserInfo!="") return;
                if(uri.GetLeftPart(UriPartial.Authority)==Origin &&
                    (uri.PathAndQuery=="/LICENSE.txt" || uri.PathAndQuery=="/THIRD_PARTY.txt")) {
                    Window.Dispatcher.BeginInvoke(new Action(()=>NoticeFile(uri.AbsolutePath.Substring(1))));
                } else if(uri.Scheme=="https" && uri.Host=="github.com" && uri.IsDefaultPort) {
                    try {Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});}
                    catch {Status("无法打开项目链接",Brushes.Firebrick);}
                }
            };
            core.ProcessFailed+=(s,e)=>{
                if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                   e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Window.Dispatcher.BeginInvoke(new Action(()=>Fail(id,"窗口渲染进程已退出，请重新连接。")));
            };
            core.DownloadStarting+=(s,e)=>{
                var deferral=e.GetDeferral();
                e.Handled=true;
                Window.Dispatcher.BeginInvoke(new Action(async ()=>{
                    try {
                        string filename=Path.GetFileName(e.ResultFilePath);
                        var extension=Path.GetExtension(filename).ToLowerInvariant();
                        if (id!=generation || !Ready || !Trusted(core.Source,Origin) ||
                            !e.DownloadOperation.Uri.StartsWith("blob:"+Origin+"/",StringComparison.Ordinal) ||
                            (extension!=".exe" && extension!=".txt" && extension!=".zip")) {e.Cancel=true;return;}
                        if(extension==".exe") await core.ExecuteScriptAsync(
                            "(() => { const p=document.querySelector('#body h3 + p'); if(p?.textContent.includes('浏览器下载')) p.textContent='请选择保存位置，等待窗口顶部显示「文件已保存」。'; })()");
                        if(closed || id!=generation) {e.Cancel=true;return;}
                        var path=chooseFile(filename);
                        if(string.IsNullOrEmpty(path)) {e.Cancel=true;Status("已取消保存",Brushes.SlateGray);return;}
                        e.ResultFilePath=path;
                        var download=e.DownloadOperation;
                        saving.Add(download);
                        Status("正在保存文件",Brushes.RoyalBlue);
                        download.StateChanged+=(sender,args)=>{
                            if(id!=generation || download.State==CoreWebView2DownloadState.InProgress) return;
                            saving.Remove(download);
                            if(saving.Count!=0) return;
                            if(download.State==CoreWebView2DownloadState.Completed) Status("文件已保存",Brushes.RoyalBlue);
                            else Status("未完成保存",Brushes.Firebrick);
                        };
                    } catch (Exception) {e.Cancel=true;Status("无法保存文件",Brushes.Firebrick);}
                    finally {deferral.Complete();}
                }));
            };
        }

        private string SaveAs(string filename)
        {
            var ext=Path.GetExtension(filename);
            var dialog=new SaveFileDialog {FileName=filename,DefaultExt=ext,Title="保存到本机",OverwritePrompt=true,
                AddExtension=true,Filter="文件 (*"+ext+")|*"+ext};
            return dialog.ShowDialog(Window)==true?dialog.FileName:null;
        }

        private void NoticeFile(string file)
        {
            try {
                new Window {Owner=Window,Title=file,Width=720,Height=550,WindowStartupLocation=WindowStartupLocation.CenterOwner,
                    Content=new TextBox {IsReadOnly=true,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,
                    TextWrapping=TextWrapping.Wrap,Padding=new Thickness(22),Text=File.ReadAllText(Path.Combine(root,"public",file))}}.ShowDialog();
            } catch(IOException){Status("无法读取许可文件",Brushes.Firebrick);}
        }
    }
}
