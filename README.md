# ScriptLatch Community

把 Python、PowerShell、BAT 或 CMD 脚本打包成带授权的 Windows EXE。可选择**一次成功安装**，或**首次激活后在原机离线运行**。

**只改一行 BAT，还要重发 15 GB 吗？** 客户保留了内容和相对路径都没变的外置资源时，只需发新版 EXE，再单独发一个新授权码。原厂资源留在客户电脑上，已激活的旧授权不会自动转到新包。

**[下载 MSI 安装包](https://github.com/lia23nsc/ScriptLatch/releases/download/v0.1.0-beta.7/ScriptLatch-Community-0.1.0-beta.7-win-x64.msi)** · **[下载 ZIP 便携包](https://github.com/lia23nsc/ScriptLatch/releases/download/v0.1.0-beta.7/ScriptLatch-Community-0.1.0-beta.7-win-x64.zip)** · [SHA-256 校验清单](https://github.com/lia23nsc/ScriptLatch/releases/download/v0.1.0-beta.7/SHA256SUMS.txt) · [发布说明](https://github.com/lia23nsc/ScriptLatch/releases/tag/v0.1.0-beta.7)

Windows x64 · v0.1.0-beta.7 预发布版 · 未做 Windows 代码签名 · [AGPL-3.0-only](LICENSE)

第一次用？[看 35 秒演示并分享试用反馈](https://github.com/lia23nsc/ScriptLatch/issues/1)，或直接[用内置示例在本机试两次](#在本机验证一次安装)，无需云账户。

**beta.7 新增双线路激活。** 通过[客户网关向导](docs/deploy.md#直连优先和网关备用)验证并切换后，新生成的 EXE 优先直连 Cloudflare Worker。直连成功不请求 Netlify，遇到网络故障或临时网关错误才尝试备用线路。两个地址对收件人可见，旧 EXE 保持原线路。

**可以直接拖入项目 ZIP。** 桌面版会推荐入口脚本，打包前检查路径、文件大小和可用空间。核对清单后点「生成客户交付文件夹」，授权 EXE 和外置资源会放在新目录里，原 ZIP 保持不变。[查看操作和截图](#一键生成客户交付文件夹)

- **脚本作者**任选一个管理端包。安装 MSI，或完整解压 ZIP 后运行 `ScriptLatch Community.exe`。需要 .NET Framework 4.8 和 [Edge WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。管理端已包含 Node.js 和 Wrangler。
- **收到授权包的客户**无需下载管理端。确认来源与激活地址后，运行作者发来的 EXE 并输入授权码。电脑需要 Windows x64、.NET Framework 4.8，以及脚本所需的解释器和依赖。

项目放在 OneDrive？先把所需文件下载到本机，再拖入文件夹。新建的交付目录也可能被同步。[查看 ZIP 和同步目录的导入规则](#从-zip-或同步目录导入项目)

## 在本机验证一次安装

无需云账户。第一次打开管理端时，保持「本机测试」，测试期间不要关闭管理端。

1. 在「打包工作台」点击「载入示例」，保留「一次安装」，点击「打包并下载 EXE」。
2. 点击「生成该产品授权码」，确认后复制授权码。打开刚下载的 EXE，输入授权码并运行。
3. 回到「授权码」页刷新，确认状态为「已使用」。再次打开同一份 EXE，旧码无法再次安装。可以点击「申请重装」，在管理端「重装审批」中核实并换发新码。

想看到执行记录？用 [check-install.cmd](examples/installation/check-install.cmd) 作为入口打包。每次成功执行，EXE 旁的 `ScriptLatch-test-result.txt` 会多一行。用已消费的旧码重试，行数应保持不变。

下方演示把批处理和配置共 105 字节加密进 EXE，15 GiB 稀疏占位文件和说明文件明文外置。这个示例生成的 EXE 为 184,030 字节。其他项目的体积取决于脚本和所选文件。[查看完整工作台截图](docs/preview.png)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/preview.png">
  <img src="docs/demo.gif" alt="保留外置资源，只更新 EXE 和授权码。一次安装成功后再次运行会提示申请重装。">
</picture>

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
- **可选的 Netlify 客户网关**　在「服务器设置 → 客户网关」中授权自己的 Netlify 账户并部署专用网关。请先阅读[部署、费用及家庭宽带和校园网验收](docs/deploy.md)，用目标网络实测。旧 EXE 仍使用原地址。

### 从 ZIP 或同步目录导入项目

使用 beta.6 或更新版本。下列步骤里的 ZIP 指作者的项目压缩包。下载的 ScriptLatch 便携包仍需先完整解压。

1. 拖入普通 ZIP，或点「选择文件或 ZIP」。如果选的是文件夹，其中没有可用的入口脚本且只有一个可导入的 ZIP，工作台只读取这个 ZIP。旁边的说明文件、其他程序不会自动加入。遇到多个候选 ZIP，请单独选一个。
2. 核对「入口脚本」。工作台会优先推荐靠近项目根目录的安装或启动脚本，比如「安装.bat」和「setup.cmd」。有同等优先级的候选项时请手动选择。入口、路径、文件大小和交付清单会在创建产品前检查，压缩包中的外置资源在实际导出时校验。
3. 使用 OneDrive 时，请先为需要的文件选择「始终保留在此设备上」，等下载完成。桌面版会检查占位文件和可用空间。同步目录中的新交付文件夹也可能被同步。若要避免同步，请在普通本地目录中打包。

支持未加密、未分卷的标准 ZIP（存储或 Deflate），最多 10,000 个条目，含目录。请勿使用符号链接或目录联接。若所有条目都在同一个顶层文件夹内，导入时会去掉这一层。大文件按需流式复制，无需先把整个压缩包解到硬盘。

### 一键生成客户交付文件夹

1. 将**一个项目文件夹或 ZIP** 拖入桌面版。确认推荐的入口脚本，必要时从下拉列表改选。可按文件名或交付方式筛选清单。
2. 核对外置文件和排除项，再点「生成客户交付文件夹」。例如，拖入 `工位配置.zip` 后，旁边会新建 `工位配置_交付`。同名时依次尝试 `工位配置_交付_2`、`工位配置_交付_3`，不会覆盖原文件或旧目录。
3. 再次导入同名项目时，核对授权模式并确认是否沿用已有产品。完成后点「打开文件夹」，检查 EXE、外置资源和激活地址。将整个新目录发给客户，授权码单独发送。

![beta.6 导入示例 ZIP，左侧列出加密、外置和排除项，右侧推荐安装脚本并提供生成客户交付文件夹按钮](docs/delivery.png)

| 交付方式 | 客户收到的内容 |
| --- | --- |
| 加密 | 脚本和配置封装进 EXE |
| 外置 | 文件按原相对路径复制为明文副本，改动副本不会改动原文件 |
| 排除 | 文件留在原目录，不进入 EXE、外置清单、交付目录或 ZIP |

**请为副本预留足够空间。** 例如外置资源有 15 GiB，同一磁盘还需容纳约 15 GiB 的副本和 EXE。复制中可取消并重试，已创建的产品或打包记录可能保留。使用普通本地目录，避开链接和重定向目录。

常见环境文件、密钥、日志、本地数据库和导出的授权码文本默认排除。恢复默认排除项或明文外置脚本时，需要在检查窗口确认。规则只检查路径，请自行核对实际内容。[查看默认规则](docs/activation.md)

**也可单独下载 EXE 或另存 ZIP。** 桌面版选取零散文件、载入示例或使用浏览器时，沿用原有下载流程。检查清单后下载 EXE，有外置文件时可再点「保存交付 ZIP」。超过 128 MiB 的 ZIP 需要支持本地文件写入的环境。客户应完整解压到本机可写的 NTFS 目录，保持原目录结构。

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
| `npm run test:desktop` | WebView2 登录隔离、模拟 Cloudflare 与 Netlify 向导、本机打包、激活、旧码拒绝和外置资源交付。仅测账户流程可加 `-- --account` |
| `npm run test:desktop -- --large-folder` | 加测 15 GiB 独立复制、中途取消、原地重试及跨 4 GiB 边界读回，需要 NTFS 和至少 20 GiB 可用空间 |
| `npm run test:ui` | 浏览器、移动视口和 WPF 界面流程。需要本机 NTFS 和 Chrome，使用 Edge 时先设置 `$env:SL_BROWSER='msedge'` |
| `npm run test:zip64` | 可选，在 NTFS 上用 15 GiB 稀疏测试文件验证 ZIP64 |
| `npm run cloud -- check` | 本地验证 Wrangler 构建、建表和接口，不创建公网资源 |
| `npm run package:desktop` | 桌面构建后生成 MSI、便携 ZIP 及其 SHA-256，产物在 `artifacts`，两种包均附源码 |

只需要[浏览器版](docs/quickstart.txt)时，执行 `npm run build`，再运行 `.\dist\ScriptLatch.exe`。使用 `npm run package` 生成浏览器版便携包。

版本来自 `package.json`。MSI 的第三段使用补丁号乘以 100 加发布序号，beta.1 到 beta.98 依次使用 1 到 98，正式版使用 99。比如 `0.1.0-beta.7` 对应 MSI `0.1.7`，Windows 文件版本 `0.1.0.7`。应用界面和安装包文件名保留完整版本号。

</details>

## 反馈与许可

请在 [Issues](https://github.com/lia23nsc/ScriptLatch/issues) 提供版本号、Windows 版本、授权模式、脱敏的复现步骤、预期和实际结果。不要公开真实授权码、令牌、密钥、客户资料或原厂安装资源。

授权流程参考了 [Workers License Server](https://github.com/bmpenuelas/workers-license-server) 和 [Cloudflare Workers D1 License Server](https://github.com/zijinan/cloudflare-workers-d1-license-server)。依赖、版本和许可见 [第三方声明](THIRD_PARTY.md)。

ScriptLatch 采用 [AGPL-3.0-only](LICENSE)。分发启动器、修改程序或通过网络提供修改版服务前，请阅读许可证中关于保留声明和提供对应源码的要求，特别是第 6 条与第 13 条。
