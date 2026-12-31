using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace ScriptLatch.Desktop
{
    internal static partial class DesktopTests
    {
        private static void Add(ZipArchive archive,string path,string data)
        {
            using(var writer=new StreamWriter(archive.CreateEntry(path).Open(),new UTF8Encoding(false)))
                writer.Write(data);
        }

        private static async Task VerifyZip()
        {
            await ResetPack();
            Require(ProjectFiles.CloudTag(0x9000a01a) && ProjectFiles.CloudTag(0x9000001a) &&
                    !ProjectFiles.CloudTag(0xa0000003) && !ProjectFiles.CloudTag(0xa000000c) &&
                    !ProjectFiles.CloudTag(0x9000201b),"Only Windows cloud reparse tags");
            foreach(uint flag in new uint[]{0x1000,0x40000,0x400000}) {
                bool rejected=false;
                try {ProjectFiles.RequireLocal(flag);} catch(InvalidDataException){rejected=true;}
                Require(rejected,"Offline placeholder blocked");
            }
            string source=Path.Combine(folder,"归档项目"), target=source+"_交付";
            Directory.CreateDirectory(source);
            var zip=Path.Combine(source,"示例.zip");
            using(var stream=File.Create(zip))
            using(var writer=new ZipArchive(stream,ZipArchiveMode.Create,false,Encoding.UTF8)) {
                Add(writer,"工作台/安装.bat","@echo off\r\nif not exist \"%~dp0data\\media.txt\" exit /b 4\r\necho OK>>\"%SCRIPTLATCH_ROOT%\\zip-receipt.txt\"\r\nexit /b 0\r\n");
                Add(writer,"工作台/setup.bat","@exit /b 2\r\n");
                Add(writer,"工作台/helpers/task.ps1","exit 1");
                Add(writer,"工作台/data/media.txt","external");
                Add(writer,"工作台/说明.txt","示例文件");
                Add(writer,"工作台/本地/secrets.json","excluded-test-canary");
                Add(writer,"工作台/内部/note.txt","excluded-test-canary");
                Add(writer,"工作台/.git/info.log","excluded-test-canary");
                writer.CreateEntry("工作台/本地/");
                writer.CreateEntry("工作台/.git/empty/");
                writer.CreateEntry("工作台/空目录/");
            }
            File.WriteAllText(Path.Combine(source,"private-note.txt"),"not for delivery");
            await SelectFolder(source,true);
            Require(await Local("document.getElementById('summary').textContent.includes('排除 2 项')")=="true","Automatic ZIP exclusions");
            await SetAction("内部/note.txt","exclude");
            Require(await Local("document.getElementById('entry').value==='安装.bat' && document.getElementById('source-note').textContent.includes('1 个文件未加入')")=="true","Automatic ZIP with excluded siblings");
            await Local("document.getElementById('entry').value='setup.bat';document.getElementById('entry').dispatchEvent(new Event('change'));document.getElementById('name').dispatchEvent(new Event('input'))");
            Require(await Local("document.getElementById('entry').value==='setup.bat'")=="true","Manual entry selection persists");
            await Local("document.getElementById('entry').value='安装.bat';document.getElementById('entry').dispatchEvent(new Event('change'))");
            await Task.Delay(350);
            await Snapshot("zip-ready");
            await BuildFolder();
            Require(!Directory.Exists(Path.Combine(target,"本地")) && !Directory.Exists(Path.Combine(target,"内部")) &&
                !Directory.Exists(Path.Combine(target,".git")) && !Directory.Exists(Path.Combine(target,"helpers")),"No excluded or encrypted-only directory names");
            Require(Directory.Exists(Path.Combine(target,"空目录")) && File.ReadAllText(Path.Combine(target,"data","media.txt"))=="external" &&
                File.ReadAllText(Path.Combine(target,"说明.txt"))=="示例文件" &&
                Directory.EnumerateFiles(target,"*",SearchOption.AllDirectories).Count()==3,"Only selected ZIP files");
            output=Path.Combine(target,"工作台.exe");
            await Local("document.getElementById('for-product').click();document.getElementById('submit-issue').click()");
            await Wait(async()=>await Local("!!document.getElementById('tokens')")=="true","ZIP demo code");
            string code=(await Local("document.getElementById('tokens').textContent")).Trim('"');
            Require(await Run(code)==0 && await Run(code)==1 && File.ReadAllLines(Path.Combine(target,"zip-receipt.txt")).Length==1,
                "Activate once and deny reuse of the synthetic ZIP");
            await ResetPack();
            await SelectFolder(zip,false);
            await SetAction("内部/note.txt","exclude");
            await Local("if(document.getElementById('product').hidden)document.getElementById('existing').click();document.getElementById('product').selectedIndex=0;document.getElementById('product').dispatchEvent(new Event('change'))");
            await BuildFolder();
            Require(File.Exists(Path.Combine(source,"示例_交付","工作台.exe")),"Direct ZIP picker creates sibling");
            await ResetPack();
            string corrupt=Path.Combine(folder,"invalid.zip");
            File.WriteAllText(corrupt,"not a zip");
            await SelectFolder(corrupt,true,true);
            Require(await Local("document.getElementById('check-info').textContent.includes('ZIP')")=="true","Corrupt ZIP diagnosis");
            await Snapshot("zip-error");
            Console.WriteLine("PASS: ZIP folder/drop and ZIP picker, protected script activation, no sibling leakage, manual entry, empty directories, malformed archive and cloud file guards.");
        }

        private static async Task VerifyProtected()
        {
            await ResetPack();
            string large=Path.Combine(folder,"protected-large");
            bool huge=Directory.Exists(large);
            string source=huge?large:Path.Combine(folder,"加密资源");
            string name=Path.GetFileName(source);
            string target=source+"_交付";
            long size=huge?15L*1024*1024*1024+37:18L*1024*1024+13;
            if(!huge) {
                Directory.CreateDirectory(Path.Combine(source,"内部","空文件夹"));
                File.WriteAllText(Path.Combine(source,"main.cmd"),"@echo off\r\nfor %%f in (\"%~dp0data.bin\") do if not \"%%~zf\"==\""+size+"\" exit /b 8\r\necho OK>\"%SCRIPTLATCH_ROOT%\\done.txt\"\r\nexit /b 0\r\n");
                using(var stream=File.Create(Path.Combine(source,"data.bin"))) stream.SetLength(size);
                File.WriteAllText(Path.Combine(source,".env"),"excluded");
            }
            await SelectFolder(source,true);
            await Local("document.getElementById('scope-all').click()");
            Require(await Local("document.getElementById('summary').textContent.includes('加密 2 项 · 外置 0 项') && document.getElementById('filename').textContent.includes('.sldata')")=="true","All files protected");
            await Snapshot("protect-all");
            if(huge) {
                await Local(@"(()=>{
                    function interrupt({data}) {
                        if(data.type!=='progress' || data.percent<1) return;
                        chrome.webview.removeEventListener('message',interrupt);
                        document.getElementById('cancel-copy').click();
                    }
                    chrome.webview.addEventListener('message',interrupt);
                    document.getElementById('build-folder').click();
                })()");
                await Wait(async()=>await Local("!!document.getElementById('return-pack')")=="true","Interrupted encryption",45000);
                Require(!Directory.Exists(target) && !Directory.EnumerateDirectories(folder,".sl-*.partial").Any(),"No partial ciphertext after cancel");
                await Local("document.getElementById('return-pack').click()");
                await Wait(async()=>await Local("!document.getElementById('modal').open")=="true","Back after cancellation");
            }
            await BuildFolder(huge?540000:35000);
            output=Path.Combine(target,name+".exe");
            Require(File.Exists(output) && Directory.GetFileSystemEntries(target).Length==2 &&
                new FileInfo(Path.Combine(target,name+".sldata")).Length>size &&
                new FileInfo(Path.Combine(source,"data.bin")).Length==size,"No plaintext or empty directory names");
            await Local("document.getElementById('for-product').click();document.getElementById('submit-issue').click()");
            await Wait(async()=>await Local("!!document.getElementById('tokens')")=="true","Protected code");
            string code=(await Local("document.getElementById('tokens').textContent")).Trim('"');
            Require(await Run(code,huge?540000:25000)==0 && await Run(code)==1,"Decrypt sidecar once, reject reuse");
            Require(File.ReadAllText(Path.Combine(target,"done.txt")).Trim()=="OK" &&
                Directory.GetFileSystemEntries(target).Length==3,"Decrypted resource cleanup");
            Console.WriteLine("PASS: native protected folder, "+size+" bytes, once-only activation, original retained and plaintext cleaned.");

            await ResetPack();
            string zipPath=Path.Combine(folder,"整包加密.zip");
            using(var stream=File.Create(zipPath))
            using(var writer=new ZipArchive(stream,ZipArchiveMode.Create,false,Encoding.UTF8)) {
                Add(writer,"run.cmd","@if not exist demo.bin exit /b 4\r\n@exit /b 0\r\n");
                using(var data=writer.CreateEntry("demo.bin").Open()) {
                    var bytes=new byte[1024*1024];
                    for(int i=0;i<17;i++) data.Write(bytes,0,bytes.Length);
                }
            }
            await SelectFolder(zipPath,false);
            await Local("document.getElementById('scope-all').click()");
            await BuildFolder();
            output=Path.Combine(folder,"整包加密_交付","整包加密.exe");
            await Local("document.getElementById('for-product').click();document.getElementById('submit-issue').click()");
            await Wait(async()=>await Local("!!document.getElementById('tokens')")=="true","Protected ZIP code");
            code=(await Local("document.getElementById('tokens').textContent")).Trim('"');
            Require(await Run(code)==0 && File.Exists(zipPath) && File.Exists(Path.ChangeExtension(output,".sldata")),"Native ZIP encryption and activation");
            Console.WriteLine("PASS: protected ZIP import to encrypted sidecar, CRC verification and activation.");
        }
    }
}
