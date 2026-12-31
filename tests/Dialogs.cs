// Exercise the actual WPF controls without opening a visible window.
using System;
using System.IO;
using System.Net;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

class Dialogs
{
    private static Window MakeWindow(Assembly assembly,string type,params object[] args)
    {
        var target=assembly.GetCustomAttribute<System.Runtime.Versioning.TargetFrameworkAttribute>();
        if (target==null || target.FrameworkName!=".NETFramework,Version=v4.8")
            throw new Exception("Missing .NET Framework 4.8 target in "+type);
        return (Window)assembly.GetType("ScriptLatch."+type,true)
            .GetMethod("CreateWindow",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,args);
    }

    private static void Render(Window window,string name)
    {
        var view=(FrameworkElement)window.Content;
        view.Measure(new Size(456,800));
        int height=(int)Math.Ceiling(view.DesiredSize.Height);
        view.Arrange(new Rect(0,0,456,height));
        view.UpdateLayout();
        if (height<190 || height>=800) throw new Exception("Unexpected window height");
        var image=new RenderTargetBitmap(456,height,96,96,PixelFormats.Pbgra32);
        var drawing=new DrawingVisual();
        using (var dc=drawing.RenderOpen()) dc.DrawRectangle(Brushes.White,null,new Rect(0,0,456,height));
        image.Render(drawing);
        image.Render(view);
        var encoder=new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(image));
        Directory.CreateDirectory(@"artifacts\screens");
        using (var output=File.Create(@"artifacts\screens\"+name+".png")) encoder.Save(output);
        Console.WriteLine(name+" rendered at 456x"+height);
    }

    // Run the real manager process wiring with an isolated data directory and no visible browser.
    private static void TestManager(string assembly,string data)
    {
        Uri received=null;
        Action<Uri> open=uri=>received=uri;
        var window=MakeWindow(Assembly.LoadFrom(assembly),"Manager",data,0,open);
        var button=(Button)window.FindName("Primary");
        try {
            string prior="";
            for (int i=0;i<2;i++) {
                received=null;
                if (i==0) window.RaiseEvent(new RoutedEventArgs(FrameworkElement.LoadedEvent));
                else button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                var until=DateTime.UtcNow.AddSeconds(8);
                while (received==null && DateTime.UtcNow<until) {
                    window.Dispatcher.Invoke(DispatcherPriority.Background,new Action(delegate {}));
                    System.Threading.Thread.Sleep(20);
                }
                if (received==null || !received.IsLoopback || !button.IsEnabled || received.Fragment==prior)
                    throw new Exception("Manager did not open a fresh local login");
                prior=received.Fragment;
                var origin=received.GetLeftPart(UriPartial.Authority);
                using (var http=new WebClient()) {
                    http.Proxy=null;
                    http.Headers[HttpRequestHeader.ContentType]="application/json";
                    http.Headers["Origin"]=origin;
                    string reply=http.UploadString(origin+"/api/open","{\"ticket\":\""+prior.Substring(6)+"\"}");
                    if (!reply.Contains("\"token\":")) throw new Exception("Desktop handoff failed");
                }
            }
            if (!File.Exists(Path.Combine(data,"service.db"))) throw new Exception("Incorrect data directory");
            Render(window,"manager");
        } finally { window.Close(); }
        using (File.Open(Path.Combine(data,"service.db"),FileMode.Open,FileAccess.ReadWrite,FileShare.None)) {}
        Console.WriteLine("Manager initialized, opened two fresh logins and stopped the local service");
    }

    private static void Submit(Window window,string expected)
    {
        var primary=(Button)window.FindName("Primary");
        primary.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        var timeout=DateTime.UtcNow.AddSeconds(10);
        while (!primary.IsEnabled && DateTime.UtcNow<timeout) {
            window.Dispatcher.Invoke(DispatcherPriority.Background,new Action(delegate {}));
            Thread.Sleep(20);
        }
        string status=((TextBlock)window.FindName("Status")).Text;
        if (!primary.IsEnabled || !status.Contains(expected)) throw new Exception("Unexpected launcher state: "+status);
    }

    [STAThread]
    static void Main(string[] args)
    {
        var app=new Application();
        SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(app.Dispatcher));
        app.ShutdownMode=ShutdownMode.OnExplicitShutdown;
        bool routes=args[0]=="--routes";
        if(!routes) TestManager(args[0],args[3]);
        var a=Assembly.LoadFrom(args[1]);
        var pkg=Activator.CreateInstance(a.GetType("ScriptLatch.Package",true),new object[]{args[2]});
        var info=pkg.GetType().GetField("Info").GetValue(pkg);
        using (var session=(IDisposable)Activator.CreateInstance(a.GetType("ScriptLatch.Session",true),new object[]{pkg})) {
            var form=MakeWindow(a,"Runner",info,session);
            if(routes) {
                var address=((TextBlock)form.FindName("Address")).Text;
                if(address!="直连  "+args[3]+"\n备用  "+args[4]) throw new Exception("Unexpected routes");
                Render(form,"route-client");
                form.Close();
                app.Shutdown();
                return;
            }
            Render(form,"client");
            var code=(TextBox)form.FindName("Code");
            code.Text=Console.ReadLine();
            Submit(form,"安装已完成");
            if (code.Text.Length!=0) throw new Exception("Code field did not clear");
            Render(form,"completed");
            ((Button)form.FindName("Secondary")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            if (((StackPanel)form.FindName("Review")).Visibility!=Visibility.Visible) throw new Exception("Review input missing");
            Render(form,"request");
            ((TextBox)form.FindName("Reason")).Text="原电脑重装，请核实";
            Submit(form,"申请已提交");
            Console.WriteLine("Launcher activated, ran the sample and submitted a reinstall request through WPF");
            form.Close();
        }
        app.Shutdown();
    }
}
