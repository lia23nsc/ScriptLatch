using System;
using System.IO;
using System.Net;
using System.Reflection;
using System.Security.Authentication;

// Process-local transport fixture. Invoke the actual packaged launcher without
// editing it, installing a root certificate, or changing machine DNS/proxy settings.
sealed class RouteProbe : IWebRequestCreate
{
    private readonly int port;
    RouteProbe(string value) { port=Int32.Parse(value); }
    public WebRequest Create(Uri uri)
    {
        if (port<=0 || !uri.AbsolutePath.StartsWith("/api/client/")) throw new InvalidOperationException();
        return WebRequest.Create("http://127.0.0.1:"+port+uri.PathAndQuery);
    }

    static int Main(string[] args)
    {
        if (!WebRequest.RegisterPrefix("https://routing.fixture.workers.dev/",new RouteProbe(args[1])) ||
            !WebRequest.RegisterPrefix("https://routing-fixture.netlify.app/",new RouteProbe(args[2]))) return 91;
        var client=Assembly.LoadFile(Path.GetFullPath(args[0]));
        var classify=client.GetType("ScriptLatch.Service").GetMethod("Transient",BindingFlags.Static|BindingFlags.NonPublic);
        foreach (var status in new[]{WebExceptionStatus.TrustFailure,WebExceptionStatus.SecureChannelFailure,
            WebExceptionStatus.ProtocolError,WebExceptionStatus.RequestCanceled,WebExceptionStatus.ServerProtocolViolation})
            if ((bool)classify.Invoke(null,new object[]{new WebException("test",status)})) return 92;
        var tls=new WebException("test",new AuthenticationException(),WebExceptionStatus.ReceiveFailure,null);
        if ((bool)classify.Invoke(null,new object[]{new IOException("test",tls)})) return 93;
        return (int)client.EntryPoint.Invoke(null,new object[]{new[]{"--console"}});
    }
}
