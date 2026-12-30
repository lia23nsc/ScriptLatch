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
    }
}
