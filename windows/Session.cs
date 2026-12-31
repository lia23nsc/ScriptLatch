using System;
using System.IO;
using System.Security.Cryptography;
using System.Collections.Generic;
using System.Text.RegularExpressions;

namespace ScriptLatch
{
    public class Receipt
    {
        public string stage="empty", code, attempt, previous, token;
        public int exit;
    }

    // Each package has a durable record. We never start a script from the reporting path.
    internal sealed class Session : IDisposable
    {
        private readonly Package package;
        private readonly Device device;
        private readonly Service service;
        private readonly FileStream held;
        private readonly string file;
        private readonly byte[] entropy;
        private Receipt state;
        private Receipt viewing;
        public string Stage { get { return state.stage; } }
        public int Exit { get { return state.exit; } }
        public string Warning = "";
        public Action<string> Progress = delegate {};
        public bool HasCode { get { return !String.IsNullOrEmpty(state.code); } }

        public Session(Package pkg)
        {
            package=pkg;
            var info=pkg.Info;
            // The transport may change. Keep the original issuer namespace across both routes.
            string issuer=Device.Hash(info.server+"|"+info.publicKey.x+"|"+info.publicKey.y);
            var parent=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if(string.IsNullOrEmpty(parent)) throw new IOException("无法访问当前 Windows 账户的本地数据目录");
            var folder=Path.Combine(parent,"ScriptLatch Community","licenses",issuer);
            Directory.CreateDirectory(folder);
            file=Path.Combine(folder,info.build+".dat");
            entropy=Package.Utf8.GetBytes(info.build);
            try {
                held=new FileStream(Path.Combine(folder,info.product+".lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
            } catch (IOException) { throw new IOException("该产品已有窗口正在运行，请勿重复启动"); }
            try {
                device=new Device("ScriptLatch.Community."+issuer);
                service=new Service(info,device);
                if (File.Exists(file)) {
                    byte[] raw=ProtectedData.Unprotect(File.ReadAllBytes(file),entropy,DataProtectionScope.CurrentUser);
                    state=Device.Parse<Receipt>(Package.Utf8.GetString(raw));
                } else state=new Receipt();
            } catch { Dispose(); throw; }
        }

        private void Save(Receipt next)
        {
            var bytes=ProtectedData.Protect(Package.Utf8.GetBytes(Device.Json(next)),entropy,DataProtectionScope.CurrentUser);
            string temp=file+"."+Guid.NewGuid().ToString("N")+".tmp";
            using (var output=new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                output.Write(bytes,0,bytes.Length);
                output.Flush(true);
            }
            if (File.Exists(file)) File.Replace(temp,file,null);
            else File.Move(temp,file);
            state=next;
        }

        private static string Normalize(string code)
        {
            code=Regex.Replace((code??"").ToUpperInvariant(),@"[-\s]","");
            if (!Regex.IsMatch(code,@"^[0-9A-HJKMNP-TV-Z]{20}$")) throw new ArgumentException("请输入完整的 20 位授权码");
            return code;
        }

        public string Request(string code,string reason)
        {
            object value=String.IsNullOrWhiteSpace(code) && HasCode ? state.code : Normalize(code);
            var reply=service.Post("reinstall",new Dictionary<string,object>{
                {"code",value},{"reason",reason},{"request",Guid.NewGuid().ToString("D")}});
            Guid id;
            if(!Guid.TryParseExact(reply.id,"D",out id)) throw new NetworkError();
            return "申请已提交 · "+reply.id.Substring(0,8)+"\n请联系发布者，审批通过后使用新码。";
        }

        private string Confirm()
        {
            Progress(package.Info.view?"正在确认查看结果":"正在确认安装结果");
            int exit=state.exit;
            Reply result;
            try {
                result=service.Post("finish",new Dictionary<string,object>{{"attempt",state.attempt},{"exit",exit}});
            } catch (Denied denial) {
                if (denial.Status==409) Save(new Receipt {stage="closed",code=state.code,exit=exit});
                throw;
            }
            if (result.state!=(exit==0?"done":"retry")) throw new NetworkError();
            Save(new Receipt {stage=result.state,code=state.code,attempt=state.attempt,exit=exit});
            if(package.Info.view) return "本次查看已完成，原授权码已使用。";
            return exit==0?"安装已完成，本次授权已使用。":"脚本退出码 "+exit+"，可在本机重试。";
        }

        private Receipt Claim(string input)
        {
            string code=String.IsNullOrWhiteSpace(input) && (Stage=="claiming" || Stage=="retry") ?
                state.code : Normalize(input);
            if ((Stage=="done" || Stage=="running" || Stage=="closed") && state.code==code)
                throw new InvalidOperationException(package.Info.view?"旧码已使用，请申请新的查看授权。":"旧码无法再次执行，请提交重装申请");
            if (Stage=="claiming" && code!=state.code)
                throw new InvalidOperationException("上次请求尚未确认，请先使用原码继续");
            var old=state;
            if (Stage!="claiming") Save(new Receipt {stage="claiming",code=code,attempt=Guid.NewGuid().ToString("D"),
                previous=Stage=="retry" && state.code==code ? state.attempt : ""});
            var next=state;
            try {
                var result=service.Post("claim",new Dictionary<string,object>{{"code",code},{"attempt",next.attempt},{"previous",next.previous}});
                if (String.IsNullOrEmpty(result.token)) throw new NetworkError();
                return new Receipt {stage="granted",code=code,attempt=next.attempt,token=result.token};
            } catch (Denied denial) {
                if (denial.Status==403 || denial.Status==409 || denial.Status==404)
                    Save(old.stage=="claiming"?new Receipt():old);
                throw;
            }
        }

        internal Payload OpenView(string code)
        {
            if(!package.Info.view || Stage=="pending") throw new InvalidOperationException();
            package.Preflight();
            Progress(Stage=="active"?"正在验证本机许可":"正在验证查看授权");
            var grant=Stage=="active"?state:Claim(code);
            var result=new Payload(package,package.Open(grant.token,device,grant.attempt));
            viewing=grant;
            return result;
        }

        internal string Watermark {
            get {return "SL  "+viewing.code.Substring(viewing.code.Length-4)+"  /  "+device.Id.Substring(0,10);}
        }

        // Persist the decision before showing the first readable page. Invalid
        // documents do not complete a once-only session. Recovery only reports.
        internal void MarkViewed()
        {
            if(!package.Info.view || viewing==null) throw new InvalidOperationException();
            if(package.Info.mode=="offline") {
                if(Stage=="active") return;
                viewing.stage="active";
                Save(viewing);
            } else {
                Save(new Receipt {stage="pending",attempt=viewing.attempt,code=viewing.code,exit=0});
            }
        }

        public string Run(string code)
        {
            Warning="";
            if (Stage=="pending") return Confirm();
            if (package.Info.view) throw new InvalidOperationException("这是受限查看资料包，请双击 EXE 使用内置查看器。");
            bool offline=package.Info.mode=="offline";
            if (Stage=="running" && String.IsNullOrWhiteSpace(code))
                throw new InvalidOperationException("上次执行结果未知，请联系发布者审批，勿重复安装");
            Progress("检查入口与外部资源");
            var scripts=new Scripts(package);
            try {
                Progress(Stage=="active"?"正在验证本机许可":"正在验证授权");
                var launch=Stage=="active"?state:Claim(code);
                using(var payload=new Payload(package,package.Open(launch.token,device,launch.attempt)))
                    scripts.Prepare(payload,Progress);
                if (offline) {
                    if (Stage!="active") {
                        launch.stage="active";
                        Save(launch);
                    }
                } else {
                    // A power loss between starting the interpreter and recording its result is ambiguous.
                    Save(new Receipt {stage="running",code=launch.code,attempt=launch.attempt});
                }
                Progress("入口运行中，请等待程序退出");
                int exit;
                try { exit=scripts.Run(); }
                catch (System.ComponentModel.Win32Exception) {
                    if (!offline) Save(new Receipt {stage="pending",attempt=launch.attempt,code=launch.code,exit=-1});
                    throw;
                }
                if (offline) {
                    state.exit=exit;
                    return exit==0 ? "运行结束，本机许可已保存。" : "脚本退出码 "+exit+"，本机许可仍然有效。";
                }
                Save(new Receipt {stage="pending",attempt=launch.attempt,code=launch.code,exit=exit});
            } finally {
                scripts.Dispose();
                Warning=scripts.CleanupNote;
            }
            return Confirm();
        }

        public void Dispose()
        {
            if (device!=null) device.Dispose();
            if (held!=null) held.Dispose();
        }
    }
}
