using System;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace ScriptLatch.Desktop
{
    internal static class ProjectFiles
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct TagInfo { public uint Attributes, ReparseTag; }

        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        private static extern SafeFileHandle CreateFile(string name,uint access,FileShare share,
            IntPtr security,FileMode disposition,uint flags,IntPtr template);
        [DllImport("kernel32.dll", SetLastError=true)]
        private static extern bool GetFileInformationByHandleEx(SafeFileHandle handle,int kind,out TagInfo info,uint length);

        // Match only IO_REPARSE_TAG_CLOUD .. CLOUD_F (winnt.h). Mount points,
        // junctions, symbolic links and unknown reparse tags never pass this gate.
        internal static bool CloudTag(uint value) {return (value & 0xffff0fffu)==0x9000001au;}

        internal static void RequireLocal(uint flags)
        {
            const uint offline=0x1000, recallOnOpen=0x40000, recallOnDataAccess=0x400000;
            if((flags & (offline|recallOnOpen|recallOnDataAccess))!=0)
                throw new InvalidDataException("存在仅联机或未下载完整的文件。请在 OneDrive 中选择「始终保留在此设备上」，等下载完成后重新导入。");
        }

        internal static bool Check(string path,bool directory)
        {
            var attrs=File.GetAttributes(path);
            if(((attrs & FileAttributes.Directory)!=0)!=directory)
                throw new InvalidDataException("项目中的文件类型已变化，请重新导入。");
            if(!directory) RequireLocal((uint)attrs);
            if((attrs & FileAttributes.ReparsePoint)==0) return false;
            const uint openReparsePoint=0x00200000, backupSemantics=0x02000000;
            const int fileAttributeTagInfo=9;
            using(var handle=CreateFile(path,0,FileShare.ReadWrite|FileShare.Delete,IntPtr.Zero,
                    FileMode.Open,openReparsePoint|backupSemantics,IntPtr.Zero)) {
                TagInfo info;
                if(handle.IsInvalid || !GetFileInformationByHandleEx(handle,fileAttributeTagInfo,out info,8) ||
                   !CloudTag(info.ReparseTag))
                    throw new InvalidDataException("项目路径中有链接、目录联接或无法确认的重定向。请选择实际的本地文件夹。");
                if(!directory) RequireLocal(info.Attributes);
                return true;
            }
        }

        internal static bool CheckParents(string folder)
        {
            bool cloud=false;
            for(var dir=new DirectoryInfo(folder);dir!=null;dir=dir.Parent) cloud|=Check(dir.FullName,true);
            return cloud;
        }
    }
}
