using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;

namespace ScriptLatch.Desktop
{
    internal sealed class GatewayPlan
    {
        public string id { get; set; }
        public string kind { get; set; }
        public string name { get; set; }
        public string label { get; set; }
        internal static bool SiteName(string value)
        {
            return Regex.IsMatch(value??"",@"\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z") && !value.Contains("--");
        }
        internal static bool LoginPage(string value)
        {
            return Regex.IsMatch(value??"",@"\Ahttps://app\.netlify\.com/authorize\?response_type=ticket&ticket=[a-zA-Z0-9_-]{6,128}&utm_source=cli&utm_campaign=integrations\z");
        }
        internal static string Address(string value)
        {
            string origin=CommunitySettings.Normalize(value);
            var match=Regex.Match(origin,@"\Ahttps://([a-z0-9-]+)\.netlify\.app\z");
            if(!match.Success || !SiteName(match.Groups[1].Value))
                throw new InvalidDataException("请填写正式的 https://站名.netlify.app 根地址，不能使用预览地址。");
            return origin;
        }
        internal bool Valid()
        {
            return Regex.IsMatch(id??"",@"\An[0-9]{1,5}\z") && SiteName(name) &&
                (kind=="new" || kind=="empty" || kind=="reuse") && !string.IsNullOrWhiteSpace(label);
        }
        public override string ToString()
        {
            return label+"  ·  "+(kind=="new"?"新建专用站点":kind=="empty"?"空站 "+name:"复用 "+name);
        }
    }

    internal sealed partial class ServerWindow
    {
        private bool gatewayTab,gatewayPublishing,gatewayChanging;
        private string gatewayStep,expectedSite;
        private TextBox gatewayAddress;
        private ComboBox sites;
        private bool HasIssuer {get {return current!=null && !new Uri(current).Host.EndsWith(".netlify.app",StringComparison.OrdinalIgnoreCase);}}

        private void InitGateway()
        {
            gatewayAddress=Find<TextBox>("GatewayAddress");
            sites=Find<ComboBox>("GatewaySites");
            foreach(var name in new[]{"GatewayTab","CheckGateway","OpenSite","CopyGateway"}) Desktop.Feedback(Action(name));
            Action("GatewayTab").Click+=(s,e)=>Switch(false,true);
            Action("CheckGateway").Click+=(s,e)=>StartGateway(true);
            Action("CopyGateway").Click+=(s,e)=>{
                try {Clipboard.SetText(GatewayPlan.Address(gatewayAddress.Text));}
                catch(Exception) {Status("复制失败，请手动选择网关地址。",true);}
            };
            Action("OpenSite").Click+=(s,e)=>{
                try {
                    var host=new Uri(GatewayPlan.Address(gatewayAddress.Text)).Host;
                    Process.Start(new ProcessStartInfo("https://app.netlify.com/projects/"+host.Split('.')[0]+"/configuration/general#visitor-access"){UseShellExecute=true});
                } catch(Exception) {Status("请在 Netlify 项目设置中打开 Visitor access。",true);}
            };
            sites.SelectionChanged+=(s,e)=>{
                if(gatewayStep!="choose") return;
                var plan=sites.SelectedItem as GatewayPlan;
                primary.IsEnabled=plan!=null;
                if(plan==null) return;
                Label("GatewayPlanInfo").Text="https://"+plan.name+".netlify.app  ·  "+
                    (plan.kind=="reuse"?"只检查已有网关，不覆盖内容。":"确认后将发布正式站点，消耗所选团队的额度。");
                primary.Content=plan.kind=="reuse"?"检查已有网关":"一键部署网关";
            };
        }

        private void ResetGateway()
        {
            gatewayStep="start";
            expectedSite=null;
            gatewayPublishing=gatewayChanging=false;
            Label("GatewayIssuer").Text=HasIssuer?"管理服务  "+current:"可直接自检。部署前请先连接自己的 HTTPS 管理服务。";
            Label("GatewayHint").Text="首次使用会联网安装固定版本的 Netlify CLI，临时授权由本人在浏览器完成。Free 额度用尽会暂停团队项目，付费套餐可能计费。";
            Label("GatewayPlanInfo").Text="";
            Label("GatewayGuidance").Visibility=Find<StackPanel>("GatewayCheck").Visibility=Visibility.Visible;
            sites.ItemsSource=null;
            sites.Visibility=Visibility.Collapsed;
            Action("OpenSite").Visibility=Action("CopyGateway").Visibility=Visibility.Collapsed;
            Find<Panel>("Tabs").IsEnabled=Action("CheckGateway").IsEnabled=true;
            gatewayAddress.IsReadOnly=false;
            primary.Content="授权 Netlify";
            primary.IsEnabled=HasIssuer;
        }

        private async void StartGateway(bool checkOnly)
        {
            if(session!=null || (!checkOnly && !HasIssuer)) return;
            string request;
            try {
                expectedSite=checkOnly?GatewayPlan.Address(gatewayAddress.Text):null;
                request=new JavaScriptSerializer().Serialize(new {issuer=checkOnly?null:current,check=expectedSite});
            } catch(InvalidDataException ex) {Status(ex.Message,true);return;}
            if(!checkOnly) {
                gatewayAddress.Clear();
                Find<StackPanel>("GatewayCheck").Visibility=Visibility.Collapsed;
            }
            var helper=new CloudDeployment();
            session=helper;
            gatewayStep=checkOnly?"check":"authorize";
            Find<Panel>("Tabs").IsEnabled=primary.IsEnabled=Action("CheckGateway").IsEnabled=false;
            Action("OpenSite").Visibility=Action("CopyGateway").Visibility=Visibility.Collapsed;
            gatewayAddress.IsReadOnly=true;
            primary.Content=checkOnly?"检查中":"授权中";
            Status(checkOnly?"正在匿名直连网关…":"正在准备独立的部署环境…");
            try {await helper.Run(root,data,ReceiveGateway,request);}
            catch(Exception) {
                helper.Dispose();
                if(!closed && session==helper) GatewayError(gatewayChanging?"recovery":"helper");
            }
        }

        private void AdvanceGateway()
        {
            if(gatewayStep=="start") {StartGateway(false);return;}
            if(session==null || !primary.IsEnabled) return;
            string choice;
            if(gatewayStep=="choose") {
                var plan=sites.SelectedItem as GatewayPlan;
                if(plan==null || !plan.Valid()) return;
                choice=plan.id;
                expectedSite="https://"+plan.name+".netlify.app";
                gatewayPublishing=plan.kind!="reuse";
                sites.IsEnabled=false;
            } else if(gatewayStep=="retry" || gatewayStep=="switch") choice=gatewayStep;
            else return;
            gatewayStep="busy";
            primary.IsEnabled=false;
            primary.Content="处理中";
            try {session.GatewayChoice(choice);}
            catch(Exception) {session.Dispose();GatewayError("helper");}
        }

        private void ReceiveGateway(CloudNotice notice)
        {
            if(closed) return;
            if(notice.kind=="browser") {
                bool allowed=gatewayStep=="authorize"?GatewayPlan.LoginPage(notice.url):
                    gatewayStep=="busy" && CloudDeployment.LoginPage(notice.url);
                if(!allowed) throw new InvalidDataException();
                Process.Start(new ProcessStartInfo(notice.url){UseShellExecute=true});
                return;
            }
            if(notice.kind=="error") {GatewayError(notice.phase);return;}
            if(notice.kind=="stage") {
                if(notice.phase=="switch") gatewayChanging=true;
                Status(GatewayMessage(notice.phase,false));
                return;
            }
            if(notice.kind=="sites" && gatewayStep=="authorize") {
                if(notice.sites==null || notice.sites.Length==0) throw new InvalidDataException();
                foreach(var item in notice.sites) if(!item.Valid()) throw new InvalidDataException();
                gatewayStep="choose";
                sites.ItemsSource=notice.sites;
                sites.Visibility=Visibility.Visible;
                sites.IsEnabled=true;
                primary.Content="选择站点";
                sites.SelectedIndex=notice.sites.Length==1?0:-1;
                Status("请核对团队、套餐和站名。已有内容的站点不会被覆盖。");
                return;
            }
            if(expectedSite==null || notice.origin!=expectedSite || GatewayPlan.Address(notice.origin)!=expectedSite)
                throw new InvalidDataException();
            gatewayPublishing=false;
            Find<StackPanel>("GatewayCheck").Visibility=Visibility.Visible;
            Label("GatewayGuidance").Visibility=sites.Visibility=Visibility.Collapsed;
            Label("GatewayPlanInfo").Text="";
            Label("GatewayHint").Text="只转发领取、结果回传和重装申请。不会修改已经发出的 EXE。";
            gatewayAddress.Text=expectedSite;
            Action("CopyGateway").Visibility=Visibility.Visible;
            if(notice.kind=="retry" || notice.kind=="verified") {
                bool retry=notice.kind=="retry";
                Action("OpenSite").Visibility=retry?Visibility.Visible:Visibility.Collapsed;
                gatewayStep=retry?"retry":"switch";
                primary.Content=retry?"重新检测":"授权并切换";
                primary.IsEnabled=true;
                Status(retry?GatewayMessage(notice.phase,true):
                    "自检通过。继续将授权 Cloudflare。新 EXE 会显示 Worker 地址，优先直连，网络故障时改用 Netlify。",retry);
                return;
            }
            if(notice.kind!="ready") throw new InvalidDataException();
            session=null;
            ResetGateway();
            Label("GatewayGuidance").Visibility=Visibility.Collapsed;
            Action("CopyGateway").Visibility=Visibility.Visible;
            if(notice.phase=="checked") Status("匿名直连通过 · "+notice.elapsed+" 毫秒。3 个接口有响应，未测试真实激活。");
            else if(notice.phase=="manual") {
                Label("GatewayHint").Text="此服务没有匹配的本机部署记录。请备份配置，在服务端把 ACTIVATION_ORIGIN 设为下方地址并重新部署。";
                Status("网关已连通，管理服务未修改。请重新打包，核对客户激活地址，再用测试码验证。旧包地址不变。");
            } else if(notice.phase=="switched")
                Status("测试包双线路已核对。新包优先直连，故障时用 Netlify。旧包不变，请在客户网络用测试码验证。");
            else throw new InvalidDataException();
        }

        private void GatewayError(string phase)
        {
            session=null;
            ResetGateway();
            Status(GatewayMessage(phase,true),true);
        }

        private static string GatewayMessage(string phase,bool failed)
        {
            switch(phase) {
                case "toolkit": return failed?"部署工具安装失败，请检查 npm 官方仓库连通性、系统 tar 和磁盘空间。":"正在校验并准备 Netlify CLI，首次安装可能需要几分钟…";
                case "netlifyLogin": return failed?"Netlify 授权未完成，请重新授权。":"请在浏览器登录自己的 Netlify 账户并授权。";
                case "netlifySites": return failed?"无法确认 Netlify 团队或站点，请重新授权。":"正在读取可用团队和专用站点…";
                case "netlifyCreate": return failed?"站点创建未确认，请先查看 Netlify 控制台。":"正在创建专用站点…";
                case "netlifyDeploy": return failed?"发布未确认，请先检查站点和可用额度。管理服务未切换。":"正在发布客户网关和网络自检页…";
                case "visibility": return "匿名访问受限。请在 Netlify 的 Project visibility 将 Production 设为 Public，保持预览私有。保存后重新检测。";
                case "gatewayMismatch": return "站点与所选管理服务或网关版本不符，未切换。请确认后改用新的专用站点。";
                case "gatewayAddress": return "请检查管理服务与网关的 HTTPS 根地址，网关不能作为上游服务。";
                case "upstream": return "网关能访问，但上游授权服务未就绪。请检查管理服务地址和运行情况。";
                case "interfaces": return "客户接口没有返回预期结果。请核对授权服务兼容性和网关配置。";
                case "gatewayOffline": return failed?"匿名直连失败。请检查网络认证、站点地址和可见性。":"正在检查匿名访问、上游和三个客户接口…";
                case "version": return failed?"管理服务版本或部署配置不匹配，未切换。请核对备份和云端部署。":"正在核对现有 Worker 版本和生成的包地址…";
                case "switch": return "正在切换 Worker 版本，请勿退出…";
                case "preview": return failed?"无法核实测试包地址，请检查服务版本。":"正在生成临时测试包并核对实际激活地址…";
                case "rollback": return "正在恢复之前的 Worker 版本…";
                case "restored": return "切换未通过核对，已确认上一个 Worker 版本仍在使用。";
                case "recovery": return "无法确认云端版本。请暂停发包，根据部署备份中的 gateway-pending.json 核对 Cloudflare 部署记录。";
                case "limit": return "服务额度或请求频率受限，请核对套餐用量。";
                case "login": case "identity": case "port": return failed?ErrorMessage(phase):Phase(phase);
                default: return "无法完成网关操作，请检查地址、网络和安装文件。";
            }
        }
    }
}
