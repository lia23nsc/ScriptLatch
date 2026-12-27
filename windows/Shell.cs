using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;

[assembly:System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

namespace ScriptLatch
{
    internal sealed class Shell
    {
        public readonly Window Window;
        public readonly Button Primary,Secondary;
        public readonly TextBox Code,Reason;
        public readonly TextBlock Heading,Badge,Description,Address,Entry,Label;
        public readonly StackPanel Credentials,Review;
        private readonly TextBlock status;

        public Shell()
        {
            var assembly=Assembly.GetExecutingAssembly();
            using (var stream=assembly.GetManifestResourceStream("Shell.xaml"))
                Window=(Window)XamlReader.Load(stream);
            using (var icon=assembly.GetManifestResourceStream("Mark.png")) {
                var mark=BitmapFrame.Create(icon,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
                Window.Icon=mark;
                ((Image)Window.FindName("Mark")).Source=mark;
            }
            Window.MaxHeight=SystemParameters.WorkArea.Height-12;
            Heading=(TextBlock)Window.FindName("Heading");
            Badge=(TextBlock)Window.FindName("Badge");
            Description=(TextBlock)Window.FindName("Description");
            Address=(TextBlock)Window.FindName("Address");
            Entry=(TextBlock)Window.FindName("Entry");
            Label=(TextBlock)Window.FindName("Label");
            Credentials=(StackPanel)Window.FindName("Credentials");
            Review=(StackPanel)Window.FindName("Review");
            Primary=(Button)Window.FindName("Primary");
            Secondary=(Button)Window.FindName("Secondary");
            Code=(TextBox)Window.FindName("Code");
            Reason=(TextBox)Window.FindName("Reason");
            status=(TextBlock)Window.FindName("Status");
            ((Button)Window.FindName("Source")).Click+=(sender,e)=>{
                try {
                    Process.Start(new ProcessStartInfo("https://github.com/lia23nsc/ScriptLatch") {UseShellExecute=true});
                } catch { Status("无法打开浏览器。项目源码位于 github.com/lia23nsc/ScriptLatch。",true); }
            };
            Appear(Window);
        }

        private static void Appear(UIElement element)
        {
            if (SystemParameters.ClientAreaAnimation)
                element.BeginAnimation(UIElement.OpacityProperty,new DoubleAnimation(.45,1,TimeSpan.FromMilliseconds(160)));
        }

        public void Status(string message, bool error=false)
        {
            if (!Window.CheckAccess()) {
                Window.Dispatcher.BeginInvoke(new Action(()=>Status(message,error)));
                return;
            }
            status.Text=message;
            status.Foreground=new SolidColorBrush(error?Color.FromRgb(176,48,38):Color.FromRgb(49,73,117));
            Appear(status);
        }
    }
}
