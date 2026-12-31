// Exercise the shipping viewer in an isolated STA without exposing a window.
using System;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

internal static class ViewerTests
{
    const BindingFlags Private=BindingFlags.Instance|BindingFlags.NonPublic;
    static void Check(bool result,string what) {if(!result) throw new Exception(what);}

    static void Wait(Window window)
    {
        var list=(ListBox)window.FindName("Files");
        var end=DateTime.UtcNow.AddSeconds(16);
        do {
            window.Dispatcher.Invoke(DispatcherPriority.Background,new Action(delegate{}));
            if(list.IsEnabled) return;
            Thread.Sleep(15);
        } while(DateTime.UtcNow<end);
        throw new TimeoutException("Viewer stalled");
    }

    static void Snapshot(Window window,string path)
    {
        var root=(FrameworkElement)window.Content;
        root.Measure(new Size(1024,696));
        root.Arrange(new Rect(0,0,1024,696));
        root.UpdateLayout();
        ((Image)window.FindName("Page")).BeginAnimation(UIElement.OpacityProperty,null);
        Wait(window);
        var picture=new RenderTargetBitmap(1024,696,96,96,PixelFormats.Pbgra32);
        var background=new DrawingVisual();
        using(var context=background.RenderOpen()) context.DrawRectangle(Brushes.White,null,new Rect(0,0,1024,696));
        picture.Render(background);
        picture.Render(root);
        var png=new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(picture));
        using(var stream=File.Create(path)) png.Save(stream);
    }

    // Drive the launcher's real click handler and modal lifetime, including its
    // automatic finish call. Only windows owned by this test process are involved.
    static void Launch(Application app,Window form,string code)
    {
        var hide=new Style(typeof(Window));
        hide.Setters.Add(new Setter(UIElement.OpacityProperty,0d));
        hide.Setters.Add(new Setter(Window.ShowInTaskbarProperty,false));
        hide.Setters.Add(new Setter(Window.ShowActivatedProperty,false));
        app.Resources[typeof(Window)]=hide;
        var button=(Button)form.FindName("Primary");
        var until=DateTime.UtcNow.AddSeconds(18);
        bool seen=false;
        var timer=new DispatcherTimer {Interval=TimeSpan.FromMilliseconds(25)};
        timer.Tick+=(s,e)=>{
            foreach(Window window in app.Windows) {
                if(window==form || !window.IsLoaded) continue;
                var image=window.FindName("Page") as Image;
                if(image==null) continue;
                if(image.Source is RenderTargetBitmap) seen=true;
                if(seen || DateTime.UtcNow>until) {
                    ((Button)window.FindName("Exit")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    break;
                }
            }
        };
        ((TextBox)form.FindName("Code")).Text=code;
        timer.Start();
        button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        while(!button.IsEnabled && DateTime.UtcNow<until) {
            form.Dispatcher.Invoke(DispatcherPriority.Background,new Action(delegate{}));
            Thread.Sleep(10);
        }
        timer.Stop();
        string result=((TextBlock)form.FindName("Status")).Text;
        Check(seen && button.IsEnabled && result.Contains("本次查看已完成"),"Viewer launch failed: "+result);
        Check(button.Content.ToString()=="使用新码查看","A second session needs a fresh code");
    }

    [STAThread]
    static int Main(string[] args)
    {
        var app=new Application {ShutdownMode=ShutdownMode.OnExplicitShutdown};
        SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext(app.Dispatcher));
        if(args[0]=="--images") {
            var picture=new RenderTargetBitmap(320,200,96,96,PixelFormats.Pbgra32);
            var drawing=new DrawingVisual();
            using(var c=drawing.RenderOpen()) c.DrawRectangle(Brushes.CornflowerBlue,null,new Rect(0,0,320,200));
            picture.Render(drawing);
            foreach(var encoder in new BitmapEncoder[]{new PngBitmapEncoder(),new JpegBitmapEncoder(),new BmpBitmapEncoder(),new GifBitmapEncoder()}) {
                encoder.Frames.Add(BitmapFrame.Create(picture));
                var ext=encoder.GetType().Name.Replace("BitmapEncoder","").ToLowerInvariant();
                using(var stream=File.Create(Path.Combine(args[1],"test."+ext))) encoder.Save(stream);
            }
            return 0;
        }
        var utf8=new System.Text.UTF8Encoding(false);
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),utf8){AutoFlush=true});
        Console.SetError(new StreamWriter(Console.OpenStandardError(),utf8){AutoFlush=true});
        string code=Console.ReadLine();
        var assembly=Assembly.LoadFile(Path.GetFullPath(args[0]));
        var pkg=Activator.CreateInstance(assembly.GetType("ScriptLatch.Package",true),new object[]{args[0]});
        var sessionType=assembly.GetType("ScriptLatch.Session",true);
        var type=assembly.GetType("ScriptLatch.Viewer",true);
        try {
            using(var session=(IDisposable)Activator.CreateInstance(sessionType,new object[]{pkg})) {
                var form=(Window)assembly.GetType("ScriptLatch.Runner").GetMethod("CreateWindow",BindingFlags.Static|BindingFlags.NonPublic)
                    .Invoke(null,new object[]{pkg.GetType().GetField("Info").GetValue(pkg),session});
                Check(((TextBlock)form.FindName("Entry")).Text.Contains("受限查看"),"Expected restricted mode");
                if(args[1]=="launcher") {
                    Launch(app,form,code);
                    form.Close();
                    Console.WriteLine("Confirmed by the launcher");
                    return 0;
                }
                using(var payload=(IDisposable)sessionType.GetMethod("OpenView",Private).Invoke(session,new object[]{code})) {
                    var stamp=(string)sessionType.GetProperty("Watermark",Private).GetValue(session);
                    Check(stamp.StartsWith("SL  ") && stamp.Length<26 && (code.Length==0 || !stamp.Contains(code)),"Watermark");
                    var mark=(Action)Delegate.CreateDelegate(typeof(Action),session,sessionType.GetMethod("MarkViewed",Private));
                    var viewer=Activator.CreateInstance(type,Private,null,new object[]{form,payload,stamp,mark},null);
                    var window=(Window)type.GetField("Window",Private).GetValue(viewer);
                    var list=(ListBox)window.FindName("Files");
                    var image=(Image)window.FindName("Page");
                    var message=(TextBlock)window.FindName("Message");
                    var number=(TextBlock)window.FindName("Number");
                    Check(((TextBlock)window.FindName("Identity")).Text==stamp,"Identity");
                    Check(window.FindName("Print")==null && window.FindName("Save")==null && image.ContextMenu==null,"Export controls");
                    window.RaiseEvent(new RoutedEventArgs(FrameworkElement.LoadedEvent));
                    Wait(window);
                    if(args[1]=="broken") {
                        Check(image.Source==null && message.Text.Length>0,"Broken file must not be displayed");
                        Check(!(bool)type.GetProperty("Displayed",Private).GetValue(viewer),"Broken file must not count as success");
                    } else {
                        Check(image.Source is RenderTargetBitmap,"No stamped image: "+message.Text);
                        Check((bool)type.GetProperty("Displayed",Private).GetValue(viewer),"No receipt");
                        if(args[1]=="mixed") {
                            Check(number.Text=="1 / 2","First PDF page");
                            var first=image.Source;
                            ((Button)window.FindName("Next")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                            Wait(window);
                            Check(number.Text=="2 / 2" && image.Source!=first,"Next PDF page");
                            ((Button)window.FindName("Previous")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                            Wait(window);
                            Check(number.Text=="1 / 2","Previous PDF page");
                            if(args.Length>2) Snapshot(window,args[2]);
                            ((Button)window.FindName("Larger")).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                            Check(((Button)window.FindName("Fit")).Content.ToString().Contains("125"),"Zoom");
                            for(int i=1;i<list.Items.Count-1;i++) {
                                list.SelectedIndex=i;
                                Wait(window);
                                Check(image.Source!=null && number.Text=="1 / 1","Image "+i+" failed: "+message.Text);
                            }
                            list.SelectedIndex=list.Items.Count-1;
                            Wait(window);
                            Check(image.Source==null && message.Text.Contains("不支持"),"Unknown types must not open");
                        }
                    }
                    window.Close();
                }
                form.Close();
                Console.WriteLine("Stage: "+sessionType.GetProperty("Stage").GetValue(session));
            }
            return 0;
        } catch(Exception ex) {Console.Error.WriteLine(ex.GetBaseException().Message);return 1;}
        finally {app.Shutdown();}
    }
}
