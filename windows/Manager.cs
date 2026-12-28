using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Windows;

[assembly:AssemblyTitle("ScriptLatch Manager")]
[assembly:AssemblyVersion("0.1.0.2")]
[assembly:AssemblyInformationalVersion("0.1.0-beta.2")]

namespace ScriptLatch
{
    internal class Manager
    {
        [STAThread]
        static int Main()
        {
            var app=new Application();
            var data=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ScriptLatch Community","service");
            return app.Run(CreateWindow(data,47832,uri=>Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true})));
        }

        internal static Window CreateWindow(string data,int port,Action<Uri> open)
        {
            var ui=new Shell();
            ui.Window.Title="ScriptLatch 本机服务";
            ui.Badge.Text="本机版";
            ui.Heading.Text="本机授权服务";
            ui.Description.Text="管理台将在浏览器打开。使用本机版打包的程序只能在这台电脑上激活，远程交付请先部署自托管服务。";
            ui.Address.Text="正在启动…";
            ui.Entry.Text="仅监听本机   ·   数据保存在当前用户目录";
            ui.Status("关闭本窗口会停止服务。已保存的产品和授权不会丢失。");
            ui.Primary.Content="打开管理台";
            ui.Secondary.Content="打开数据目录";
            ui.Primary.IsEnabled=false;
            var root=Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            var runtime=Path.Combine(root,"runtime","node.exe");
            if (!File.Exists(runtime)) runtime=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
            var start=new ProcessStartInfo(runtime,"local.mjs --desktop") {
                WorkingDirectory=root, UseShellExecute=false, CreateNoWindow=true,
                RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8, StandardErrorEncoding=Encoding.UTF8
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables["SL_PORT"]=port.ToString();
            start.EnvironmentVariables["SL_DATA"]=data;
            var server=new Process { StartInfo=start, EnableRaisingEvents=true };
            bool started=false,closing=false;
            server.OutputDataReceived+=(sender,e)=>{
                var line=e.Data;
                if (line==null) return;
                ui.Window.Dispatcher.BeginInvoke(new Action(()=>{
                    Uri uri;
                    if (closing || !Uri.TryCreate(line,UriKind.Absolute,out uri) || uri.Host!="127.0.0.1" ||
                        uri.Scheme!="http" || (port!=0 && uri.Port!=port) || !uri.Fragment.StartsWith("#open=")) return;
                    ui.Address.Text=uri.GetLeftPart(UriPartial.Authority);
                    ui.Primary.IsEnabled=true;
                    try { open(uri); }
                    catch { ui.Status("无法打开默认浏览器，请检查 Windows 设置。",true); }
                }));
            };
            server.ErrorDataReceived+=(sender,e)=>{
                if (e.Data!=null && e.Data.StartsWith("本机端口")) ui.Status(e.Data,true);
            };
            server.Exited+=(sender,e)=>ui.Window.Dispatcher.BeginInvoke(new Action(()=>{
                if (closing) return;
                ui.Primary.IsEnabled=false;
                ui.Address.Text="服务未运行";
                ui.Status("请检查 ScriptLatch Community 是否已启动、文件是否完整，以及 47832 端口是否可用。",true);
            }));
            ui.Primary.Click+=(sender,e)=>{
                try { if (started && !server.HasExited) server.StandardInput.WriteLine("open"); }
                catch (IOException) { ui.Status("服务已退出，请重启应用。",true); }
            };
            ui.Secondary.Click+=(sender,e)=>{
                if (Directory.Exists(data)) Process.Start(new ProcessStartInfo(data) {UseShellExecute=true});
            };
            ui.Window.Loaded+=(sender,e)=>{
                if (started) return;
                try {
                    if (!File.Exists(runtime)) throw new FileNotFoundException("请使用完整便携包，或安装 Node.js 24。");
                    started=server.Start();
                    server.BeginOutputReadLine();
                    server.BeginErrorReadLine();
                } catch (Exception ex) { ui.Status(ex.Message,true); }
            };
            ui.Window.Closed+=(sender,e)=>{
                closing=true;
                if (started && !server.HasExited) {
                    try { server.StandardInput.Close(); server.WaitForExit(3000); }
                    catch (IOException) {}
                    catch (InvalidOperationException) {}
                }
                server.Dispose();
            };
            return ui.Window;
        }
    }
}
