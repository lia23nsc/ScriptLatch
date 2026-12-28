using System;
using System.IO;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ScriptLatch.Desktop
{
    // Only the selected HTTPS origin and the last explicit mode go into preferences.
    internal sealed class CommunitySettings
    {
        public string Origin { get; set; }
        public bool UseServer { get; set; }

        internal static string Normalize(string text)
        {
            string raw=(text??"").Trim();
            Uri uri;
            if(!Regex.IsMatch(raw,@"\Ahttps://(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::[0-9]{1,5})?/?\z",RegexOptions.IgnoreCase)
                || !Uri.TryCreate(raw,UriKind.Absolute,out uri) || uri.Scheme!="https" || uri.Port<1 ||
                uri.UserInfo!="" || uri.PathAndQuery!="/" || uri.Fragment!="" || uri.Host.EndsWith(".") ||
                uri.HostNameType==UriHostNameType.Unknown || uri.HostNameType==UriHostNameType.Basic)
                throw new InvalidDataException("请输入 HTTPS 根地址，不要带路径、账号、参数或片段。");
            return uri.GetLeftPart(UriPartial.Authority);
        }

        internal static CommunitySettings Load(string data)
        {
            string path=Path.Combine(data,"connection.json");
            if(File.Exists(path)) {
                try {
                    var prefs=new JavaScriptSerializer().Deserialize<CommunitySettings>(File.ReadAllText(path));
                    if(prefs!=null) {
                        prefs.Origin=Normalize(prefs.Origin);
                        return prefs;
                    }
                } catch(Exception) { /* Invalid or interrupted settings start locally. */ }
            }
            return new CommunitySettings();
        }

        internal void Save(string data)
        {
            Directory.CreateDirectory(data);
            string path=Path.Combine(data,"connection.json");
            if(string.IsNullOrEmpty(Origin)) {
                if(File.Exists(path)) File.Delete(path);
                return;
            }
            Origin=Normalize(Origin);
            string temp=path+"."+Guid.NewGuid().ToString("N")+".tmp";
            try {
                File.WriteAllText(temp,new JavaScriptSerializer().Serialize(this));
                if(File.Exists(path)) File.Replace(temp,path,null);
                else File.Move(temp,path);
            } finally {if(File.Exists(temp)) File.Delete(temp);}
        }
    }
}
