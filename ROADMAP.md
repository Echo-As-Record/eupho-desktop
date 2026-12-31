# Eupho Desktop 路线图

**阶段 8：WebView 已接入主程序，正在验收。** 这是第一次 Release，不要求兼容此前的开发构建。WebView 验收未完成前不发版（含预发布版）。

| 阶段 | 进度 | 进入下一阶段前需要证明 |
| --- | --- | --- |
| 0 产品与架构 | 首期方向已确定 | [D001–D011](DECISIONS.md) 可追溯；记录创建和应用边界见 [EAR #114](https://github.com/eupho-project/eupho-server/issues/114) 与 [#116](https://github.com/eupho-project/eupho-server/issues/116) |
| 1 工程 | 已完成 | [macOS / Windows 构建及 Electron 窗口检查](https://github.com/eupho-project/eupho-desktop/actions/runs/50237613789) |
| 2 基础设施 | 已实现 | 见下方分项及 [Desktop #17](https://github.com/eupho-project/eupho-desktop/pull/17) 的平台验证结果 |
| 3 连接与身份 | 已实现 [D008 单账号方案](DECISIONS.md#d008) | 见下方验收范围，不实现多账号保存与快速切换 |
| 4 原始数据 | 本机与账号资料已实现 | 见下方覆盖范围；真实系统回收站和断电演练另验 |
| 5 采集器 | 已有麦克风与文件导入 | 共享原件提交、隔离、转移和手动上传；硬件与系统权限须另验 |
| 6 传输 | 已实现，真实 M4A 往返通过 | 见下方验证范围 |
| 6.5 可靠性 | 客户端实现和合成回归已完成 | `dev0-2` 与过渡通道 `dev0-1` 仅供开发，正式 `/api/v1` 未发布；生产服务与保留保障仍见[服务端 #115](https://github.com/eupho-project/eupho-server/issues/115#issuecomment-7861159894) |
| 7 界面与验收 | 初版工作台已实现 | 按[首版交付条件](README.md#首版交付条件打通原始数据链路)完成双平台验证，区分模拟和真实实例证据 |
| 8 WebView 业务页 | 通用宿主已通过 macOS 模拟回归及 20003 独立应用与 Essentials 双应用只读授权、查询、撤权联调 | 通过[发行前验收](#webview-发行前验收) |

## WebView 发行前验收

2026-12-31 [无常驻应用顶栏 #34](https://github.com/eupho-project/eupho-desktop/issues/34)：业务页改由侧栏及 `F6` 打开可信应用菜单。macOS Electron 合成回归验证菜单、重载确认和异常恢复；[Essentials 固定前端](tests/e2e/essentials.spec.ts)配模拟 Core 验证新 ID 不继承旧授权、公式字体和非空任务。[20003 双应用联调](docs/webview-acceptance.md#essentials-双应用与无常驻顶栏)确认 Core 0.20.0、Essentials #3 前端、空账号记录分布和任务查询、独立撤权。真实非空数据、Windows 实机及安装包仍按[验收单](docs/webview-acceptance.md)推进。

2026-12-30 [动态权限适配 #31](https://github.com/eupho-project/eupho-desktop/issues/31)：已实现 Core 0.19 权限字典、旧实例回退、原生逐项确认和并发撤权后的手动核对。macOS [合成窗口回归](CONTRIBUTING.md#主程序-webview-回归)覆盖保留旧授权与外发范围、并发撤权及写操作不重放。[20003 实测](docs/webview-acceptance.md#动态权限字典与-records-11)确认 Core 0.19.0、11 项权限定义、Records #11 前端、空账号只读授权与类别查询。[Processing 联调](docs/webview-acceptance.md#processing-动态只读授权)仅批准非内置的 `processing.read`，任务和处理器查询成功，原件信息仍不可读。非空分页、真实写权限、系统确认操作及 Windows 实机仍待验，不作为阶段 8 完成依据。

首发依据 [Server #168 的 dev0-3 / App 3.0](https://github.com/eupho-project/eupho-server/blob/c8491b8da8374ab55ebd96b7c62a3a9d4b1326c9/docs/proposals/webview.md#验收清单与待决项)，不把 T12 旧客户端兼容、旧环境部署或跨版本升级作为 Desktop 首发条件。仍须保护本机原件和待传任务，不跨实例补传或复用授权。

2026-12-29 [20003 通用宿主联调](docs/webview-acceptance.md#通用宿主与-records-4)：`6d8e8b3` 实际下载的 Records 前端与 #4 一致。未授权时零业务请求，授权后空列表、显示基础记录和按日查询通过，撤权清屏、重开拒绝、移除和退出通过。未上传资料；非空列表、第二款在线应用、Windows 和安装包仍待验证。

2026-12-29 [通用宿主 #27](https://github.com/eupho-project/eupho-desktop/issues/27) 定向验证（macOS arm64 / Electron 45.8.2）：234 项单测和 33 条窗口流程（22 条 WebView、11 条应用与处理器）通过，无跳过。以下使用模拟 HTTP 和确认框：

- [未内置应用](tests/e2e/web-generic.spec.ts)从零权限启用，按声明授权；未导出和未授权方法零转发。升级后不自动获得外发权限；目录故障期间，个人授权同 ID 换目标仍关闭旧页面。
- [同一 Desktop 构建](tests/e2e/web.spec.ts)加载 Records #2 后切到 [#4](https://github.com/eupho-project/eupho-records/pull/4)，验证旧页失效、新版默认隐藏基础记录及开关。自定义实例即使可登录且提供已知包，仍不能下载执行或扩权。

2026-12-29 内测默认目标切至 [20003](https://github.com/eupho-project/eupho-server/issues/115#issuecomment-8141423326)。Desktop HTTP 适配器匿名核对 `/info`：实例 ID 一致，Core 0.17.0、`normal`，选用 `dev0-3`。[模拟换服](tests/e2e/identity.spec.ts)覆盖旧默认登录隔离、原件与待传任务保留、切回旧服和显式选择跨重启保留。两个测试实例均禁用自动清理。

2026-12-29 按 [Records #2](https://github.com/eupho-project/eupho-records/pull/2) 复算并固定 22568 字节归档。macOS Electron 模拟回归覆盖 320px 宽、26px 正文、时间和星期随字号放大、三类标签对比度、深浅切换保留展开状态，以及独立合成应用释放对象 URL 与撤权清屏。跨系统主题组合和安装包仍待验收。

2026-12-29 [20003 真实联调](docs/webview-acceptance.md#20003-真实联调记录)：`d2a27c5` 在两个隔离用户目录分别完成普通账号注册、登录、合成 M4A 往返和远端退出。第二轮确认 Records 从空列表变为一条基础记录，按日查询、刷新、撤权清屏通过。未验证多条倒序、翻页或同一配置内切号。

2026-12-28 本地全检（macOS arm64 / Node 26.5.0 / Electron 45.8.2）：`npm run check` 通过，636 项单测、44 条窗口流程（含 18 条 WebView 流程，无跳过）。使用模拟 HTTP 和账号，不代表真实 Core 联调、Windows 或安装包验收通过。

- [x] [主程序窗口](tests/e2e/web.spec.ts)加载[固定前端包](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8147498204)：空模板只发一次 `ready()`，错摘要拒绝启动；Records 未授权时零业务请求，主动授权后首次查询、翻页和按日查询通过，撤权关闭页面。
- [x] [协议协商](tests/unit/http.test.ts)、[入口和导出校验](tests/unit/web-apps.test.ts)、[ZIP 校验](tests/unit/web-bundle.test.ts)及 [dev0-3 目录故障下的原件往返](tests/e2e/identity.spec.ts)。
- [x] [T05 个人授权回归](tests/e2e/web.spec.ts)：取消移除、授权或撤权保留原页面；目录暂时不可用时仍能从个人授权识别移除或权限缩减。手动刷新清除旧提示。[宿主单测](tests/unit/app-host.test.ts)核对确认后先失效再发请求，不依赖回执。
- [x] 「模块设置」集中展示处理器与可配置应用。[合成窗口回归](CONTRIBUTING.md#活动时间线-020-的窗口回归)覆盖未添加应用的偏好保存与账号隔离，以及活动时间线的授权、时段筛选和撤权关闭。实际部署与跨平台验收另计。
- [x] [正式 Bridge 接收回归](tests/e2e/web-binary.spec.ts)（独立合成应用）：69 字节 PNG 摘要、1×1 解码、释放对象 URL、空 Blob 和 10,000,000 字节交付通过。错摘要拒收；关闭页面取消，切号或授权修订变化销毁旧页面；并发第二份附件和发送均零转发。[接收单测](tests/unit/web-attachment.test.ts)另验截断、超量、错误头、超时与不重放。
- [x] [T09 内嵌回归](tests/e2e/web.spec.ts)：单主窗、侧栏收放、窗口调整、弹层隐藏与恢复、旧票据拒绝、首屏变量、深浅主题切换、中文文本插入、缩放与复位、内部返回、未保存确认、主窗关闭、退出和替换应用通过。模拟回执丢失与渲染进程丢失，验证强退和重开；[合成录音关闭收尾](tests/e2e/microphone.spec.ts)通过。系统确认框使用替身。
- [x] [T06、T10 隔离回归](tests/e2e/web-runtime.spec.ts)：两模拟实例 × 两账号 × 两应用共用同一归档，8 种组合及切回原组合均不继承临时存储。检查主帧连接限制、WebRTC 入口与 UDP 策略、设备权限、弹窗和子帧未直接注入 Bridge；未访问外网或真实设备。
- [x] [T11 故障回归](tests/e2e/web-runtime.spec.ts)：模拟写入后回执流中断及后置复核失败，均报告结果未知且未重放。验证 JSON 与 Blob 的业务拒绝、授权变化时不交付、乱序对应原调用、旧页迟到响应失效及 [422 来源与 202 受理](tests/unit/web-attachment.test.ts)。
- [x] [T06 目录与重装回归](tests/e2e/web.spec.ts)：同修订换包、撤权、卸载刷新关闭页面；同 ID 重装拒绝旧修订并重新下载。下载中修订变化不启动，目录与服务失败可手动刷新，不兼容页面仍可管理授权。

仍须按[独立 Core 与 Windows 实机验收单](docs/webview-acceptance.md)确认以下项目，不能用[独立实验](experiments/webview-bridge/README.md)代替：

- [ ] **契约与前端包（T03、T04）。** 记录联调的 `dev0-3`、`eupho.app` 3.0 和各应用修订。同一 Desktop 构建验证新应用和应用升级。主程序按平台和版本选择受审 ZIP，核对来源、大小、SHA-256、入口与解压路径；损坏、越界和超限时拒绝加载，不静默降级。
- [ ] **宿主和权限（T05、T06、T10）。** 在目标平台复验临时分区、主帧 Bridge、身份、授权和导出方法。核实实际网络、WebRTC、设备与令牌隔离，更新、重装或切号后重新核对来源，旧页面和在途结果失效。
- [ ] **交付与交互（T07–T09、T11）。** 在 Windows 和独立 Core 环境复验附件接收、异常与取消；首版只接收，发送必须零转发。双平台人工核对主题、大字布局、中文输入法、返回、原生确认和真实卡死强退；断线或乱序时不重放结果未知的写入。
- [ ] **空模板与 Records（T01、T02）。** 空模板只启动到 `ready()`，不试调业务方法、不请求数据权限。Records 拒绝授权时不展示记录，获准后能按日倒序分页和刷新，撤权或切号立即清屏。
- [ ] **人工发行复核。** 在发行 PR 记录候选提交、服务及应用版本、各拟发布平台的真机结果与[安装包校验和](docs/packaging.md#下载与校验)。确认上述项目和原件链路通过后，才打发行标签、创建 Release 或 Pre-release。

## 阶段 7 界面与验收

- [x] [0.2.0-beta.1 内部验收包](docs/packaging.md)配置：仅 `main` 更新且同一提交的 Windows 检查通过后，Actions 自动打 Windows x64。macOS 云端测试独立运行，不阻塞 Windows；Mac arm64 在本机全检后打包。PR、`dev`、标签和独立手动检查均不打包。
- [x] [PR #20](https://github.com/eupho-project/eupho-desktop/pull/20) 已替换 `main` 旧工作流。2026-12-28 [首次推送](https://github.com/eupho-project/eupho-desktop/actions/runs/52252474262) Windows 检查通过，macOS 因无运行器被取消，未打包。已调整重跑规则：原 `main` 推送检查通过后按平台补缺，不覆盖已有产物。
- [ ] [PR #22](https://github.com/eupho-project/eupho-desktop/pull/22) 合入重跑补包规则，[原 main 运行](https://github.com/eupho-project/eupho-desktop/actions/runs/52263072786)重试后 Windows 通过、Mac 无运行器，未生成安装包。独立工作流合入后另验双端产物、Windows 补包、校验和、首次安装、麦克风、钥匙串、卸载后资料保留、正式签名和公证。
- [x] 2026-12-28 [WebView 独立实验](experiments/webview-bridge/README.md)：macOS 合成 PNG、空 Blob、拒绝交付、内存分区及主题切换通过。主程序附件接收另见[阶段 8](#webview-发行前验收)。
- [x] 2026-12-28 [D011 修订](DECISIONS.md#d011)：应用和处理器共用客户端个人设置表单；WebView 只用于应用业务页，列入阶段 8。
- [x] [自动处理](ARCHITECTURE.md#处理器授权方案)：账号级开关、单独确认扩权、处理器离线撤销，应用不能代改配置或授权。[单测](tests/unit/processors.test.ts)验证角色、版本、回执和会话变化。
- [x] 2026-12-28 macOS arm64 / Electron 45.8.2 干净副本通过 561 项单测和 25 条合成窗口流程，包括[授权前配置、冲突保留输入、撤权保留设置](tests/e2e/apps.spec.ts)、[手动重试并核对回执和队列](tests/e2e/library.spec.ts)、统一设置及 IPC。[PR #18 双平台检查](https://github.com/eupho-project/eupho-desktop/actions/runs/52249219586)通过；真实处理器联调待验。
- [x] [日常定向验证](CONTRIBUTING.md#日常验证)：合并重复建库、草稿写入、依赖边界与窗口启动；正式交付和双平台 CI 保留全检。
- [x] [设置 → 外观](README.md#设置)可切换跟随系统、浅色与深色，由主进程在创建窗口前恢复本机选择。[窗口回归](tests/e2e/settings.spec.ts)覆盖键盘切换、重启、登录及恢复跟随系统；Windows 原生标题栏配色另验。
- [x] [Eupho 标识](src/ui/public/eupho.svg)用于登录页与侧栏；收起按钮独立放在侧栏右上角，品牌行位于窗口控制区下方，最小宽度保留简称。macOS Dock 和 Windows 窗口使用配套图标；开发窗口验收与发行包验收分开。
- [x] 2026-12-27 更名为 Eupho Desktop（Euphonium），仓库 `eupho-desktop`。保留旧版内部资料位置及安全存储身份，显式目录仍优先。旧钥匙串跨版本实机恢复另验。
- [x] Core 0.11.0 [应用设置](README.md#应用设置)：先设置后添加、类型校验、独立修订、恢复默认、冲突对照；[合成窗口](tests/e2e/apps.spec.ts)验证设置与授权分离、提交后超时只重读。
- [x] 2026-12-27 macOS 26.7.3 arm64 / Electron 45.8.2，独立配置连接[维护恢复后的 20002](https://github.com/eupho-project/eupho-server/issues/115#issuecomment-8112033939)。未启用每日记录统计，切换个人设置并读回、恢复原值再核对；未授予记录读取权限。新随手清单在空白日期新增两项、排序并保存一次，离开重开后顺序、内容、ID 一致，测试会话已退出。不涉及旧模块数据迁移或手机互读。

- [x] macOS 与 Windows 标题栏并入工作台；Windows 使用系统窗口按钮覆盖层，跟随系统主题。[布局回归](tests/e2e/layout.spec.ts)在 macOS 检查原生内容起点，并模拟 Windows 工具栏预留区。Windows 原生按钮、缩放、拖动和全屏切换另验。

- [x] [统一资料库](README.md#本机资料与账号资料)：登录后只显示当前账号的本机与云端文件，按需查看未关联文件。采集按登录身份保存，无位置选择。图标展示状态，上传管理区分本机全局与单项暂停，在线隐藏重连。合成回归覆盖[跨页合并与下载](tests/e2e/transfer.spec.ts)、[未关联文件转入](tests/e2e/library.spec.ts)和[离线重连](tests/e2e/identity.spec.ts)；真实跨设备与 Windows 待验。

- [x] [操作入口与状态提示](README.md#工作台导航)：空资料库直接新建或导入；按当前文件显示上传状态及进度入口。设置按用途命名，应用按声明生成新增按钮。保留录音、外发、上传及删除前的确认。

- [x] 桌面界面第一版：可折叠侧栏、账号菜单和[本机快速查找](src/ui/QuickFind.tsx)；[按日分栏与键盘选中](tests/e2e/library.spec.ts)、[录音电平与分段提示](tests/e2e/microphone.spec.ts)、[应用目录、月历与就地编辑](tests/e2e/apps.spec.ts)。以合成资料验收浅色、深色和最小窗口；列表摘要不含音频回放或编辑功能。新版 UI 的实机反馈和跨设备体验另验。
- [x] 依据会后方向重组[工作台](src/ui/Workspace.tsx)：资料按位置切换、采集独立、同步状态下沉、应用动态加入侧栏。删除独立服务器记录页和专属接口，不删除用户资料。
- [x] [主程序声明式应用](README.md#使用声明式应用)：`dev0-2` 模块发现、空权限添加、本人授权独立撤销、加密草稿和冲突恢复。`readonly_list` 的统计正文与授权流程仅在[合成窗口](tests/e2e/apps.spec.ts)验证，线上只验设置。
- [x] 2026-12-26 macOS 26.7.3 arm64，Electron 45.8.2，独立用户目录，在 [20002 / Core 0.9.0](https://github.com/eupho-project/eupho-server/issues/116#issuecomment-8064990988) 通过真实登录发现随手清单，零权限添加，空白日期新增两项、重排、保护本机草稿、保存一次、离开页面再打开，正文、顺序、条目 ID 一致，退出联调会话。未清理原件或文档。
- [x] [手机端报告](https://github.com/eupho-project/eupho-server/issues/116#issuecomment-8116851575)：在 Core 0.11.0 上，iPhone 与 macOS Desktop `17b479f` 的同账号、同日随手清单可双向读回。由手机端同学在两台设备上完成，不是当前 UI 分支复测。
- [ ] 跨端真机仍需验证条目 ID、同日并发修改冲突、撤权锁定、多账号隔离与系统密钥跨重启恢复。待授权后另验旧待传项与草稿的跨实例隔离，不自动迁移。20002、20003 均为测试环境。
- [x] [布局回归](tests/e2e/layout.spec.ts)覆盖访客模式、登录、最小 800×640 窗口、采集设置、传输和服务器上的原始数据，以及浅色与深色显示。
- [x] [设置对齐](https://github.com/eupho-project/eupho-desktop/pull/17#issuecomment-7978242909)：统一账号、本机读取、本地保存、接收方和这台电脑；[窗口回归](tests/e2e/settings.spec.ts)区分全局暂停与关闭自动上传，覆盖撤销编辑、快捷入口和换服确认。
- [x] 2026-12-21 [Staging 应用重启验收](https://github.com/eupho-project/eupho-server/issues/115#issuecomment-7905052155)：Desktop `c994a72` 与 Server `67e7841`，同账号前后独立下载的 5,777 字节合成文件、14 字段和回执一致，无补传。不涉及数据库重启或灾备恢复。
- [x] [EarRecorder #30 合成样本补验](https://github.com/eupho-project/EarRecorder/issues/30#issuecomment-7984969322)：手机端同学操作 iPhone 15 Build 184 与 macOS Desktop `dfd7b1a`。全部 45 页内目标唯一、14 字段与回执一致、下载逐字节相同，Desktop 只读。[技术验收通过](https://github.com/eupho-project/EarRecorder/issues/30#issuecomment-8016820040)，复用已有账号，不含专用账号隔离验收。
- [ ] 正式发行配置、首次安装、Windows 真实联调、真实设备及异常网络验收。界面就绪不等于可正式发布。

历史实验：[D010](DECISIONS.md#d010) 的 [Preview 0.2 模块](experiments/preview-02/README.md)已完成早期两应用[验证与反馈](https://github.com/eupho-project/eupho-server/issues/116#issuecomment-7979340620)。现在主程序按[联调类型快照](CONTRIBUTING.md#更新类型快照)和实际目录加载应用，旧日报不再是线上联调目标。

## 阶段 6.5 审计整改

- [x] [只读源、单件恢复隔离、操作互斥及旧日志结算](tests/unit/storage-recovery.test.ts)。
- [x] [下载发布前重验](tests/unit/remote.test.ts)、[回执中断](tests/unit/http.test.ts)、[维护期间登录锁定及重启](tests/e2e/identity.spec.ts)。
- [x] [访客录音原生关窗排空](tests/e2e/microphone.spec.ts)、[登录过期时的账号录音归属](tests/e2e/local-recording.spec.ts)、[连续帧和延迟封段](tests/unit/recorder.test.ts)。
- [x] [环境分类与原件解码](tests/unit/environment.test.ts)、[按件复核及授权策略](tests/unit/transfer-policy.test.ts)、[分层约束](tests/unit/boundaries.test.ts)。当前无生产绑定，未确认用途的服务不触发清理。
- [ ] 真实服务和设备验收另做；不以合成时钟、模拟回收或测试环境替代生产数据保障。正式构建的应用身份、安装和升级仍在阶段 7。

## 阶段 6 检查表

- [x] 6.1–6.3 [SQLite v5 持久任务](tests/unit/queue-store.test.ts)、[暂停取消、重试及账号隔离](tests/unit/queue.test.ts)。进度为本次已读取字节，恢复重发整份文件。
- [x] 6.4 独立授权并在首次保存时创建任务，不补发历史或本机未归属资料。
- [x] 6.5–6.6 [远端分页、详情、流式下载、取消及防覆盖](tests/unit/remote.test.ts)。
- [x] 6.7 [保留策略](tests/unit/retention.test.ts)：默认永久，7/30/90 天仅用于受信目标，阶段 6.5 收紧环境判定。只用合成替身验证，不在真实数据上执行清理测试。
- [x] 6.8 macOS HTTPS `normal`：合成 M4A 5,777 字节，首次 201 后注入回执丢失，重新核验后重试 200 与原回执一致；同 ID 改采集说明 409。重启客户端、登录、列表唯一、详情 14 字段一致，独立下载逐字节比对通过。
阶段 7 的真机和跨端验收独立跟踪；队列与清理策略的模拟验证不替代真实跨平台验收。

## 阶段 5 检查表

- [x] 5.1–5.3 内置采集器静态注册、启停、独立面板和分段配置。麦克风须用户确认后申请纯音频权限。
- [x] 5.4 SQLite v4 记录任务与分段关联，任务创建时固定空间。原件独立编号和校验，不扩展公共字段。
- [x] 5.5–5.6 外部 M4A 与麦克风 PCM16 WAV 共用原件提交入口，文件导入无需麦克风权限。录音中禁止切换目标，窗口隐藏或输入中断停止，不自动上传。
- [x] 5.7 [宿主](tests/unit/capture.test.ts)、[封段](tests/unit/recorder.test.ts)、[共享存储](tests/unit/artifacts.test.ts)、[模拟窗口](tests/e2e/microphone.spec.ts)覆盖合成数据路径。未进行物理设备、真实权限弹窗、长时间实录和公网 WAV 验收。

手机端对齐：[EarRecorder #27 样例复核](https://github.com/eupho-project/EarRecorder/pull/27#issuecomment-7837383195)。手机采用 AAC/M4A，Desktop 首期流式保存 WAV；均为 `audio`，不要求跨端重编码。

## 阶段 4 检查表

- [x] 4.1–4.2 M4A 首次导入统一入口、未登录本机资料、SQLite v3 空间隔离。
- [x] 4.3 原生确认后转入账号并手动上传，失败保留目标空间内的待传意图，不自动重发。
- [x] 4.4–4.5 两个空间独立搜索筛选、查看 14 字段详情和修改展示名。
- [x] 4.6 主动移入回收站、取消与失败保护。无远程删除和自动清理。
- [x] 4.7 [合成故障场景](tests/unit/library.test.ts)与[模拟窗口回归](tests/e2e/library.spec.ts)，不等于真实回收站、断电或公网联调。

并行架构事项：[方案 C](DECISIONS.md#d009) 已获[服务端认可](https://github.com/eupho-project/eupho-server/issues/114#issuecomment-7843484573)，仍只有 HTTPS 可用。接入 EarLink 前另行核对通道契约和 SDK。

## 阶段 3 检查表

- [x] 3.1 HTTPS 目标发现、显式确认、实例身份绑定及 `dev0-1` 精确协商。
- [x] 3.2 客户端注册、确认密码、密码登录与用户复核。注册不自动登录。
- [x] 3.3–3.4 用户选择记住登录后保存一份加密会话，重开核验恢复。不可用时仅内存登录。
- [x] 3.5–3.6 离线限时访问、联网复核、失效锁定、远端退出和确认仅本地退出；账号与实例切换不改投资料。
- [x] 3.7 合成测试覆盖注册、跨重启恢复、离线、撤销、过期、切换账号与上传回归。真实实例重复联调与人工平台验收另记 [Desktop #17](https://github.com/eupho-project/eupho-desktop/pull/17)。

待讨论但不进入首版：多账号凭据保存、快速切换、跨账号后台任务和独立生物识别解锁。

## 阶段 2 检查表

- [x] 2.1–2.2 账号空间、原件、物理副本及回执分表；SQLite v0 → v1 事务迁移与回滚。传输任务在阶段 6 引入。
- [x] 2.3 导入空间预检、写满处理、中断恢复、上传前校验；主动检查隔离异常副本并统计未登记文件，原件恢复后可复核。
- [x] 2.4 安装身份独立管理；正常升级不变，已有库身份缺失或损坏拒绝启动。
- [x] 2.5 分离全局、实例、账号和采集器设置；阶段 3 接入实例选择。
- [x] 2.6 系统安全存储适配器；不可用时禁止明文降级。阶段 3 接入单账号快照。
- [x] 2.7–2.8 本地白名单诊断与结构化错误码，界面不依靠错误文本判断流程。
- [x] 2.9 集成回归：v0/v1 → v2、隔离、故障恢复、模块边界及双平台模拟登录、检查与上传测试。

验证入口：[迁移](tests/unit/migration.test.ts)、[副本](tests/unit/copies.test.ts)、[配置](tests/unit/settings.test.ts)、[凭据](tests/unit/credentials.test.ts)、[诊断](tests/unit/diagnostics.test.ts)、[模拟登录上传](tests/e2e/window.spec.ts)。合成故障不等同于真实断电或填满磁盘。各轮平台结果记录在 [Desktop #17](https://github.com/eupho-project/eupho-desktop/pull/17)。

每轮同步更新实际完成项、验证证据和遗留限制。数据库升级针对重写分支自身的历史版本，不接管重写前的应用数据；旧版迁移单独见 [EAR #113](https://github.com/eupho-project/eupho-server/issues/113)。
