using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace ScriptLatch.Desktop
{
    internal sealed partial class ServerWindow
    {
        internal readonly Window Window;
        internal string Origin {get; private set;}
        internal byte[] Supplied {get; private set;}
        internal bool Remember {get; private set;}
        internal bool Deployed {get; private set;}
        internal bool ForgotCurrent {get; private set;}
        private readonly string root,data,current,backup;
        private readonly TextBox address;
        private readonly PasswordBox token;
        private readonly Button primary;
        private readonly ComboBox accounts;
        private CloudDeployment session;
        private CloudPlan approved;
        private bool deployTab,closed;

        private T Find<T>(string name) where T:FrameworkElement {return (T)Window.FindName(name);}
        private Button Action(string name) {return Find<Button>(name);}
        private TextBlock Label(string name) {return Find<TextBlock>(name);}

        internal ServerWindow(Window owner,string root,string data,string origin)
        {
            this.root=root; this.data=data; current=origin;
            backup=Path.Combine(data,"Deployments");
            using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("Server.xaml"))
                Window=(Window)XamlReader.Load(stream);
            Window.Owner=owner;
            Window.Icon=owner.Icon;
            Window.Height=Math.Min(Window.Height,SystemParameters.WorkArea.Height);
            Window.Width=Math.Min(Window.Width,SystemParameters.WorkArea.Width);
            address=Find<TextBox>("Address");
            token=Find<PasswordBox>("Token");
            accounts=Find<ComboBox>("Accounts");
            primary=Action("Primary");
            InitGateway();
            foreach(var name in new[]{"ConnectTab","DeployTab","Primary","Remove","Backup","Forget","Cancel"})
                Desktop.Feedback(Action(name));
            address.Text=current??"";
            address.TextChanged+=(s,e)=>{token.Clear();Find<CheckBox>("Remember").IsChecked=false;LoginHint();Status("");};
            token.PasswordChanged+=(s,e)=>{
                var remember=Find<CheckBox>("Remember");
                remember.IsEnabled=token.SecurePassword.Length>0;
                if(!remember.IsEnabled) remember.IsChecked=false;
            };
            Action("ConnectTab").Click+=(s,e)=>Switch(false);
            Action("DeployTab").Click+=(s,e)=>Switch(true);
            Action("Forget").Click+=(s,e)=>Forget();
            Action("Remove").Click+=(s,e)=>{
                if(MessageBox.Show(Window,"移除当前服务器地址并清除它保存的登录？已部署的服务和密钥备份会保留。",
                    "移除地址",MessageBoxButton.OKCancel,MessageBoxImage.Question,MessageBoxResult.Cancel)!=MessageBoxResult.OK) return;
                try {
                    new AdminLogin(data,current).Forget();
                    Origin=null;
                    Window.DialogResult=true;
                } catch(Exception) { Status("未能移除地址，请检查本机账户的文件权限。",true); }
            };
            Action("Backup").Click+=(s,e)=>{
                try { Process.Start(new ProcessStartInfo(backup){UseShellExecute=true}); }
                catch(Exception) { Status("无法打开备份目录。",true); }
            };
            primary.Click+=(s,e)=>{
                if(gatewayTab) AdvanceGateway();
                else if(!deployTab) Connect();
                else if(session==null) Start();
                else Confirm();
            };
            accounts.SelectionChanged+=(s,e)=>ShowPlan();
            Window.Closing+=(s,e)=>{
                if(gatewayChanging) {e.Cancel=true;Status("正在确认云端版本，请在核对或恢复完成后关闭。");return;}
                if(gatewayPublishing && MessageBox.Show(Window,"中止后，已创建的 Netlify 站点可能仍会保留。确认退出？",
                    "中止网关部署",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes) {e.Cancel=true;return;}
                if(approved!=null && !Deployed && MessageBox.Show(Window,"中止部署可能保留已创建的云端资源。仍要退出吗？",
                    "中止部署",MessageBoxButton.YesNo,MessageBoxImage.Warning,MessageBoxResult.No)!=MessageBoxResult.Yes) e.Cancel=true;
            };
            Window.Closed+=(s,e)=>{closed=true;token.Clear();if(session!=null) session.Dispose();};
            Window.Loaded+=(s,e)=>{Switch(false);address.Focus();};
        }

        private static void Fade(UIElement element)
        {
            if(SystemParameters.ClientAreaAnimation)
                element.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(.15,1,TimeSpan.FromMilliseconds(150)));
        }

        private void Status(string message,bool error=false)
        {
            var label=Label("Status");
            label.Text=message;
            label.Visibility=string.IsNullOrEmpty(message)?Visibility.Collapsed:Visibility.Visible;
            label.Foreground=error?Brushes.Firebrick:Brushes.RoyalBlue;
            Fade(label);
        }

        private void Switch(bool deploy,bool gateway=false)
        {
            if(session!=null) return;
            deployTab=deploy;
            gatewayTab=gateway;
            token.Clear();
            Action("ConnectTab").Tag=deploy||gateway?null:"Selected";
            Action("DeployTab").Tag=deploy?"Selected":null;
            Action("GatewayTab").Tag=gateway?"Selected":null;
            Find<StackPanel>("GatewayPanel").Visibility=gateway?Visibility.Visible:Visibility.Collapsed;
            Find<StackPanel>("Connection").Visibility=deploy||gateway?Visibility.Collapsed:Visibility.Visible;
            Find<StackPanel>("Deployment").Visibility=deploy?Visibility.Visible:Visibility.Collapsed;
            Action("Remove").Visibility=!deploy && !gateway && current!=null?Visibility.Visible:Visibility.Collapsed;
            Action("Backup").Visibility=deploy && Directory.Exists(backup)?Visibility.Visible:Visibility.Collapsed;
            primary.Content=deploy?"授权 Cloudflare":"连接服务器";
            primary.IsDefault=!gateway;
            primary.IsEnabled=true;
            LoginHint();
            Status("");
            if(gateway) ResetGateway();
            Fade(Find<StackPanel>(gateway?"GatewayPanel":deploy?"Deployment":"Connection"));
        }

        private void LoginHint()
        {
            bool saved=false;
            try {saved=new AdminLogin(data,CommunitySettings.Normalize(address.Text)).Saved;}
            catch(InvalidDataException) { }
            Action("Forget").Visibility=saved?Visibility.Visible:Visibility.Collapsed;
            Label("LoginHint").Text=saved?"留空使用已保存的登录。输入新令牌后，以本次勾选为准。":
                "留空可在管理台手动登录。请勿在共享账户上记住登录。";
        }

        private void Forget()
        {
            try {
                string site=CommunitySettings.Normalize(address.Text);
                new AdminLogin(data,site).Forget();
                if(site==current) ForgotCurrent=true;
                token.Clear();
                LoginHint();
                Status("已清除此地址的登录，部署备份仍会保留。");
            } catch(Exception) {Status("无法清除保存的登录。",true);}
        }

        private void Connect()
        {
            try {
                Origin=CommunitySettings.Normalize(address.Text);
                Remember=Find<CheckBox>("Remember").IsChecked==true;
                Supplied=token.SecurePassword.Length==0?null:new AdminLogin(data,Origin).Protect(token.Password);
                Window.DialogResult=true;
            } catch(InvalidDataException ex) {Status(ex.Message,true);}
            catch(Exception) {Status("无法使用当前 Windows 账户保护登录信息。",true);}
        }

        private async void Start()
        {
            var helper=new CloudDeployment();
            session=helper;
            Find<Panel>("Tabs").IsEnabled=false;
            primary.IsEnabled=false;
            primary.Content="准备授权";
            Status("正在校验并准备随包附带的 Cloudflare 部署工具…");
            try {await helper.Run(root,data,Receive);}
            catch(Exception) {
                helper.Dispose();
                if(!closed) Failed("无法启动部署工具。请检查安装文件是否完整、本机有足够空间，并重试。");
            }
        }

        private void ShowPlan()
        {
            var plan=accounts.SelectedItem as CloudPlan;
            primary.IsEnabled=plan!=null && approved==null;
            Label("PlanInfo").Text=plan==null?"请选择要部署的 Cloudflare 账户":(plan.existing?"更新已有服务  ·  ":"新建服务  ·  ")+plan.name;
            Label("PlanHint").Text=plan!=null && plan.existing?"保留已有数据和密钥，使用原 D1 绑定。请确认已备份。":"请确认所选账户与套餐。付费账户可能产生费用。";
            primary.Content=plan!=null && plan.existing?"确认更新":"一键部署";
        }

        private void Confirm()
        {
            var plan=accounts.SelectedItem as CloudPlan;
            if(plan==null || approved!=null) return;
            try {
                session.Select(plan);
                approved=plan;
                accounts.IsEnabled=primary.IsEnabled=false;
                primary.Content="部署中";
            } catch(Exception) {session.Dispose();Failed("授权会话已失效，请重新授权。");}
        }

        private void Receive(CloudNotice notice)
        {
            if(closed) return;
            switch(notice.kind) {
                case "browser":
                    if(!CloudDeployment.LoginPage(notice.url)) throw new InvalidDataException();
                    Process.Start(new ProcessStartInfo(notice.url){UseShellExecute=true});
                    break;
                case "stage":
                    Status(Phase(notice.phase));
                    break;
                case "accounts":
                    if(notice.plans==null || notice.plans.Length==0 || approved!=null) throw new InvalidDataException();
                    foreach(var plan in notice.plans) if(!plan.Valid()) throw new InvalidDataException();
                    accounts.ItemsSource=notice.plans;
                    accounts.Visibility=Visibility.Visible;
                    accounts.IsEnabled=true;
                    accounts.SelectedIndex=notice.plans.Length==1?0:-1;
                    ShowPlan();
                    Status("浏览器授权完成。请核对账户和服务名称。");
                    break;
                case "ready":
                    if(approved==null || approved.id!=notice.id || !approved.Matches(notice.origin)) throw new InvalidDataException();
                    Origin=CommunitySettings.Normalize(notice.origin);
                    Remember=Find<CheckBox>("RememberNew").IsChecked==true;
                    Deployed=true;
                    try {Supplied=new AdminLogin(data,Origin).Import(Path.Combine(backup,approved.id));}
                    catch(Exception) {
                        MessageBox.Show(Window,"已部署成功。无法读取本机登录配置，请从备份目录获取管理员令牌后手动登录。","授权服务器");
                    }
                    Window.DialogResult=true;
                    break;
                case "error": Failed(ErrorMessage(notice.phase));break;
                default: throw new InvalidDataException();
            }
        }

        private void Failed(string message)
        {
            session=null;
            approved=null;
            accounts.ItemsSource=null;
            accounts.Visibility=Visibility.Collapsed;
            Find<Panel>("Tabs").IsEnabled=true;
            primary.Content="重新授权";
            primary.IsEnabled=true;
            Action("Backup").Visibility=Directory.Exists(backup)?Visibility.Visible:Visibility.Collapsed;
            Status(message,true);
        }

        private static string Phase(string phase)
        {
            switch(phase) {
                case "login": return "请在浏览器登录自己的 Cloudflare 账户并允许 Wrangler 访问。";
                case "identity": return "正在读取已授权的账户…";
                case "config": return "正在准备本机部署配置…";
                case "database": return "正在创建 D1 数据库…";
                case "schema": return "正在初始化授权表…";
                case "publish": return "正在发布 Worker 和管理台…";
                default: return "正在核对部署地址…";
            }
        }

        private static string ErrorMessage(string phase)
        {
            switch(phase) {
                case "port": return "授权回调端口 8976 已被占用。请先结束其他 Wrangler 登录。";
                case "login": return "授权未完成或已超时。请检查网络，并在浏览器中允许访问。";
                case "identity": return "没有可用账户。请核对 Cloudflare 账户和权限。";
                case "subdomain": return "请先在 Cloudflare 的 Workers & Pages 中注册 workers.dev 子域名，再重试。";
                case "limit": return "Cloudflare 提示额度受限，请检查用量和账户限制。";
                case "config": return "无法读取部署配置。请检查权限或从备份恢复原目录。";
                case "recovery": return GatewayMessage(phase,true);
                case "address": return "未确认发布地址。请到 Cloudflare 核对服务，或用原账户重试。";
                default: return "部署未完成。请核对网络、D1 和 Workers 权限，使用同一账户重试。";
            }
        }
    }
}
