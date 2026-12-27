# 部署、异地交付与备份

[项目首页](../README.md) · [授权规则](activation.md)

## 先决定用哪个管理台

| 需求 | 打包与发码的位置 |
| --- | --- |
| 在本机演示、测试自己的脚本 | 双击 `ScriptLatch.exe` 打开的本地管理台 |
| 客户在其他电脑在线激活、管理员手机审批 | 你自己的 HTTPS 管理台 |

每个包在生成时写入服务地址、签名公钥、产品和打包编号。本机地址 `127.0.0.1` 在客户电脑上指向客户电脑自己。发给异地客户前必须到新服务重新打包、重新发码。不要直接开放桌面版端口。

## 只做本机验证

需要 Windows x64、.NET Framework 4.8、Windows PowerShell 5.1 和 Node.js 24.14+ 的 24.x 版本。以下命令在源码根目录执行。使用开发者便携包时，源码在 `source` 目录中，部署开发工具另需完整的 Node.js 和 npm。

```powershell
npm ci --ignore-scripts
npm run build
npm run cloud -- check
```

`check` 在 `artifacts` 中创建一次性测试数据。它执行 Wrangler 构建预检、在本地 D1 建表、启动本机 Workers 模拟器，再测试静态文件、授权逻辑和实际 EXE。不登录 Cloudflare，不创建远程数据库，不发布 Worker。它不等同于公网验收。

## 生成自己的部署配置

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

### 把客户激活流量放到 Netlify

管理台继续使用 Cloudflare Worker。客户 EXE 的三个客户端请求可以通过一个公开的 Netlify Edge Function 转发到同一个 Worker，这样管理接口和管理员令牌不会出现在客户入口中。

在正式 Worker 的 `wrangler.json` 中加入公开配置：

```json
"vars": {
  "ACTIVATION_ORIGIN": "https://你的-netlify-站点.netlify.app"
}
```

它只影响以后从该管理台生成的包。管理台的 `admin` 接口仍在 Cloudflare 地址上，客户激活入口只处理 `claim`、`finish` 和 `reinstall`。Netlify 网关不保存数据库、授权码或签名密钥。

Netlify 网关的模板在 `gateway/`，可用以下命令生成独立部署目录：

```powershell
node tools/gateway.mjs https://你的-worker.workers.dev
```

部署到 Netlify 后，先用匿名请求确认首页为 200、空的 `claim` 请求返回预期的 403，再从 Cloudflare 管理台重新生成 EXE。已经发出的包会继续使用包头中的旧地址，需要重新打包才能切换。

`private` 已加入 Git 忽略规则。不要把其中的文件放入静态资源、截屏、公开仓库、聊天或客户包中。管理员令牌不是客户授权码。

## 仅在决定公开服务后执行

以下命令会登录 Cloudflare、在你的账户内创建或使用 D1，并向公网发布 Worker。请先确认账户、项目名、费用和数据处理要求。Cloudflare 提供免费额度，实际限制以 [Workers 定价](https://developers.cloudflare.com/workers/platform/pricing/) 和 [D1 定价](https://developers.cloudflare.com/d1/platform/pricing/) 为准。

```powershell
npx --no-install wrangler login
npx --no-install wrangler whoami
npm run cloud -- deploy my-scriptlatch
```

工具在首次部署时创建 `my-scriptlatch-licenses`，绑定为 `DB`。随后应用 `server/schema.sql`，上传 Worker、白名单中的静态文件和 [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。部署成功后请再次备份已写入 D1 ID 的配置目录。

如果 D1 创建后意外中断，先在 Cloudflare 控制台核实已创建的数据库。检查原 `wrangler.json` 中 `d1_databases` 的 `binding`、`database_name` 和 `database_id`。若缺失，请按已创建的实例补齐后再执行同名部署。不要重新生成密钥或在不确定时关联其他数据库。

## 公网验收与发包

1. 打开 Wrangler 输出的 HTTPS 地址。使用自己配置文件中的 `ADMIN_TOKEN` 登录。管理员凭据仅保存在页面内存里，刷新需要重新登录。请只在可信设备和可信域名输入它。
2. 在该页面载入示例并打包，生成一个产品专属测试码。用另一台 Windows 电脑试激活，检查成功后不能用原码重装。再用手机打开同一网址核实重装审批。
3. 通过测试后再选择实际工程。确认每个外置文件都可明文交付。没有外置文件时发送 EXE，有外置资源时可直接发送交付 ZIP。务必单独发送授权码。
4. 客户解压到本机可写 NTFS 目录，核实服务地址和包来源后再输入授权码。首次激活和一次安装的结果回传需联网，永久离线许可激活后可脱网。
5. 服务可公开访问，管理请求需令牌。请按实际流量配置平台防护、监控和费用提醒。客户使用同一办公网络时可能共享速率限制。修改网络版时应把登录页、管理台和启动器的源码链接指向实际运行版本的对应源码，可在 web/index.html、web/app.mjs 和 windows/Shell.cs 中更新。

## 备份、升级和恢复

- **本机服务**。关闭桌面服务并确认已停止，再整体备份 `%LOCALAPPDATA%\ScriptLatch\service`，包含 `service.db`、`secrets.json` 和存在的 SQLite 附属文件。恢复时保持服务关闭，先备份当前目录，再恢复相互匹配的一整套文件。运行中的数据库不能只复制主文件。设备端的 `licenses` 目录单独保存回执，不能跨设备迁移。
- **云端服务**。离线加密备份配置目录，并使用 [D1 导出与恢复工具](https://developers.cloudflare.com/d1/best-practices/import-export-data/) 管理远程数据。配置副本不含远程数据。数据库和密钥都需要保留。每次重要变更前先保存快照，恢复到旧版本会回退已使用状态，须核对期间的授权和审批。
- **更新服务**。在原源码根目录保留原 `private` 目录，重新构建、运行本机检查，再对相同的实例名执行部署。保持客户包里的服务域名、数据库和密钥一致。管理员令牌可以单独替换为新的高熵值并重新部署，不能连带替换其余密钥。
- **工程原件**。独立保存原始脚本和发行目录。授权数据库不备份脚本内容。不要把加密 EXE 当作源码备份。

服务由运营者自行托管。请自行保管密钥并明确告知客户所需的联网和数据处理范围。项目不提供公共激活或密钥找回服务。
