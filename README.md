# ScriptLatch Community

把自己写的 Python、PowerShell、BAT 或 CMD 脚本打成一个带授权的 Windows EXE。大体积的安装资源保持原目录结构，脚本更新时可以只换 EXE。

**Windows x64 · 公开版源码**　首次打开即可本机测试。要给客户发包，在桌面端连接自己的 ScriptLatch 服务，或用自己的 Cloudflare 账户一键部署。项目不提供共用授权服务器。

[桌面端入门](docs/desktop.txt) · [从源码构建](#从源码构建) · [授权规则与运行限制](docs/activation.md) · [异地交付与部署](docs/deploy.md) · [第三方许可](THIRD_PARTY.md)

![ScriptLatch 管理台的打包工作台](docs/preview.png)

## Windows 桌面管理台

桌面端需要 Windows x64、.NET Framework 4.8 和 [Edge WebView2 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。[从源码构建](#从源码构建)后，可直接双击 `dist\ScriptLatch Community.exe`。使用桌面包时，安装 MSI 或完整解压 ZIP 后运行同名程序。已打包版本带有 Node.js 和 [Wrangler](https://github.com/cloudflare/workers-sdk)，无需另外安装。

| 你想做什么 | 在桌面窗口中操作 |
| --- | --- |
| 试用 | 保持「本机测试」，载入示例、打包、发码并在本机运行 |
| 连接现有授权服务 | 打开「服务器设置 → 连接已有服务」，填入可信的 ScriptLatch HTTPS 管理台根地址，如 `https://licenses.example.com`。可留空令牌，稍后手动登录 |
| 新建授权服务 | 打开「服务器设置 → 免费部署」，在浏览器授权自己的 Cloudflare 账户，核对账户后点「一键部署」。成功后会填入该 Worker 的地址并尝试登录 |
| 切换环境 | 用右上角「本机测试」和「我的服务器」切换。两个环境分别管理产品、授权和密钥，旧包继续指向原服务 |

默认不记住管理员令牌。勾选记住登录并验证成功后，桌面端用 Windows DPAPI 按当前用户和管理台地址加密保存。共用账户时请勿开启。可在「服务器设置」中忘记登录或移除地址。**部署向导另存一份含明文密钥的配置**，请私下备份。忘记登录或卸载都不会删除部署配置。

Cloudflare Free 有请求量、CPU、D1 读写和存储限制。部署会公开服务地址，管理操作仍需管理员令牌。先阅读[授权步骤、免费额度和备份说明](docs/deploy.md)，再用目标网络验证激活。

## 先在自己的电脑跑一次

1. 打开 `ScriptLatch Community.exe`，确认顶部为「仅限本机」。如果使用[浏览器版](docs/quickstart.txt)，请运行 `ScriptLatch.exe`。
2. 点击「载入示例」，保留「一次安装」，点击「打包并下载 EXE」。首次演示会生成一个只输出提示并返回 0 的 CMD。
3. 点击「生成该产品授权码」，确认后复制授权码。保持本机服务窗口开启，双击下载的示例 EXE，输入授权码并运行。
4. 在「授权码」页刷新，查看「已使用」。再次运行同一个 EXE，旧码不能重装。可以在启动器申请重装，再到「重装审批」核实并换码。

本机版只监听 `127.0.0.1:47832`。还可以打包 [check-install.cmd](examples/installation/check-install.cmd)，首次成功会在 EXE 旁的 `ScriptLatch-test-result.txt` 追加一行。重复使用原码不会再追加。

**给异地客户发包前，先在自己的 HTTPS 管理台重新打包、发码。** 默认由同一服务处理客户激活。另行配置 `ACTIVATION_ORIGIN` 的服务器会把自选客户网关写入新包。请核对打包结果中的激活地址。

## 怎么发给客户

例如有两个自写脚本和一个 15 GB 的原厂安装包。选择文件夹，勾选脚本，指定 `setup.cmd` 为入口。保留厂商文件为明文，核实自己有权分发这些文件。

```text
项目目录                       客户完整解压后
├── setup.cmd                 ├── 一键安装.exe
├── install.ps1               └── media/
└── media/                        └── vendor-setup.exe
    └── vendor-setup.exe
```

- 没有外置资源时，直接传生成的 EXE。有外置资源时，先在结果窗口核对「明文交付清单」，再点「保存交付 ZIP」。也可以按清单手工组装目录。未勾选的文件全部明文交付。
- 通过正常的文件传输渠道发送。**授权码单独发**，谁先有效领取就绑定谁。客户要完整解压到可写的本机 NTFS 路径，核实来源和服务地址后运行。请勿发送原始脚本、管理员令牌、服务目录或开发者便携包。
- 大于 128 MiB 的交付 ZIP 需使用支持本地文件写入的桌面版 Edge 或 Chrome。归档流式写入，外置资源不再压缩，请预留足够磁盘空间。只下载 EXE 时，打包端仅记录外置资源的相对路径和字节数。
- 自己的脚本与原厂资源在浏览器本地处理。服务端处理产品、打包编号、授权码、设备公钥证明、申请与安装结果。管理台所依赖的服务器和浏览器必须可信。

| 用途 | 第一次 | 以后 |
| --- | --- | --- |
| 一次安装 | 联网绑定，启动入口，联网回传退出码 | 非零允许原机重试。0 消耗原码。最后断网只补报结果。重装要审批换码 |
| 永久离线 | 联网激活这一份 EXE | 当前设备及 Windows 用户可反复离线运行。无法远程撤回已生效的离线许可 |

每次打包有独立编号。产品专属码限定产品，通用码限定授权模式，首次领取后两者都绑定产品、设备和包。更新包不会自动继承旧包的离线许可。

## 使用前了解限制

- 保护文件总计最多 16 MiB、512 个，整个项目最多 10,000 个文件。入口为 `.py`、`.ps1`、`.bat` 或 `.cmd`。目标系统须有对应的解释器和依赖。程序不会安装 Python、修改系统执行策略或自动提权。
- 默认每次运行会在私有工作目录中临时解出脚本，结束时尝试删除。多文件项目通过相对路径互调，持久输出写到环境变量 `SCRIPTLATCH_ROOT` 指向的目录。详见[脚本兼容说明](docs/activation.md#脚本兼容说明)。
- 加密包可以复制。授权控制官方启动器的正常执行流程，**不能保证本机执行时源码绝对无法复制**。能控制客户机的人可能获取明文。不要把长期凭据放入脚本。外置资源可以直接使用，安装完成的第三方软件不受此工具控制。

## 从源码构建

使用 Windows x64、.NET Framework 4.8、Windows PowerShell 5.1 和官方签名的 Node.js x64 24.14 或更新的 24.x 版本。首次构建要访问 npm、NuGet 和 GitHub。桌面包构建无需提供服务器地址、Cloudflare 账户或管理员令牌。在仓库根目录运行 PowerShell。

```powershell
npm ci --ignore-scripts
npm run build:desktop
& ".\dist\ScriptLatch Community.exe"
```

只需要浏览器版时，使用 `npm run build` 和 `.\dist\ScriptLatch.exe`。它会优先使用 `runtime\node.exe`，也可使用 `Program Files\nodejs\node.exe`。

在桌面版构建完成后，执行下列命令可运行验证并生成 MSI、便携 ZIP 和各自的 SHA-256 文件。产物位于 `artifacts`。

```powershell
npm test
npm run test:desktop
npm run package:desktop
```

| 命令 | 用途 |
| --- | --- |
| `npm test` | SQLite 授权、并发、交付 ZIP、实际 Windows EXE、失败重试、断网补报、离线许可。需要 Python 3 和允许执行本地脚本的 PowerShell |
| `npm run test:ui` | 使用已安装的 Chrome 做端到端流程、手机视口和 WPF 离屏布局验证。需要本地 NTFS。Edge 可先设置 `$env:SL_BROWSER='msedge'` |
| `npm run test:zip64` | 可选。在 NTFS 上创建 15 GiB 稀疏测试文件，写 ZIP64 并通过 .NET 核对大文件后的条目 |
| `npm run cloud -- check` | 本机运行 Wrangler 预构建、建表和接口测试，不创建公网资源 |
| `npm run package` | 将已构建文件、签名的 Node.js 运行时、对应源码和许可打成开发者便携包，输出到 `artifacts` |
| `npm run test:desktop -- --account` | 用独立目录、真实 WebView2 和离线模拟的云账号，检查服务器设置、登录隔离、显式选择账号、部署和地址回填 |
| `npm run test:desktop` | 同时测试本机打包、EXE 下载、激活、重复用码拒绝、外置资源清单和 ZIP，不访问公网管理台 |
| `npm run package:desktop` | 桌面版构建后运行，使用 WiX 生成当前用户 MSI，并生成便携 ZIP 和 SHA-256 文件。两种包均含源码压缩包 |

## 复用与许可

授权逻辑参考并改编了 [Workers License Server](https://github.com/bmpenuelas/workers-license-server) 和 [Cloudflare Workers D1 License Server](https://github.com/zijinan/cloudflare-workers-d1-license-server)。协议使用 [jose](https://github.com/panva/jose) 与 [jose-jwt](https://github.com/dvsekhvalnov/jose-jwt)，浏览器归档使用 [zip.js](https://github.com/gildas-lormeau/zip.js)。出处、版本和许可保留在 [THIRD_PARTY.md](THIRD_PARTY.md)。

ScriptLatch 采用 [AGPL-3.0-only](LICENSE)。修改本程序并提供远程网络交互时，请在显著位置向与该版本交互的用户提供免费获取对应源码的途径。分发启动器时也请保留许可并按许可证提供对应源码，详见第 6、13 条。当前版本未做 Windows 代码签名。

反馈请到 [Issues](https://github.com/lia23nsc/ScriptLatch/issues)，仅提供脱敏的目录结构、运行环境和退出码。不要上传客户文件、授权码、密钥或原厂安装资源。
