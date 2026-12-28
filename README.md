# ScriptLatch Community

把 Python、PowerShell、BAT 或 CMD 脚本打包成带授权的 Windows EXE。可选择**一次成功安装**，或**首次激活后在原机离线运行**。

例如，你写了一套一键配置脚本，配套的原厂安装包有 15 GB。只需把脚本和必要配置封装进 EXE，安装包留在外面。只改脚本时，大文件无需重传。新 EXE 有独立编号，已激活的旧授权不会自动转移。

**[下载 MSI 安装包](https://github.com/lia23nsc/ScriptLatch/releases/download/v0.1.0-beta.2/ScriptLatch-Community-0.1.0-beta.2-win-x64.msi)** · **[下载 ZIP 便携包](https://github.com/lia23nsc/ScriptLatch/releases/download/v0.1.0-beta.2/ScriptLatch-Community-0.1.0-beta.2-win-x64.zip)** · [SHA-256 校验清单](https://github.com/lia23nsc/ScriptLatch/releases/download/v0.1.0-beta.2/SHA256SUMS.txt) · [发布说明](https://github.com/lia23nsc/ScriptLatch/releases/tag/v0.1.0-beta.2)

Windows x64 · v0.1.0-beta.2 预发布版 · 未做 Windows 代码签名 · [AGPL-3.0-only](LICENSE)

- **脚本作者**任选一个管理端包。安装 MSI，或完整解压 ZIP 后运行 `ScriptLatch Community.exe`。需要 .NET Framework 4.8 和 [Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。管理端已包含 Node.js 和 Wrangler。
- **收到授权包的客户**无需下载管理端。确认来源与激活地址后，运行作者发来的 EXE 并输入授权码。电脑需要 Windows x64、.NET Framework 4.8，以及脚本所需的解释器和依赖。

## 在本机验证一次安装

无需云账户。第一次打开管理端时，保持「本机测试」，测试期间不要关闭管理端。

1. 在「打包工作台」点击「载入示例」，保留「一次安装」，点击「打包并下载 EXE」。
2. 点击「生成该产品授权码」，确认后复制授权码。打开刚下载的 EXE，输入授权码并运行。
3. 回到「授权码」页刷新，确认状态为「已使用」。再次打开同一份 EXE，旧码无法再次安装。可以点击「申请重装」，在管理端「重装审批」中核实并换发新码。

想看到执行记录？用 [check-install.cmd](examples/installation/check-install.cmd) 作为入口打包。每次成功执行，EXE 旁的 `ScriptLatch-test-result.txt` 会多一行。用已消费的旧码重试，行数应保持不变。

下图是一个更完整的打包示例。勾选的批处理和配置会封装进 EXE，15 GB 的测试文件和另一份资源留在外部。

![打包工作台中已勾选开始安装.bat 和 config.json，两个原厂资源保持外置](docs/preview.png)

## 选择授权方式

| 选择 | 适合的场景 | 授权生效后 |
| --- | --- | --- |
| 一次安装 | 一键装机、环境初始化 | 联网领取，入口返回 `0` 并确认后消耗授权。重装要审批换码，已装好的第三方软件独立运行 |
| 永久离线 | 需要反复使用的本地工具 | 首次联网激活后，同一台电脑、同一 Windows 用户可离线运行这一份 EXE。新包需重新授权，已有离线许可无法远程撤回 |

一次安装的入口需要等所有安装步骤结束再返回。返回非零并回传后，可由原 Windows 用户在原机用同一份 EXE 重试。已保存退出码但断网时，重新打开原 EXE，点击「仅补交结果」，脚本不会重复运行。若显示结果未知，请先核实安装状态。[查看完整规则](docs/activation.md)

## 交付给其他电脑

**本机测试生成的 EXE 只适合本机验证。** 发给客户前，先连接自己的授权服务，再在「我的服务器」下重新打包、发码。项目不提供共用服务器。

- **已有服务**　打开「服务器设置 → 连接已有服务」，填入可信的 ScriptLatch HTTPS 管理台根地址，然后登录。
- **第一次部署**　打开「服务器设置 → 免费部署」，在浏览器授权自己的 Cloudflare 账户。核对账户和套餐后点「一键部署」。向导会部署 Workers 和 D1，成功后回填服务地址。免费计划有额度限制，请先用测试码在客户所在网络完成一次激活和结果回传。

在打包工作台选择文件夹，勾选要保护的文件并指定入口，再点击「打包并下载 EXE」。

| 项目内容 | 客户收到的文件 |
| --- | --- |
| 只有勾选的脚本和配置 | 生成的 EXE |
| 还要用到外置资源 | 核对「明文交付清单」，选择「保存交付 ZIP」。让客户完整解压到本机可写的 NTFS 目录，保持原目录结构 |

**未勾选的文件会以明文进入交付 ZIP。** 请先准备一个干净的交付目录，移走源码备份、密钥、日志和客户资料。超过 128 MiB 的交付 ZIP 需要支持本地文件写入的环境。如果保存失败，可在桌面版 Edge 或 Chrome 中操作，也可按清单手动整理。

检查打包结果中的「客户激活地址」。授权码请单独发送，首次有效领取会绑定产品、包和设备。请勿把管理端、原始脚本、管理员令牌或部署目录发给客户。

## 保护范围和数据

- 最多保护 512 个文件，合计 16 MiB，整个项目最多 10,000 个文件。入口支持 `.py`、`.ps1`、`.bat`、`.cmd`。程序不自动安装 Python 或提升权限。需要保留的日志可写入 `SCRIPTLATCH_ROOT` 指向的目录。
- 脚本在打包端本地加密。服务管理产品、打包编号、授权记录、设备公钥摘要、重装申请和执行结果。EXE 中的产品名、入口文件名、外置路径和文件大小可见。
- EXE 可以复制，授权控制启动器执行脚本的流程。运行时会临时解出明文，无法保证源码绝对防复制。请勿在脚本中保存长期凭据。外置安装包可独立使用。
- 「记住登录」默认关闭。开启后，登录信息按 Windows 用户和管理台地址加密保存。**部署向导还会单独保存含明文密钥的配置**，忘记登录或卸载不会清除它。请加密备份部署目录和云端数据库。

[桌面端入门](docs/desktop.txt) · [脚本兼容与授权规则](docs/activation.md) · [部署、额度和备份](docs/deploy.md)

## 从源码构建

使用 Windows x64、.NET Framework 4.8、Windows PowerShell 5.1 和官方签名的 Node.js x64 24.x（至少 24.14）。首次构建需要访问 npm、NuGet 和 GitHub，无需部署服务器或提供管理员令牌。在仓库根目录执行以下 PowerShell 命令。

```powershell
npm ci --ignore-scripts
npm run build:desktop
& ".\dist\ScriptLatch Community.exe"
```

<details>
<summary>测试、浏览器版和发行打包命令</summary>

| 命令 | 用途 |
| --- | --- |
| `npm test` | 授权并发、交付 ZIP、Windows EXE、失败重试、断网补报、离线许可。需要 Python 3 和允许执行本地脚本的 PowerShell |
| `npm run test:desktop` | WebView2 登录隔离、模拟云部署、本机打包、激活、旧码拒绝和外置资源交付。仅测账户流程可加 `-- --account` |
| `npm run test:ui` | 浏览器、移动视口和 WPF 界面流程。需要本机 NTFS 和 Chrome，使用 Edge 时先设置 `$env:SL_BROWSER='msedge'` |
| `npm run test:zip64` | 可选，在 NTFS 上用 15 GiB 稀疏测试文件验证 ZIP64 |
| `npm run cloud -- check` | 本地验证 Wrangler 构建、建表和接口，不创建公网资源 |
| `npm run package:desktop` | 桌面构建后生成 MSI、便携 ZIP 及其 SHA-256，产物在 `artifacts`，两种包均附源码 |

只需要[浏览器版](docs/quickstart.txt)时，执行 `npm run build`，再运行 `.\dist\ScriptLatch.exe`。使用 `npm run package` 生成浏览器版便携包。

</details>

## 反馈与许可

请在 [Issues](https://github.com/lia23nsc/ScriptLatch/issues) 提供版本号、Windows 版本、授权模式、脱敏的复现步骤、预期和实际结果。不要公开真实授权码、令牌、密钥、客户资料或原厂安装资源。

授权流程参考了 [Workers License Server](https://github.com/bmpenuelas/workers-license-server) 和 [Cloudflare Workers D1 License Server](https://github.com/zijinan/cloudflare-workers-d1-license-server)。依赖、版本和许可见 [第三方声明](THIRD_PARTY.md)。

ScriptLatch 采用 [AGPL-3.0-only](LICENSE)。分发启动器、修改程序或通过网络提供修改版服务前，请阅读许可证中关于保留声明和提供对应源码的要求，特别是第 6 条与第 13 条。
