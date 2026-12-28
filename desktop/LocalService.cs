using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;

namespace ScriptLatch.Desktop
{
    // Own the loopback service for this window. Never attach to a pre-existing listener.
    internal sealed class LocalService : IDisposable
    {
        private readonly Process process;
        private readonly TaskCompletionSource<Uri> ready=new TaskCompletionSource<Uri>();
        private bool started,disposed;
        public event Action Stopped;

        public LocalService(string root,string data,int port)
        {
            var start=new ProcessStartInfo(Path.Combine(root,"runtime","node.exe"),"local.mjs --desktop") {
                WorkingDirectory=root, UseShellExecute=false, CreateNoWindow=true,
                RedirectStandardInput=true, RedirectStandardOutput=true, RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8, StandardErrorEncoding=Encoding.UTF8
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            start.EnvironmentVariables["SL_PORT"]=port.ToString();
            start.EnvironmentVariables["SL_DATA"]=data;
            process=new Process {StartInfo=start,EnableRaisingEvents=true};
            process.OutputDataReceived+=(s,e)=>{
                Uri uri;
                if (Uri.TryCreate(e.Data,UriKind.Absolute,out uri) && uri.Scheme=="http" &&
                    uri.Host=="127.0.0.1" && uri.UserInfo=="" && uri.PathAndQuery=="/" &&
                    (port==0 || uri.Port==port) && uri.Fragment.StartsWith("#open=",StringComparison.Ordinal))
                    ready.TrySetResult(uri);
            };
            process.Exited+=(s,e)=>{
                ready.TrySetCanceled();
                var handler=Stopped;
                if (!disposed && handler!=null) handler();
            };
        }

        public async Task<Uri> Start()
        {
            started=process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            if (await Task.WhenAny(ready.Task,Task.Delay(15000))!=ready.Task) throw new TimeoutException();
            return await ready.Task;
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed=true;
            ready.TrySetCanceled();
            try {
                if (started && !process.HasExited) {
                    process.StandardInput.Close();
                    process.WaitForExit(2500);
                }
            } catch (IOException) { }
              catch (InvalidOperationException) { }
            process.Dispose();
        }
    }
}
