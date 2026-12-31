using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;

namespace ScriptLatch
{
    // Use the installed interpreters as normal child processes. Never change the system execution policy.
    internal sealed class Scripts : IDisposable
    {
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        private static extern bool CreateHardLink(string newName, string existingName, IntPtr reserved);
        private readonly string work;
        private readonly Package package;
        private readonly List<string> files=new List<string>();
        private readonly HashSet<string> folders=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly ProcessStartInfo command;
        public string CleanupNote = "";

        private static string Python()
        {
            var launcher=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"py.exe");
            if (File.Exists(launcher)) return launcher;
            foreach (var dir in (Environment.GetEnvironmentVariable("PATH")??"").Split(';')) {
                var root=dir.Trim().Trim('"');
                if (!Path.IsPathRooted(root) || root.EndsWith("Microsoft\\WindowsApps",StringComparison.OrdinalIgnoreCase)) continue;
                var python=Path.Combine(root,"python.exe");
                if (File.Exists(python)) return python;
            }
            throw new FileNotFoundException("需要安装 Python 3 并启用 py 启动器或将 python.exe 加入 PATH");
        }

        public Scripts(Package pkg)
        {
            package=pkg;
            if(pkg.Info.view) throw new InvalidDataException("资料包不能执行脚本。");
            pkg.Preflight();
            // Keep decrypted data away from the delivery directory (which may sync to a cloud drive).
            // External hard links are the only reason to require the delivery volume.
            string parent=pkg.Info.assets.Length>0 ? pkg.Root : Path.GetTempPath();
            if(pkg.Info.data!=null && new DriveInfo(Path.GetPathRoot(parent)).AvailableFreeSpace<pkg.Info.data.size)
                throw new IOException("临时解密空间不足，请先在 "+Path.GetPathRoot(parent)+" 释放磁盘空间。");
            work=Path.Combine(parent,"ScriptLatch-"+Guid.NewGuid().ToString("N").Substring(0,16));
            var entry=Path.Combine(work,pkg.Info.entry.Replace('/','\\'));
            var sys=Environment.GetFolderPath(Environment.SpecialFolder.System);
            command=new ProcessStartInfo { UseShellExecute=false, WorkingDirectory=pkg.Root };
            command.EnvironmentVariables["SCRIPTLATCH_ROOT"]=pkg.Root;
            command.EnvironmentVariables["SCRIPTLATCH_ENTRY"]=entry;
            switch (Path.GetExtension(entry).ToLowerInvariant()) {
                case ".ps1":
                    command.FileName=Path.Combine(sys,@"WindowsPowerShell\v1.0\powershell.exe");
                    command.Arguments="-NoLogo -NoProfile -File \""+entry+"\""; break;
                case ".py":
                    command.FileName=Python();
                    command.Arguments=(Path.GetFileName(command.FileName)=="py.exe"?"-3 ":"")+"-B \""+entry+"\""; break;
                case ".cmd": case ".bat":
                    command.FileName=Path.Combine(sys,"cmd.exe");
                    command.Arguments="/d /v:off /s /c \"\"%SCRIPTLATCH_ENTRY%\"\""; break;
                default: throw new InvalidDataException("不支持的入口类型");
            }
            if (!File.Exists(command.FileName)) throw new FileNotFoundException("未找到入口对应的解释器");
            try {
                var security=new DirectorySecurity();
                security.SetAccessRuleProtection(true,false);
                security.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User,
                    FileSystemRights.FullControl,InheritanceFlags.ContainerInherit|InheritanceFlags.ObjectInherit,
                    PropagationFlags.None,AccessControlType.Allow));
                Directory.CreateDirectory(work,security);
                folders.Add(work);
                foreach (var asset in pkg.Info.assets) {
                    var to=Target(asset.path);
                    if (!CreateHardLink(to,Path.Combine(pkg.Root,asset.path),IntPtr.Zero))
                        throw new IOException("无法关联外部资源，请将交付目录完整复制到可写的本地 NTFS 磁盘\n"+asset.path);
                    files.Add(to);
                }
            } catch { Dispose(); throw; }
        }

        private string Target(string name)
        {
            Package.CheckPath(name);
            var path=Path.Combine(work,name.Replace('/','\\'));
            var dir=Path.GetDirectoryName(path);
            Directory.CreateDirectory(dir);
            for (;dir!=work;dir=Path.GetDirectoryName(dir)) folders.Add(dir);
            return path;
        }

        public void Prepare(Payload payload,Action<string> progress)
        {
            // A lone script keeps the delivery directory as its working directory.
            if(payload.Files.Length>1) command.WorkingDirectory=work;
            var buffer=new byte[65536];
            long total=0;
            int last=-1;
            for(int i=0;i<payload.Files.Length;i++) {
                var item=payload.Files[i];
                var target=Target(item.path);
                using (var from=payload.Open(i))
                using (var to=new FileStream(target,FileMode.CreateNew,FileAccess.Write,FileShare.None)) {
                    files.Add(target);
                    int n;
                    while ((n=from.Read(buffer,0,buffer.Length))>0) {
                        if(to.Position+n>item.size) throw new InvalidDataException("文件长度不匹配");
                        to.Write(buffer,0,n);
                        total+=n;
                        if(package.Info.data!=null) {
                            int percent=(int)(total*100/payload.Total);
                            if(percent!=last) progress("正在校验与解密 · "+(last=percent)+"%");
                        }
                    }
                    if(to.Length!=item.size) throw new InvalidDataException("文件不完整");
                }
            }
            Array.Clear(buffer,0,buffer.Length);
        }

        public int Run()
        {
            using (var process=Process.Start(command)) {
                process.WaitForExit();
                return process.ExitCode;
            }
        }

        // Only unlink exact artifacts we created. Never recursively remove a resource directory.
        public void Dispose()
        {
            foreach (var path in files) {
                try { File.Delete(path); }
                catch { CleanupNote="临时文件未完全清理，请检查 "+work; }
            }
            foreach (var dir in folders.OrderByDescending(s=>s.Length)) {
                try { Directory.Delete(dir,false); }
                catch { CleanupNote="工作目录仍有文件，请检查 "+work; }
            }
        }
    }
}
