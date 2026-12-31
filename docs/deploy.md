# 部署、异地交付与备份

[项目首页](../README.md) · [授权规则](activation.md)

## 先决定用哪个管理台

| 需求 | 打包与发码的位置 |
| --- | --- |
| 在本机演示、测试自己的脚本 | Community 的「本机测试」或浏览器版本机管理台 |
| 客户在其他电脑在线激活、管理员手机审批 | 你自己的 HTTPS 管理台 |

每个包在生成时写入服务地址、签名公钥、产品和打包编号。本机地址 `127.0.0.1` 在客户电脑上指向客户电脑自己。发给异地客户前必须到新服务重新打包、重新发码。不要直接开放桌面版端口。

## 桌面端部署 Cloudflare

已打包的 ScriptLatch Community 自带 Node.js 和 Wrangler。**本机试用不需要云账户。** 已有 ScriptLatch 服务时，直接在「服务器设置 → 连接已有服务」填写可信的 HTTPS 管理台根地址，如 `https://licenses.example.com`。不要填写激活网关、登录链接或 API 路径。

1. 打开「服务器设置 → 免费部署」，点「授权 Cloudflare」。请在系统浏览器登录自己的账户并批准 Wrangler 读取账户信息、管理 Workers 和 D1。临时回调使用 `localhost:8976`。若有多个账号，请仔细核对所选账户。
2. 选择账户，确认服务名和费用后点「一键部署」。程序创建独立的服务密钥、D1 数据库和表，发布 Worker 与管理台。只有 `public` 白名单中的静态文件会作为静态资源上传，服务密钥通过 Wrangler 的 secrets 参数设置。
3. 向导会从 Wrangler 返回结果核对服务名和 `workers.dev` 主机，自动配置地址并尝试登录。管理台页面和客户激活入口此时可公开访问，管理请求需要管理员令牌。若尚未注册 [workers.dev 子域名](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)，先在 Cloudflare 的 Workers & Pages 中完成注册，再用同一账户重试。
4. 进入「免费部署 → 打开备份目录」。私下备份 `%LOCALAPPDATA%\ScriptLatch Community\Deployments\<账户 ID>`。其中 `origin.txt` 记录服务地址，`secrets.json` 含明文管理员令牌和服务密钥，`wrangler.json` 记录数据库绑定。另行备份云端 D1。勿将配置目录或它的截图发给其他人。
5. 同一份本机配置每个 Cloudflare 账户管理一个实例。「确认更新」会重新发布这个实例并复用已有密钥和数据库。换机时先恢复原部署目录，否则新实例不能接管旧包。中途退出可能已经创建部分资源，请先核对账户和现有绑定，再用原配置重试。

桌面向导使用独立的临时 Wrangler 配置，不读取全局 Wrangler 登录。正常结束时会尝试注销本次会话并清理临时目录。浏览器里的 Cloudflare 登录状态由浏览器管理。强制结束进程或断网可能中断退出流程。

「记住登录」默认关闭。管理员令牌验证通过并勾选后，Windows DPAPI 会按当前用户和地址加密保存。未勾选时，重新打开可从自己的部署目录获取 `ADMIN_TOKEN`。登录保存选项不影响上述部署备份。只在可信的设备及管理台输入令牌。

### 免费计划及网络

| 项目 | Cloudflare Free 主要额度 |
| --- | --- |
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | 每日 100,000 次请求，每次调用 10 毫秒 CPU 时间 |
| [D1 读写](https://developers.cloudflare.com/d1/platform/pricing/) | 每日读取 5,000,000 行、写入 100,000 行 |
| [D1 容量](https://developers.cloudflare.com/d1/platform/limits/) | 账户合计 5 GB，最多 10 个数据库，单库最多 500 MB |

额度由账户内项目共享，统计还包括管理操作、索引更新等。一次授权可能产生多次请求和多行读写。免费额度耗尽可能导致请求失败，付费计划可能计费，实际以 Cloudflare 控制台及官方文档为准。向导不会帮你升级套餐。

不同地区、校园网和运营商对 `workers.dev` 的连通性可能不同。默认由同一个 Worker 提供管理台和激活服务。客户直连困难时可以增加下面的网关。

## 可选的 Netlify 客户网关

适用于 Community 桌面版 `0.1.0-beta.4` 及后续版本。beta.3 可使用后面的命令行流程。Netlify 只提供客户入口，仍需要可从公网访问的兼容 ScriptLatch 授权服务。

1. 部署完 Cloudflare 或连接自己的 **HTTPS 管理台** 后，再次打开「服务器设置 → 客户网关」。先核对管理服务域名。它会出现在公开的网关源码中。不要填写内网、私人服务或带凭据的地址。
2. 点「授权 Netlify」。首次使用从 npm 官方仓库安装锁定版本的 [Netlify CLI](https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/)，需要系统 tar、网络和磁盘空间。使用者本人在浏览器登录并授权自己的 Netlify 账户，应用不要求粘贴令牌。CLI 凭据保存在本次会话的独立临时目录中，正常退出时删除。浏览器登录和平台端授权由账户本人管理。若程序异常终止，检查本地 `Sessions` 目录和账户授权记录，不要公开日志。
3. 核对团队、套餐和正式域名。推荐「新建专用站点」。也可以选择没有发布记录和仓库绑定的空站，或只检查已存在的 `scriptlatch-` 网关。点击「一键部署网关」会向所选团队发布一个 [Edge Function](https://docs.netlify.com/build/edge-functions/get-started/) 和网络自检页。已有内容的项目不会被覆盖。中断后先查 Netlify 控制台，确认是否已经创建或发布。
4. 若提示匿名访问受限，点「站点可见性设置」。在该项目的 [Project visibility](https://docs.netlify.com/manage/security/secure-access-to-sites/project-visibility/) 中，由本人把 Production 设为 Public，预览保持 Private。保存后回到向导点「重新检测」。此操作只复查，不重复发布。不要修改整个团队的访问设置。
5. 向导检查匿名首页、上游服务、网关源码和三个客户接口。通过后，匹配的本机部署可点「授权并切换」。本人授权 Cloudflare 后，向导核对账户、当前版本及之前的包地址，上传候选版本并切换，生成临时 EXE 核对包头中的实际地址。临时包不落盘、不登记产品、不消耗授权码。确认后才保存本机配置。**已有 EXE 不会改变地址，必须重新打包。**

只有本机同版本向导部署、备份完整且与当前服务匹配的 Worker 可自动切换。没有部署记录的服务、旧版本、使用自定义域名或本机文件不匹配的服务，请按下方「手动配置客户入口」操作。向导不会把自托管服务的管理员登录转交给 Netlify。普通 Cloudflare 更新保留配置中已有的 `ACTIVATION_ORIGIN`。

### 直连优先和网关备用

从 beta.7 起，向导核对通过并完成「授权并切换」后，新包会显示 **直连 Worker** 和 **备用 Netlify** 两个地址。两条线路使用同一个授权服务和数据库。拿到 EXE 的人可以看到 Worker 域名。请在发包前核对两个地址。

- 没有网关的包保持单地址。只有 `ACTIVATION_ORIGIN` 的旧配置仍只用网关。先备份并更新原 Worker 和桌面端，再从「客户网关」复核原站点并完成切换。更换网关后要重新验证。旧 EXE 仍按原地址运行。
- EXE 首先请求 Worker，不并发、不预检。直连成功时，客户激活不请求 Netlify。只有网络故障或明确的临时网关错误才顺序尝试另一条线路一次。若领取走了网关，本次运行优先用它上报结果。网络恢复后重新打开程序会重新优先直连。系统代理、VPN 和 DNS 仍可能影响实际网络路径。
- 省下的 Netlify 请求取决于客户网络的直连成功率。部署、自检和网关流量仍计入额度。网关依赖同一 Worker，不能解决 Worker 整体故障或数据库停用。

### 数据、费用和失败处理

- 管理员凭据只用于原管理服务。网关只转发 `claim`、`finish` 和 `reinstall` 三个客户 POST 接口。走网关时，激活码、设备证明和结果会经过 Netlify。管理数据库和签名密钥仍留在原服务。管理端自身需要能访问原服务。
- [Netlify 按积分计费的 Free 计划](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/credit-based-pricing-plans/)每月 300 积分，由团队共享。生产部署、请求及流量等会占用额度。[免费额度用尽可能暂停团队所有项目](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/billing-faq-for-credit-based-plans/)，激活和回传也会受影响。付费计划可能计费。以实际团队控制台为准，不能由积分直接推算客户数。
- 未通过前置核对时不切换 Worker。若版本切换后的包地址核验失败，向导会尝试切回原版本。请避免多人同时部署。断网、进程被强制结束或检测到第三方版本时，可能无法确认回退结果，此时暂停发包。
- 发现 `gateway-pending.json` 时，先备份整个部署目录，核对 Cloudflare 的当前部署、文件中的 `previousVersion` 和 `candidate` 以及旧地址与目标地址。若仍是候选版本且需恢复，在 Cloudflare 选择原版本重新部署，确认流量全部指向它，并核对新生成的包地址。若另有版本，先联系维护者，避免覆盖。确认本机 `wrangler.json`、`version.txt` 与已验证的版本一致后，将该记录移至私密备份再继续。不要删除密钥、重建库或用空配置覆盖现有服务。

### 家庭宽带和宿舍校园网验收

| 检查 | 操作 | 可以证明什么 |
| --- | --- | --- |
| 本机模拟 | 运行 `npm test` 和 `npm run test:desktop` | 向导分支、打包和本机授权逻辑通过，不代表公网可用 |
| 无代理直连 | 家中和宿舍分别完成上网认证，关闭代理和 VPN，填入 `https://站名.netlify.app`，点「直连自检」 | 该网络此刻能匿名访问首页、上游及三个客户接口。自检发空请求，不使用授权码。系统级隧道或透明代理仍可能影响结果 |
| 客户侧复查 | 让客户用浏览器打开网关根地址，点「检查激活接口」 | 检查客户浏览器当前的网络路径。客户无需安装管理端，请先关闭浏览器代理 |
| 实际激活 | 用管理台重新打包「一次安装」示例，核对包中直连和备用地址，单线路只核对一个。每个网络用不同测试码，在 Windows 验证脚本退出 0、管理台显示已完成及原码重用被拒 | 仅证明本次激活和回传成功。确认是否走备用线路可核对对应时间的网关请求记录。待回传时在原机补报 |

记录网络、时间、错误阶段和耗时即可，反馈前隐藏域名、授权码和设备信息。网关无法保证所有大陆地区、运营商和学校网络持续可用。

## 从源码做本机验证

需要 Windows x64、.NET Framework 4.8、Windows PowerShell 5.1 和 Node.js 24.14+ 的 24.x 版本。以下命令在源码根目录执行。使用开发者便携包时，源码在 `source` 目录中，部署开发工具另需完整的 Node.js 和 npm。

```powershell
npm ci --ignore-scripts
npm run build
npm run cloud -- check
```

`check` 在 `artifacts` 中创建一次性测试数据。它执行 Wrangler 构建预检、在本地 D1 建表、启动本机 Workers 模拟器，再测试静态文件和授权逻辑。该命令不登录 Cloudflare，不创建远程数据库，不发布 Worker。实际 Windows EXE 另用 `npm test` 验证。它不等同于公网验收。

## 命令行部署自己的服务

为这个实例取一个在自己 Cloudflare 账户中未使用的名称，替换示例名。全程使用同一个名字。允许 3 至 48 位小写字母、数字和短横线，以字母开头，以字母或数字结束。

```powershell
npm run cloud -- init my-scriptlatch
```

这一步只生成本地文件，不上传。请私密备份 `private\cloud\my-scriptlatch`，同名配置不会被覆盖。

| 项目 | 用途 |
| --- | --- |
| `wrangler.json` | 服务名、静态资源目录及 D1 绑定。首次部署会写入数据库 ID |
| `secrets.json` 中的 `ADMIN_TOKEN` | 管理台登录。掌握它就能打包、发码、查看记录和审批 |
| `KEY_SECRET` | 按编号生成各包密钥、授权码和查询摘要。丢失后无法恢复原有授权 |
| `SIGNING_JWK` | 签发许可。随意更换会导致旧包无法验证新签发的许可 |

### 手动配置客户入口

管理台继续使用 Cloudflare Worker。客户 EXE 的三个客户端请求可以通过一个公开的 Netlify Edge Function 转发到同一个 Worker，这样管理接口和管理员令牌不会出现在客户入口中。

先用桌面向导部署并复制已验证的网关地址。需要手动生成独立目录时，在源码根目录执行下面的命令，把示例替换成自己的上游地址。

```powershell
node tools/gateway.mjs https://issuer.example.com
```

使用自己的 Netlify 账户和支持 Edge Functions 的官方 CLI 从生成的目录发布，保留 `netlify.toml` 以及 `netlify/edge-functions`。仅上传 `public` 会缺失客户接口。先确认匿名首页为 200、三个空请求均返回预期的设备校验 403，并核实 `/edge-source.txt` 指向自己的上游。此时仍不要改管理台地址。

备份服务配置后，把下面的公开变量合并到原 Worker 的 `wrangler.json`，保留其他配置并替换示例域名。已有兼容的自托管服务可使用其支持的同名服务端变量。

```json
"vars": {
  "ACTIVATION_ORIGIN": "https://scriptlatch-example.netlify.app"
}
```

以上是网关单线路配置。手动启用双线路时，仅限已验证配对的正式 `*.workers.dev` 与 `*.netlify.app` 站点。核实网关源码和三个接口后，在同一 `vars` 中增加 `VERIFIED_ACTIVATION_ROUTE`，值按顺序填写两个完整 HTTPS 根地址，中间用一个竖线分隔，例如 `https://scriptlatch-example.team.workers.dev|https://scriptlatch-example.netlify.app`。请用该 Worker 的标准地址打开管理台。这个变量是部署者对配对结果的确认，手动设置时不会代为检查网关。改站或停用双线路应先移除它。自定义域名保持单线路。

沿用原服务的发布方式和原数据库重新部署。命令行管理的实例使用下方 `npm run cloud -- deploy` 命令，其他自托管服务按其文档重启或发布。重新打包示例，核实结果中的「客户激活地址」及测试码回传。地址不符就停止发包，恢复备份再部署。旧包仍依赖原地址，请保留其服务。

`private` 已加入 Git 忽略规则。不要把其中的文件放入静态资源、截屏、公开仓库、聊天或客户包中。管理员令牌不是客户授权码。

### 仅在决定公开服务后执行

以下命令会登录 Cloudflare、在你的账户内创建或使用 D1，并向公网发布 Worker。请先确认账户、项目名、费用和数据处理要求。Cloudflare 提供免费额度，实际限制以 [Workers 定价](https://developers.cloudflare.com/workers/platform/pricing/) 和 [D1 定价](https://developers.cloudflare.com/d1/platform/pricing/) 为准。

```powershell
npx --no-install wrangler login
npx --no-install wrangler whoami
npm run cloud -- deploy my-scriptlatch
```

工具在首次部署时创建 `my-scriptlatch-licenses`，绑定为 `DB`。随后应用 `server/schema.sql`，上传 Worker、白名单中的静态文件和 [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。部署成功后请再次备份已写入 D1 ID 的配置目录。

如果 D1 创建后意外中断，先在 Cloudflare 控制台核实已创建的数据库。检查原 `wrangler.json` 中 `d1_databases` 的 `binding`、`database_name` 和 `database_id`。若缺失，请按已创建的实例补齐后再执行同名部署。不要重新生成密钥或在不确定时关联其他数据库。

## 公网验收与发包

1. 打开 Wrangler 输出的 HTTPS 地址。使用自己配置文件中的 `ADMIN_TOKEN` 登录。在普通浏览器中，管理员凭据仅保存在页面内存里，刷新需要重新登录。请只在可信设备和可信域名输入它。
2. 在该页面载入示例并打包，生成一个产品专属测试码。用另一台 Windows 电脑试激活，检查成功后不能用原码重装。再用手机打开同一网址核实重装审批。
3. 通过测试后再选择实际工程。确认每个外置文件都可明文交付。没有外置文件时发送 EXE，有外置资源时可直接发送交付 ZIP。务必单独发送授权码。
4. 客户解压到本机可写 NTFS 目录，核实服务地址和包来源后再输入授权码。首次激活和一次安装的结果回传需联网，永久离线许可激活后可脱网。
5. 服务可公开访问，管理请求需令牌。请按实际流量配置平台防护、监控和费用提醒。客户使用同一办公网络时可能共享速率限制。修改网络版时应把登录页、管理台和启动器的源码链接指向实际运行版本的对应源码，可在 web/index.html、web/app.mjs 和 windows/Shell.cs 中更新。

## 备份、升级和恢复

- **本机服务**。关闭桌面服务并确认已停止，再整体备份 `%LOCALAPPDATA%\ScriptLatch Community\service`，包含 `service.db`、`secrets.json` 和存在的 SQLite 附属文件。恢复时保持服务关闭，先备份当前目录，再恢复相互匹配的一整套文件。运行中的数据库不能只复制主文件。设备端的 `licenses` 目录单独保存回执，不能跨设备迁移。
- **云端服务**。离线加密备份配置目录，并使用 [D1 导出与恢复工具](https://developers.cloudflare.com/d1/best-practices/import-export-data/) 管理远程数据。配置副本不含远程数据。数据库和密钥都需要保留。每次重要变更前先保存快照，恢复到旧版本会回退已使用状态，须核对期间的授权和审批。
- **更新服务**。在原源码根目录保留原 `private` 目录，重新构建、运行本机检查，再对相同的实例名执行部署。保持客户包里的服务域名、数据库和密钥一致。管理员令牌可以单独替换为新的高熵值并重新部署，不能连带替换其余密钥。
- **工程原件**。独立保存原始脚本和发行目录。授权数据库不备份脚本内容。不要把加密 EXE 当作源码备份。

服务由运营者自行托管。请自行保管密钥并明确告知客户所需的联网和数据处理范围。项目不提供公共激活或密钥找回服务。
