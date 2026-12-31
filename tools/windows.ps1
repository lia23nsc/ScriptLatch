# Build with the compiler included in 64-bit Windows .NET Framework 4.8.
param([switch]$Desktop,[switch]$Installer,[string]$OutputName,[string]$ProductVersion)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Split-Path $PSScriptRoot -Parent)
$fx=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler=Join-Path $fx 'csc.exe'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase

function Get-PinnedPackage([string]$Name,[string]$Version,[string]$Hash) {
    $package="$Name.$Version"
    $dir=Join-Path $PWD 'artifacts\nuget'
    [void][IO.Directory]::CreateDirectory($dir)
    $file=Join-Path $dir "$package.nupkg"
    if (!(Test-Path -LiteralPath $file)) {
        $url="https://api.nuget.org/v3-flatcontainer/$Name/$Version/$package.nupkg"
        $ProgressPreference='SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file -TimeoutSec 90
    }
    if ((Get-FileHash -LiteralPath $file).Hash -ne $Hash) { throw "$Name checksum mismatch" }
    $unpack=Join-Path $dir $package
    if (!(Test-Path -LiteralPath $unpack)) { [IO.Compression.ZipFile]::ExtractToDirectory($file,$unpack) }
    return $unpack
}

if ($Installer) {
    $wix=Get-PinnedPackage 'wix' '3.14.1' '15D50463C73DCE31FBEA5440AC33AF47E92D54D4188166D207E9E39577B8FE0F'
    & "$wix\tools\candle.exe" -nologo -arch x64 "-dProductVersion=$ProductVersion" -out 'artifacts\Desktop.wixobj' 'desktop\Setup.wxs'
    if ($LASTEXITCODE) { throw 'Installer compile failed' }
    & "$wix\tools\light.exe" -nologo -spdb -out "artifacts\$OutputName.msi" 'artifacts\Desktop.wixobj'
    if ($LASTEXITCODE) { throw 'Installer link failed' }
    return
}

function New-BrandIcon {
    [xml]$svg=Get-Content -Raw -LiteralPath 'web\mark.svg'
    $drawing=New-Object Windows.Media.DrawingVisual
    $dc=$drawing.RenderOpen()
    $dc.PushTransform([Windows.Media.ScaleTransform]::new(4,4))
    $blue=[Windows.Media.SolidColorBrush]::new([Windows.Media.ColorConverter]::ConvertFromString('#2156EE'))
    $dc.DrawRoundedRectangle($blue,$null,[Windows.Rect]::new(0,0,36,36),10,10)
    $dc.PushTransform([Windows.Media.TranslateTransform]::new(6,6))
    $pen=[Windows.Media.Pen]::new([Windows.Media.Brushes]::White,2)
    $pen.StartLineCap=$pen.EndLineCap='Round'
    foreach($item in $svg.svg.g.path) {
        $dc.DrawGeometry($null,$pen,[Windows.Media.Geometry]::Parse($item.d))
    }
    $dc.Close()
    $bitmap=[Windows.Media.Imaging.RenderTargetBitmap]::new(144,144,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($drawing)
    $encoder=[Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $buffer=[IO.MemoryStream]::new()
    $encoder.Save($buffer)
    $png=$buffer.ToArray()
    [IO.File]::WriteAllBytes((Join-Path $PWD 'artifacts\Mark.png'),$png)
    $out=[IO.BinaryWriter]::new([IO.File]::Create((Join-Path $PWD 'artifacts\App.ico')))
    try {
        $out.Write([byte[]](0,0,1,0,1,0,144,144,0,0,1,0,32,0))
        $out.Write([int]$png.Length)
        $out.Write([int]22)
        $out.Write($png)
    } finally { $out.Dispose() }
}

$jose=Get-PinnedPackage 'jose-jwt' '5.4.0' 'AECC3876C05229120AE6E36EE1C2EB012322712BCFCE2F34B18E35EDC3B313AF'
$merge=Get-PinnedPackage 'ilrepack' '2.0.49' '95283640E04B443AB903EBB015999B812DABE4B767DC50DC41A8F75380160F17'
[void][IO.Directory]::CreateDirectory((Join-Path $PWD 'dist\public'))
New-BrandIcon
$common=@('/nologo','/utf8output','/codepage:65001','/optimize+','/platform:x64','/target:winexe',
    '/win32icon:artifacts\App.ico','/resource:windows\Shell.xaml,Shell.xaml','/resource:artifacts\Mark.png,Mark.png',
    '/reference:System.Xaml.dll',"/lib:$fx\WPF",'/reference:PresentationFramework.dll,PresentationCore.dll,WindowsBase.dll','windows\Shell.cs','artifacts\Version.cs')
& $compiler /out:dist\ScriptLatch.exe @common windows\Manager.cs
if ($LASTEXITCODE) { throw 'Manager compile failed' }
$dll=Join-Path $jose 'lib\net472\jose-jwt.dll'
$metadata=Join-Path $env:WINDIR 'System32\WinMetadata'
$viewer=@("/lib:$metadata",'/reference:System.Runtime.WindowsRuntime.dll,System.Runtime.dll,System.Runtime.InteropServices.WindowsRuntime.dll,Windows.Foundation.winmd,Windows.Data.winmd,Windows.Storage.winmd,Windows.Graphics.winmd',
    '/resource:windows\Viewer.xaml,Viewer.xaml','windows\Viewer.cs','windows\DataBlocks.cs','windows\Payload.cs')
& $compiler /out:artifacts\Launcher.exe @common @viewer "/reference:$dll" /reference:System.Web.Extensions.dll,System.IO.Compression.dll,System.Security.dll /resource:LICENSE,LICENSE /resource:THIRD_PARTY.md,THIRD_PARTY windows\Package.cs windows\Scripts.cs windows\Device.cs windows\Session.cs windows\Runner.cs
if ($LASTEXITCODE) { throw 'Launcher compile failed' }
& "$merge\tools\ILRepack.exe" /target:winexe "/lib:$fx\WPF" "/lib:$metadata" /targetplatform:v4 /out:artifacts\ScriptLatch.Client.exe artifacts\Launcher.exe $dll
if ($LASTEXITCODE) { throw 'Launcher linking failed' }
Copy-Item -LiteralPath 'artifacts\ScriptLatch.Client.exe' -Destination 'dist\public\launcher.bin' -Force

if ($Desktop) {
    $sdk=Get-PinnedPackage 'microsoft.web.webview2' '1.0.4402.50' 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
    $loader=Join-Path $sdk 'runtimes\win-x64\native\WebView2Loader.dll'
    $lib=Join-Path $sdk 'lib\net462'
    Copy-Item -LiteralPath $dll,$loader,(Join-Path $lib 'Microsoft.Web.WebView2.Core.dll'),(Join-Path $lib 'Microsoft.Web.WebView2.Wpf.dll') -Destination 'dist'
    Copy-Item -LiteralPath (Join-Path $sdk 'LICENSE.txt') -Destination 'dist\WebView2-LICENSE.txt'
    $flags=@('/nologo','/utf8output','/codepage:65001','/optimize+','/platform:x64','/win32icon:artifacts\App.ico',
        "/lib:$fx\WPF","/lib:$lib","/reference:$dll",'windows\DataBlocks.cs','/reference:PresentationFramework.dll,PresentationCore.dll,WindowsBase.dll,System.Xaml.dll,System.Drawing.dll',
        '/reference:Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.Wpf.dll,System.Security.dll,System.Web.Extensions.dll',
        '/resource:artifacts\Mark.png,Mark.png','/resource:artifacts\toolkit.sha256,Cloudflare.sha256',
        '/reference:System.IO.Compression.dll,System.IO.Compression.FileSystem.dll','/resource:desktop\ServerWindow.xaml,Server.xaml',
        'desktop\ServerWindow.cs','desktop\GatewayPanel.cs','desktop\CommunitySettings.cs','desktop\CloudDeployment.cs','desktop\DeliveryFolder.cs','desktop\ProjectFiles.cs','desktop\ArchiveFiles.cs','artifacts\Version.cs',
        '/resource:desktop\Window.xaml,Desktop.xaml','desktop\Desktop.cs','desktop\LocalService.cs','desktop\AdminLogin.cs')
    & $compiler /target:winexe '/out:dist\ScriptLatch Community.exe' @flags
    if ($LASTEXITCODE) { throw 'Desktop compile failed' }
    & $compiler /target:exe /out:dist\DesktopTests.exe /main:ScriptLatch.Desktop.DesktopTests @flags tests\DesktopTests.cs tests\ProjectTests.cs
    if ($LASTEXITCODE) { throw 'Desktop test compile failed' }
}
