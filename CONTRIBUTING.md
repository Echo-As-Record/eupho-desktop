# Eupho Desktop 开发与验收

先读 [README](README.md)、[架构](ARCHITECTURE.md)、[决策](DECISIONS.md)和[服务端维护的三端规范](https://github.com/eupho-project/eupho-server/blob/67e7841f3cfd9ed5a6c96b4894a6e8e5b0860f5d/EAR-Engineering-Standard.md)。日常从最新 `dev` 创建短期分支；桌面重写已通过 [PR #17](https://github.com/eupho-project/eupho-desktop/pull/17) 合入 `dev`。`main` 仅供发布。

## 本地开发

旧仓库的本地克隆可执行 `git remote set-url origin git@github.com:eupho-project/eupho-desktop.git`（HTTPS 用户使用 `https://github.com/eupho-project/eupho-desktop.git`）。不必改名工作目录。项目包名为 `eupho-desktop`，产品名为 `Eupho Desktop`。

登录页、侧栏和页面图标共用 [Eupho 矢量标识](src/ui/public/eupho.svg)。替换时同步导出 [Dock 图标](src/ui/public/eupho-dock.png)（1024 × 1024 透明底、主体 824 × 824 居中）与 [Windows 窗口图标](src/ui/public/eupho.ico)（16、20、24、32、40、48、64、96、128、256 像素）。Vite 直接复制这些资源，不在启动时联网取图。安装包图标、签名及安装身份在发行阶段另验。

使用 Node.js 24 LTS（CI 基线）或 26，执行 `npm ci`。依赖变更一并提交锁文件。Electron 运行时在首次启动或窗口测试时下载，需能访问官方发布页；无需另装浏览器。若默认缓存不可写，可在当前终端将 `npm_config_cache` 和 `electron_config_cache` 分别指向仓库下的 `.cache/npm` 和 `.cache/electron`。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 构建并启动本地窗口，不启用开发服务器；修改后退出并重跑 |
| `npm run build` / `npm start` | 编译主进程和 UI 至 `dist` / 启动已有产物，不生成安装包 |
| `npm run typecheck` | 分别检查主进程、UI、测试和配置的 TypeScript 类型 |
| `npm run lint` | ESLint 和模块依赖检查；新增边界时同步调整规则及正反例 |
| `npm run format:check` / `npm run format` | 检查或格式化代码和配置，不改写 Markdown |
| `npm test` | Vitest 单元测试，不启动 Electron |
| `npm run test:e2e` | 在构建后用 Playwright 打开真实 Electron 窗口并退出，测试用户目录在 `test-results` 下 |
| `npm run check` | 依次检查格式、依赖、类型、单测、构建和窗口，需图形桌面 |

## 日常验证

按改动选最小相关范围，不把每次编辑当作一次交付：

- 仅文档：检查链接与 Git 差异，不启动 Electron。
- 业务逻辑：指定测试文件，例如 `npx vitest run tests/unit/transfer-policy.test.ts`。不要用 `npm test -- 文件名` 做过滤，默认脚本已包含整个单测目录。
- 界面或窗口：产品代码有变化时先 `npm run build`，再选相关流程，例如 `npm run test:e2e -- tests/e2e/settings.spec.ts -g 统一设置`。只改测试且构建仍匹配时直接复用。
- 跨层改动按影响补充类型、依赖和相关路径验证。优先复用合成样本，独立保留身份隔离、撤权和资料恢复等关键断言。定向结果不代表全量通过。

## 主程序 WebView 回归

真实联调与 Windows 安装包请按[首发验收单](docs/webview-acceptance.md)另行记录。以下窗口测试不接入真实 Core。

内嵌业务页通过 Playwright 上下文的 `page` 事件取得。用 Electron 的 `BrowserWindow.getAllWindows()` 确认只有主窗，核对 `WebContentsView` 边界随侧栏和窗口变化，旧票据不能隐藏或关闭新视图。查找、设置、账号及应用菜单打开时视图隐藏，关闭后恢复且不重复 `ready()`。核对无常驻顶栏、收起侧栏后的 `F6`、详情返回、目录故障下的菜单及取消重新加载保留编辑。

先 `npm run build`，再运行 `npm run test:e2e -- tests/e2e/web*.spec.ts tests/e2e/apps.spec.ts tests/e2e/essentials.spec.ts`。空模板、[未内置应用及其升级](tests/e2e/web-generic.spec.ts)和自定义服务器拒绝流程不依赖本地缓存。窗口测试使用独立用户目录和模拟 HTTP；真实联调需另行授权。

[Essentials 回归](tests/e2e/essentials.spec.ts)：从[固定提交](https://github.com/eupho-project/eupho-essentials/tree/312351792286cecbcff954c0f87cfad8defdb976)按 `shared/runtime.py` 的 `archive` 规则，分别将交付清单中 `modules/records/web/` 和 `modules/processing/web/` 下的文件去掉对应前缀后归档。按[归档表](docs/webview-acceptance.md#准备与停止条件)放入 `.cache/<完整 SHA-256>.zip`，缺任一包跳过一条，不在 CI 下载。核对旧 ID 仍有个人授权时新模块零权限、阅读公式字体实际加载、任务和来源分权、撤回任务权限不影响阅读。合成目录及业务响应不证明新包已部署。

动态权限（[Desktop #31](https://github.com/eupho-project/eupho-desktop/issues/31)）：运行 `npx vitest run tests/unit/web-apps.test.ts tests/unit/web-permission-hint.test.ts tests/unit/app-host.test.ts`，覆盖有无字典、坏定义隔离、完整策略、确认期间切号及声明变化、JSON / 附件的 403 提示。构建后运行 `npm run test:e2e -- tests/e2e/web-generic.spec.ts`，使用模拟受信实例、合成权限和原生确认替身，检查逐项授权、取消、保留旧权限和外发目标、并发撤权、主动刷新核对缺项与写入不重放。该组不需要外部 ZIP，不能替代真实 Core 和系统弹窗验收。

Records 不进产品包也不在 CI 下载。按 [Server 固定归档方法](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8147498204)分别从 [Records #2](https://github.com/eupho-project/eupho-records/pull/2) 的 `673ecc7c0783cee113539d506edee32e226af559` 和 [#4](https://github.com/eupho-project/eupho-records/pull/4) 的 `f9aaf5e831f02764f34e70bef9d59e4fef3a84e5` 生成 ZIP，对照[归档表](docs/webview-acceptance.md#准备与停止条件)核对字节数与摘要，放入 `.cache/<完整 SHA-256>.zip`。缺 #2 时跳过三条 Records 流程，仅缺 #4 时跳过一条升级流程，不能报告通过。

二进制接收：构建后执行 `npm run test:e2e -- tests/e2e/web-binary.spec.ts` 和 `npx vitest run tests/unit/web-attachment.test.ts`。[独立测试入口](tests/fixtures/web-binary.mjs)使用正式内嵌视图、preload、身份和 HTTP 适配器，仅在该进程模拟受信来源和 HTTP 响应。不要给空模板或 Records 加测试导出，也不要修改产品准入。确认 [T07 固定 PNG](https://github.com/eupho-project/eupho-server/blob/f65656a626abd845ccbb9db13959362b038b85dc/docs/proposals/webview.md#验收清单与待决项) 的摘要、1×1 解码和对象 URL 释放，空 Blob 和 10,000,000 字节边界、错摘要、并发、关闭页面、切号、授权修订变化及发送零调用。超时由单测控制截止信号，不是实网计时。

T09：构建后运行 `npm run test:e2e -- tests/e2e/web.spec.ts tests/e2e/web-binary.spec.ts tests/e2e/microphone.spec.ts`。用 Electron `sendInputEvent` 触发宿主快捷键；取消 Playwright 默认浅色模拟后通过桌面设置切换主题，另用独立包在 `ready()` 前读取颜色。验证返回拦截、未保存时保留或放弃、主窗和客户端退出、打开新应用、退出账号、合成录音收尾。关闭确认使用响应替身；丢弃回执和模拟 `render-process-gone` 事件不等于真实卡死或崩溃。人工另验系统弹窗、真实中文输入法候选词、最大缩放布局、系统手势和异常退出，不用真实资料。

T06、T10、T11：构建后运行 `npm run test:e2e -- tests/e2e/web-runtime.spec.ts`。[内嵌视图回归](tests/e2e/web-runtime.spec.ts)在两个模拟实例、两个账号和两个应用间复用同一份 ZIP，核对每个新视图的 localStorage、sessionStorage 与 IndexedDB。只尝试读取包内资源验证 `fetch` 被拒，不向公网发包；检查设备权限状态，不启用硬件。模拟写入已计数后回执流中断、复核失败、业务拒绝、乱序与旧页面迟到结果。另用[协议单测](tests/unit/web-attachment.test.ts)核对业务错误字段与 `202`。这些结果不能替代 Windows、独立 Core、系统网络行为及设备实测。

### 活动时间线 0.2.0 的窗口回归

使用 [Activities #3](https://github.com/eupho-project/eupho-activities/pull/3) 的固定提交 [`c2a9b85750811487ae4cc1cdc77bcb4e07eac13a`](https://github.com/eupho-project/eupho-activities/tree/c2a9b85750811487ae4cc1cdc77bcb4e07eac13a) 和该提交锁定的 Python 3.14.8 环境。将 `DESKTOP` 设为 Desktop 仓库的绝对路径，在包含 `main.py` 的活动应用根目录执行以下命令。只向 Desktop 测试缓存写入固定 ZIP，不随客户端发布。

```bash
python -B - "${DESKTOP:?}" <<'PY'
import hashlib, sys
from pathlib import Path
from main import archive
data = archive()
digest = hashlib.sha256(data).hexdigest()
assert len(data) == 10753 and digest == "fe12158602d3f365deeb3e057b2030a33155ad67705eb9ad303b88c288315506"
cache = Path(sys.argv[1]) / ".cache"
cache.mkdir(exist_ok=True)
(cache / (digest + ".zip")).write_bytes(data)
PY
```

在 Desktop 根构建后运行 `npm run test:e2e -- tests/e2e/web.spec.ts -g 活动时间线`。用模拟 HTTP、独立窗口与合成记录检查按时段加载、展开依据和撤权关闭。缺 ZIP 时跳过，不能计为通过。

另运行 `npm run test:e2e -- tests/e2e/apps.spec.ts -g 模块设置`，无需 ZIP。在模拟 `dev0-3` 实例上，账号 A 通过「模块设置」保存未添加应用的偏好并重开，账号 B 看到默认值，切回 A 仍能读回修改。全程只写入一次个人设置，不写授权、不调用应用业务。

## 独立实验

修改 [Preview 0.2](experiments/preview-02/README.md) 时，按其指南在独立目录准备依赖和固定的 Server 输入，再执行该目录的 `npm run check`。根目录检查不运行模拟服务，正式构建不依赖 Python 或实验包。不要提交模拟资料库、运行配置、上游副本或验收截图。

## 交付

更名不迁移资料。主程序沿用系统应用数据目录下的 `EAR Desktop` 和原安全存储标识；显式 `--user-data-dir` 仍隔离生效。不得将内部 IPC 前缀、原有草稿密文绑定或上游服务名随品牌批量替换。跨版本钥匙串兼容性需用独立合成配置另验。

[个人设置校验](tests/unit/module-settings.test.ts)和[设置网络验收](tests/unit/settings-http.test.ts)覆盖受限声明、大小边界和不可信回执。真实联调须单独授权，先核对模块 ID、账号和原值。无记录权限时只核对设置，不调用受保护的统计业务；临时改动后按最新修订恢复并读回，存在并发变化时停止而非覆盖。

[主程序应用回归](tests/e2e/apps.spec.ts)使用合成目录与四份声明，覆盖慢网登录、添加、只读列表、草稿、冲突、按需授权和离线模块撤权。[随手清单](tests/fixtures/apps/daylist.page.json)与[每日统计](tests/fixtures/apps/stats.page.json)保持上游原始字节，不参与格式化。配合[宿主测试](tests/unit/app-host.test.ts)、[绑定测试](tests/unit/app-binding.test.ts)、[网络测试](tests/unit/apps-http.test.ts)、[草稿测试](tests/unit/app-drafts.test.ts)与[文本渲染测试](tests/unit/app-markdown.test.ts)。不得在产品代码内嵌测试应用、模拟凭据或回环服务。真实联调另行取得授权后，用专用合成账号核对目录与契约，选择空白日期，验证手写、读回、另一端旧修订、拒绝额外授权及退出后隔离。区分原生确认替身与真实系统安全存储。

首次 Release 不以历史开发构建的兼容、迁移或回退为验收条件。以下备份说明仅供已有联调资料的开发者使用。协议协商不更换本机 `desktop-dev0-1` 资料根目录，不改变 SQLite v5。同一实例在线复核通过后优先使用 `dev0-3`，勿手工改写绑定或覆盖草稿。

阶段 6.5 不变更 SQLite 版本。内测不指定正式地址、不继承其他环境的凭据，不对任何 `normal` 实例开放自动清理。[环境回归](tests/unit/environment.test.ts)只使用合成的正式目标。[存储恢复](tests/unit/storage-recovery.test.ts)覆盖只读、拒读、并发审计和旧操作日志；[策略联测](tests/unit/transfer-policy.test.ts)使用 SQLite、合成回执和回收替身。不要用真实资料制造故障。发布前另验应用身份、隔离目录和签名。

升级本地联调库前，退出 Desktop 并备份整个 `userData/desktop-dev0-1` 目录（含 SQLite 文件、附属文件、录音暂存和分空间原件）。首次启动在事务内将重写版 v0–v4 索引升级至 v5，保留既有原件、回执、配置和密文；旧待传任务暂停，旧回执不回填本机确认时间。不要让旧程序打开已升级的库。若需回退，保留新目录另行备份，再配合旧程序恢复升级前的完整备份，不能只替换单个数据库文件。测试使用临时合成库，不要拿实际资料演练。

阶段 6 的[传输中心测试](tests/e2e/transfer.spec.ts)使用独立目录和模拟服务器。真实往返须另外授权：使用测试账号与合成音频，记下原始数据 ID 和 SHA-256，核对首次 201、相同 ID 重试 200 与原回执、同 ID 异内容 409；重新登录后检查列表、详情和独立下载的逐字节一致性。共享测试库不得开启自动清理，重启服务端需预先与负责人协调。只报告状态和合成数据校验结果，不公开凭据。

新版人读术语参照[三端术语提案 #117](https://github.com/eupho-project/eupho-server/blob/4af554a234c4f085a4f02265b049a150c4b95c70/docs/proposals/glossary-record-activity.md)。原始数据指文件和采集信息，原件仅指文件本身。提案已合入 `dev`，不等于新接口已冻结。修改设置时须同时检查[统一入口和快捷入口](tests/e2e/settings.spec.ts)，不能创建第二套授权状态。

[处理器回归](tests/unit/processors.test.ts)分别检查角色、在线版本、设置修订与授权修订。在[合成窗口](tests/e2e/apps.spec.ts)验证先配置再授权、冲突后保留两端不同字段、部分授权单独扩权及处理器离线撤权后保留设置。

阶段 4 用[本机资料窗口测试](tests/e2e/library.spec.ts)模拟系统确认、文件选择、回收站和首次发送失败。手动重试使用 `422`，等到「需要处理」后重试并核对回执和空队列；`503` 会自动退避重试，另由[队列测试](tests/unit/queue.test.ts)覆盖。[存储故障测试](tests/unit/library.test.ts)构造提交前后状态，核对唯一可见空间及待传意图。验收真实回收站须另用可丢弃的合成资料。传输替身只验证统一的请求边界，不证明真实 EarLink 可用。

正式提请合并或发布前集中执行 `npm run check`，同一版本不重复全检。执行 `git diff --check` 和 `git diff --cached --check`，核对文档链接；按 [PR 模板](.github/pull_request_template.md) 说明平台、检查结果与缺口。变更行为时同步说明和测试，长期取舍先由人确认并保留决策历史。至少一名非作者开发者审核。

[Windows](.github/workflows/desktop.yml) 和 [macOS](.github/workflows/desktop-macos.yml) 在独立的 GitHub Actions 工作流中分别执行干净安装和工程检查。窗口测试使用独立入口替换文件选择与网络，覆盖真实渲染、IPC、SQLite、M4A 解析、登录失败、登录、上传、重传和退出。CI 不使用公网账号。真实联调按 [README](README.md) 单独进行。只用合成数据，禁止提交真实录音、账号凭据、证书或测试用户目录。

**安装包仅针对 `main` 更新构建。** `push` 到 `refs/heads/main` 后，Windows 检查通过即可打 Windows x64 包，不等待 macOS。重跑原推送只补缺失的 Windows 包；macOS arm64 由本机在同一 SHA 的干净工作目录中全检并打包。功能分支、`dev`、PR、独立手动检查和推送标签均不打包。检查中的 `npm run build` 只编译程序。

**构建不等于发行。** [WebView 发行前验收](ROADMAP.md#webview-发行前验收)完成前，不打发行标签，不创建 Release 或 Pre-release。通过人工复核后，复用[已验收的安装包和校验和](docs/packaging.md)。

阶段 3 的 [Electron 会话测试](tests/e2e/identity.spec.ts)复用同一临时配置重启多个进程，覆盖换服、恢复、远端撤销、离线和本机退出。开发机默认替换密钥提供方，避免请求个人钥匙串权限。托管 CI 使用 Electron 的系统后端和合成凭据。人工验证时只用独立测试配置和测试账号，不将凭据、数据库或截图中的私人信息附在 PR 中。

## 录音验证与异常暂存

[麦克风窗口测试](tests/e2e/microphone.spec.ts)用合成振荡器替换设备输入，并替换确认框和网络。不要在 CI 打开真实麦克风。人工复验需在已授权、无真实对话的环境接入合成虚拟输入，分别检查系统拒绝、确认取消、计时、电平、停止收尾、分段、设备断开及账号隔离。测试库禁止传入真实录音。

暂存位于 `userData/desktop-dev0-1/capture-staging/<空间>/<任务>/`，每段单独保存 WAV 和恢复说明。交付成功才清理受管暂存。异常退出时请保留完整目录，先比对任务和段号是否已建档。未封口文件的长度头可能无效，需在备份上按说明从 44 字节头后的完整双字节帧恢复；本版不自动修复、重放或上传遗留暂存。

## 更新类型快照

下列命令用于复现旧版接口快照，不代表当前默认测试地址。20003 通过匿名 `/info` 协商 `dev0-3`；应用目录、调用与归档的运行时校验见 [WebView 适配器](src/infrastructure/http/web-apps.ts)。

[HTTP 类型](src/contracts/api.generated.d.ts) 来自 [Core 0.11.0 联调契约](https://vps-hw.hangjuan.cn:20002/openapi.json)。2026-12-27 公开快照含 28 条路径、37 个操作（公共 2、`dev0-1` 临时兼容 12、`dev0-2` 23），原始 JSON 的 SHA-256 为 `8fa8a1d28b4d749b8642f97839516bff968d6344464ccf477c796c8addf8f54e`。生成类型不表示已部署某个应用。先检查 `/info` 和契约差异，再按需更新；构建与 CI 不在线拉取。生成工具依赖 TypeScript 5，通过独立 npm 执行缓存运行，不覆盖项目 TypeScript 6。

```sh
npm exec --yes --package=typescript@5.9.3 --package=openapi-typescript@7.13.0 -- openapi-typescript https://vps-hw.hangjuan.cn:20002/openapi.json -o src/contracts/api.generated.d.ts
npm exec -- prettier --write src/contracts/api.generated.d.ts
```
