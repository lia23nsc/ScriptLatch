using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows;

[assembly:AssemblyTitle("ScriptLatch")]

namespace ScriptLatch
{
    internal class Runner
    {
        [STAThread]
        static int Main(string[] args)
        {
            bool console=args.Length==1 && args[0]=="--console";
            try {
                if (console) {
                    var utf8=new UTF8Encoding(false);
                    Console.SetIn(new StreamReader(Console.OpenStandardInput(),utf8));
                    Console.SetOut(new StreamWriter(Console.OpenStandardOutput(),utf8){AutoFlush=true});
                    Console.SetError(new StreamWriter(Console.OpenStandardError(),utf8){AutoFlush=true});
                }
                var package=new Package(Assembly.GetExecutingAssembly().Location);
                using (var session=new Session(package)) {
                    if (console) return Terminal(package.Info,session);
                    return Launch(package.Info,session);
                }
            } catch (Exception ex) {
                if (console) Console.Error.WriteLine(Describe(ex));
                else MessageBox.Show(Describe(ex),"ScriptLatch",MessageBoxButton.OK,MessageBoxImage.Warning);
                return 1;
            }
        }

        private static string Describe(Exception ex)
        {
            if (ex is CryptographicException || ex is Jose.JoseException)
                return "无法验证安装包或本机许可，请检查包来源及 Windows 用户";
            return ex.Message;
        }

        // An explicit console workflow for operators who need the interpreter's exit code.
        private static int Terminal(Manifest info, Session s)
        {
            Console.WriteLine("{0} | {1} | {2}",info.name,info.entry,info.Addresses);
            Console.WriteLine("Stage: "+s.Stage);
            Console.WriteLine("确认来源可信后输入 RUN 继续，或输入 REQUEST 申请重装");
            var choice=Console.ReadLine();
            if (choice!="RUN" && choice!="REQUEST") return 2;
            Console.WriteLine("授权码（原机重试、补确认或离线运行可留空）");
            var code=Console.ReadLine();
            s.Progress=text=>Console.WriteLine(text);
            try {
                if (choice=="REQUEST") {
                    Console.WriteLine(s.Request(code,Console.ReadLine()??""));
                    return 0;
                }
                Console.WriteLine(s.Run(code));
                return s.Exit;
            } finally {
                if (s.Warning!="") Console.Error.WriteLine(s.Warning);
                Console.WriteLine("Stage: "+s.Stage);
            }
        }

        private static int Launch(Manifest info, Session s)
        {
            var app=new Application();
            return app.Run(CreateWindow(info,s));
        }

        internal static Window CreateWindow(Manifest info, Session s)
        {
            var ui=new Shell();
            bool busy=false,review=false;
            ui.Heading.Text=info.name;
            ui.Badge.Text=info.mode=="once"?(info.view?"一次查看":"一次安装"):"本机许可";
            ui.Address.Text=info.Addresses;
            ui.Entry.Text=(info.view?"受限查看  ·  不运行脚本":"入口  "+info.entry+"   ·   外置文件 "+info.assets.Length+" 个")+
                (info.data==null?"":"\n加密数据  "+info.data.path);
            ui.Window.Closing+=(sender,e)=>{ if (busy) e.Cancel=true; };
            s.Progress=text=>ui.Status(text);
            Action refresh=delegate {
                string action="验证并运行", tip=info.mode=="once"?
                    "安装成功后原码失效。明确失败可在本机重试。":"首次联网激活，之后可用本机当前 Windows 用户离线运行。";
                bool code=true;
                switch (s.Stage) {
                    case "active": action="离线运行"; tip="本机已激活，运行时无需联网。"; code=false; break;
                    case "retry": action="在本机重试"; tip="上次退出码 "+s.Exit+"。留空将沿用上次授权码。"; break;
                    case "claiming": action="继续验证"; tip="正在恢复上一次授权请求。"; code=false; break;
                    case "pending": action="仅补交结果"; tip="脚本已经退出，本次只联网确认，不会再次执行。"; code=false; break;
                    case "done": action="使用新码安装"; tip="已完成过安装，重装需要管理员审批和新码。"; break;
                    case "closed": action="使用新码安装"; tip="原安装记录已关闭，请联系管理员核实后使用新码。"; break;
                    case "running": action="使用新码安装"; tip="上次安装结果未知，请先联系管理员核实。"; break;
                }
                if(info.view) {
                    switch(s.Stage) {
                        case "active": action="离线查看";tip="已绑定本机，可离线查看。";break;
                        case "pending": tip="已查看过资料，本次仅确认结果，不会重新打开。";break;
                        case "done": case "closed": case "running":
                            action="使用新码查看";tip="请向发布者申请新的查看授权。";break;
                        case "claiming": tip="继续验证上次的查看请求。";break;
                        default:
                            action="验证并查看";
                            tip=info.mode=="once"?"首次显示资料后，本次可连续查看。关闭后需要新码。":"首次联网激活，之后本机当前 Windows 用户可离线查看。";
                            break;
                    }
                }
                ui.Label.Text=review?"原授权码":"授权码";
                ui.Review.Visibility=review?Visibility.Visible:Visibility.Collapsed;
                ui.Credentials.Visibility=(review?!s.HasCode:code)?Visibility.Visible:Visibility.Collapsed;
                ui.Description.Text=review?"管理员审核后会另行提供新码。请不要在说明中填写密码或其他隐私信息。":tip;
                ui.Primary.Content=review?(info.view?"提交授权申请":"提交重装申请"):action;
                ui.Secondary.Content=review?"返回":info.view?"申请重新授权":"申请重装";
                ui.Secondary.Visibility=(s.Stage=="pending" || s.Stage=="claiming" || s.Stage=="active")?
                    Visibility.Collapsed:Visibility.Visible;
                ui.Primary.IsEnabled=ui.Secondary.IsEnabled=ui.Code.IsEnabled=ui.Reason.IsEnabled=!busy;
            };
            ui.Secondary.Click+=(sender,e)=>{ review=!review; refresh(); ui.Status(""); };
            ui.Primary.Click+=async (sender,e)=>{
                if (busy) return;
                var value=ui.Code.Text.Trim();
                var reason=ui.Reason.Text.Trim();
                busy=true;
                refresh();
                try {
                    string msg;
                    if(info.view && !review && s.Stage!="pending") {
                        using(var payload=await Task.Run(()=>s.OpenView(value))) {
                            var viewer=new Viewer(ui.Window,payload,s.Watermark,s.MarkViewed);
                            viewer.Window.ShowDialog();
                            msg=viewer.Displayed?"已结束本次查看。":"未显示资料，请检查文件后重试。";
                        }
                        if(s.Stage=="pending") msg=await Task.Run(()=>s.Run(""));
                    } else msg=await Task.Run(()=>review?s.Request(s.HasCode?"":value,reason):s.Run(value));
                    ui.Code.Clear();
                    ui.Reason.Clear();
                    review=false;
                    ui.Status(msg+(s.Warning==""?"":"\n"+s.Warning),s.Exit!=0 || s.Warning!="");
                } catch (Exception ex) {
                    ui.Status(Describe(ex)+(s.Warning==""?"":"\n"+s.Warning),true);
                } finally {
                    busy=false;
                    refresh();
                }
            };
            refresh();
            ui.Status(info.view?"仅在内置窗口显示带标识的资料，不提供复制、保存或打印。":"请核对上方服务地址，仅运行可信发布者提供的脚本。");
            ui.Window.Loaded+=(sender,e)=>{ if (ui.Credentials.IsVisible) ui.Code.Focus(); };
            return ui.Window;
        }
    }
}
