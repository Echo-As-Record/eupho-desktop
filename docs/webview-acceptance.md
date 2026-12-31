# WebView 首发验收单

以下清单用于[阶段 8](../ROADMAP.md#webview-发行前验收)发行前验收。模拟 HTTP、开发窗口、真 Core 和安装包结果分列，跳过不计通过。文末[真实联调记录](#20003-真实联调记录)只覆盖部分步骤，不代表整项通过。

## 准备与停止条件

- [ ] 另行取得测试实例、账号、服务端应用变更与设备测试授权。使用全新的隔离系统或虚拟机和用户目录。**首次启动前**将测试网络限制到获准的 HTTPS 实例。内测默认 20003，实例 ID `01a2bb3b-4fa4-735d-83b4-02adec96074a`。不访问或修改 20002，不复用日常配置、登录、草稿或队列。关闭自动上传及清理。
- [ ] 记录日期、验收人、系统版本与架构、Desktop 完整 SHA、Electron 版本、Core 实际部署 SHA 和各应用的版本、`app_revision`、`policy_revision`。基线为 [Core dev0-3](https://github.com/eupho-project/eupho-server/blob/f65656a626abd845ccbb9db13959362b038b85dc/API-Standard.md) 与 [T01–T11](https://github.com/eupho-project/eupho-server/blob/f65656a626abd845ccbb9db13959362b038b85dc/docs/proposals/webview.md#验收清单与待决项)，合入不等于部署。核对匿名 `/info` 的实例 ID、`normal`、`dev0-3` 与管理员提供的目标一致，并确认该地址和实例 ID 匹配[构建指定来源](../src/shell/main/environment.ts)。准备两个专用账号，各用可区分、跨日期且足够分页的合成记录。
- [ ] 核对 Runtime 1.0、实际下载字节数和完整 SHA-256 与当前目录一致。下表是[空模板](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8147498204)、[Records #2](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8152746387)和 [#4](https://github.com/eupho-project/eupho-records/pull/4) 的回归样例，不是产品白名单或部署清单。

| App 3.0 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `example.blank.main` | 300 | `f023263ce643a3669c8f9fb2c3c85a433715618ca2690be1cf566617d03701d0` |
| `eupho.records.main` #2 | 22568 | `e7a53d78e33235a4c8807f04e36e8ce150126bdbf7938b17cd363e193a4b8550` |
| `eupho.records.main` #4 | 16979 | `fed3142bb9914881f61681f99ca554dfa24e58cb7a384eb2f8931cee126af9ea` |
| `eupho.essentials.records` [#3](https://github.com/eupho-project/eupho-essentials/pull/3) | 830042 | `18b8ff70028ade2c04259ce77114813b6d8bd0403236a6f03133eccb541fc87a` |
| `eupho.essentials.processing` #3 | 30272 | `0b40b107e431d16e17763a5e665fb7dd91a23c53f05ff8b721a31147197c82a3` |

发现非测试资料、目标或摘要不符、权限扩大、跨账号可见、请求意外重放时立即停测。保留原件、草稿、待传任务和未确认回执，先核对状态，不删库、不改投、不重复提交。只记录脱敏状态、计数和摘要，不附凭据、正文或用户目录。

## 独立 Core 与主程序

- [ ] **[W6、T07、T09 补充要求](https://github.com/eupho-project/eupho-server/pull/170)**：交叉验证系统与宿主深浅色。首屏和主题事件时核对变量、根配色与媒体查询，切换保留已加载内容和展开状态。宽 320px、正文 26px 下核对时间、星期、类型标签对比度和横向溢出。附件分别验证释放对象 URL 的调用、撤权或切号清屏、丢弃迟到结果，不以缓存图片能否重显判断释放。
- [ ] **T09 内嵌交互**：从目录和侧栏打开应用，确认不另开窗口、无常驻宿主应用顶栏。调整窗口、收起侧栏，检查系统窗口按钮、侧栏和底部提示不受遮挡。分别点击「···」和按 `F6` 核对应用身份、权限入口及退出操作。打开并关闭搜索、设置、账号菜单和权限面板，核对焦点、页面状态和未保存内容。重新加载或切换应用时取消离开，再确认离开；检查加载失败、无响应和崩溃后的恢复。
- [ ] **Essentials 迁移**：用兼容 Context 3.3 的 Core 和[新模块](https://github.com/eupho-project/eupho-essentials/tree/312351792286cecbcff954c0f87cfad8defdb976)分别确认授权；旧模块即便 ZIP 相同也不能自动继承授权或临时存储。使用合成对话验证 Markdown、公式、查看原文及离线字体。区分旧包实测和新包验收。
- [ ] **T01–T05**：先只安装空模板，启用并打开。确认只到 `ready()`，无业务调用和数据授权。再安装 Records，拒绝授权时零业务请求；从桌面主动批准 `records.read` 后重新打开，验证倒序、翻页、按日和刷新，不授予原件权限。撤权、退出、换号后旧页面关闭，另一账号看不到前一账号数据。
- [ ] **T03–T06 通用宿主**：在同一 Desktop 构建下，从受信实例启用此前未内置的兼容应用，核对公开方法可调用，未导出或未授权方法零转发。更新应用后手动重开，确认新页面生效、新增权限不自动获批。另用模拟自定义实例确认同一包不能下载执行或扩权。
- [ ] **T05 取消与撤权**：分别取消移除、授权、撤权，确认原页面和内容保留。再让在线目录暂不可用，个人授权列表仍可读取；从第二会话撤权或改变同 ID 外发范围的目标，刷新后应关闭旧页面。
- [ ] **T06、T10**：在独立环境更新、卸载再重装同 ID 应用，另从第二会话撤权。每步刷新目录或触发调用，确认发现变化时旧页面和在途交付失效，重开重新校验，不继承临时存储。检查不兼容的桌面入口不回退、未准入的包不能启动。核对系统网络与权限记录，区分宿主访问 Core 和页面直连；记录 WebRTC、设备、子帧、凭据隔离的实际观察范围。
- [ ] **T07、T08、T11**：上表样例没有附件或写入方法。用[独立合成入口](../CONTRIBUTING.md#主程序-webview-回归)在目标系统复验；真实端到端另需经审核的专用测试应用和隔离联调入口，缺少时标未测，不能改产品准入。核对完整 Blob、截断与错摘要拒收、关闭页面取消、发送零转发、乱序不串页、断线后结果未知且不重放，`202` 不算完成。
- [ ] **资料回归**：用[合成音频](../tests/fixtures/ear-synthetic.m4a)手动导入、上传、查详情并下载到新位置，对照 ID、大小、SHA-256。应用目录不可用时复验资料库，切号后不展示或改投原队列。

## Windows x64 实机与安装包

- [ ] 记录 `main` 原 push 的 Actions 运行、SHA、Windows 检查与打包结果，按[下载与校验](packaging.md#下载与校验)核对 EXE 文件名和 SHA-256。Windows 打包不等待 Mac；若两端都发行，另记同 SHA 的 Mac 本地包和实测结果。校验失败或系统拦截时停止，不关闭保护。
- [ ] 首次安装、图标、启动、重启、安全存储、退出登录和卸载后合成资料保留。用安装版复验上面的 Core 流程；在授权环境以[虚拟合成输入](../CONTRIBUTING.md#录音验证与异常暂存)验证麦克风拒绝、允许及关闭收尾。
- [ ] **T09**：核对深浅主题、高 DPI、大字、中文输入法候选、`Alt + ←`、缩放与复位。需要编辑或故障页面的测试单独标注入口，核对原生确认、取消保留、正常退出、卡死强退和重开，不把强退当作已保存。
- [ ] 按候选 SHA 汇总未测项、异常和复测记录，交非作者审核。构建成功不是发行批准；签名、正式目标和发布决定另行确认。

## 20003 真实联调记录

### Essentials 双应用与无常驻顶栏

2026-12-31，Desktop [`bcfecf3`](https://github.com/eupho-project/eupho-desktop/commit/bcfecf3132a26f61a767707b2e076616d950c053)，macOS 26.7.3 arm64、Electron 45.8.2 开发构建。全新隔离用户目录和普通测试账号，不记住登录，初始原件、传输任务和个人应用授权为空，自动上传和清理关闭。自动化操作工作台和真实应用页面，原生确认由脚本代答。仅访问 20003，实例 ID 匹配，`normal`、Core 0.20.0、`dev0-3`，后端部署 SHA 未核实。

目录有 11 项权限定义及以下两个应用，均为 0.1.0、Runtime 1.0。Records 五次、Processing 三次实际下载的长度及 SHA-256 均与目录和[上表](#准备与停止条件)的 [Essentials #3 固定源码](https://github.com/eupho-project/eupho-essentials/tree/312351792286cecbcff954c0f87cfad8defdb976)独立复算值相符。

| 模块 | `app_revision` | 初始 `policy_revision` |
| --- | --- | --- |
| `eupho.essentials.records` | `5a890e22d51e9e5b5b2eccaa3dd8d7129049b88bb914d1bff46f0d31c3e861a1` | `3c28ccce31c9fccb99856263ec62160712ab85bd1de2cd78caafb8c9f7f2ffd1` |
| `eupho.essentials.processing` | `65e714ce26951d8c180359d0bea318b9d9cbc4ae22cd3e081b7c025f88719426` | `be653fac5faa9c37ba52e129a266ae5360d0b673bbd941811fe0f51e0acd5e64` |

- 两应用零权限添加。未授权时本地拒绝，零业务转发。业务页没有常驻宿主顶栏，占位区从 `y=0` 开始。收起侧栏后菜单显示相应完整 ID，原生视图隐藏，`Esc` 恢复。展开侧栏后从菜单进入「详情与权限」。
- Records 首次取消未写入，页面保留。只批准 `records.read` 后关页，不重放。重开、查类别、选今天、刷新应用信息与权限、重新加载。目录刷新保留页面，重新加载关闭旧页、重新下载。含后续重开共四次 `browse`、四次 `histogram` 和一次 `record_types`，全部 200；空账号无记录和类别，每次分布返回 1440 个分钟桶、合计零条。
- 侧栏切换至 Processing，只批准 `processing.read`。查看在线处理器、切换排序、刷新，三次 `tasks` 均 200、零条，两次 `processors` 均 200、各五项。`source` 未获原件元数据权限，仍在本地拒绝。撤回 Processing 后重开 Records 仍能读取，再撤回 Records。两应用各自撤权后旧页关闭，重开均不转发业务调用。
- 移除两项个人授权均为 204，复查列表为空，远端退出 204。账号留在测试服，未上传原件、创建任务或修改部署。旧授权隔离、非空公式及任务只做了[合成回归](../tests/e2e/essentials.spec.ts)，未在真实账号验证；非空分页、原生弹窗人工操作、Windows 实机及安装包仍待验。

### Processing 动态只读授权

2026-12-30，Desktop [`db0dbf1`](https://github.com/eupho-project/eupho-desktop/commit/db0dbf1059561f4b26a0f5cbc67ec86ae7d8e763)，macOS 26.7.3 arm64、Electron 45.8.2 开发构建。全新隔离用户目录和普通测试账号，不记住登录，初始个人应用授权、原件及传输任务均为空，自动上传和清理关闭。自动化操作真实工作台和内嵌页面，系统确认由脚本代答。仅访问 20003，实例 ID 匹配，`normal`、Core 0.19.0、`dev0-3`，部署 SHA 未核实。

- `eupho.processing.main` 0.1.0，`app_revision` 为 `483e2af9714ac473845d7b53cf2579f10826413a9941a6352e85f237bca9a2c8`，初始 `policy_revision` 为 `8076a5416aea6f1d72f9054970167666dd3b11bc574efc65eb9c54c43efbd2f2`。Runtime 1.0，三次下载均为 30,272 字节，SHA-256 `0b40b107e431d16e17763a5e665fb7dd91a23c53f05ff8b721a31147197c82a3`，与目录及[固定源码](https://github.com/eupho-project/eupho-processing/tree/0edee84fef71d43a2a0311b7b90d5af2074fd068/web)独立复算结果一致。
- Core 字典共 11 项。详情展示该应用申请的 `processing.read` 和 `raw_data.read_metadata`，与 Core 说明一致。零权限添加后打开，任务、处理器与来源查询均被本地拒绝，零业务请求。首次取消没有新写入，原页面保留。核对动态说明与敏感读取提示后仅批准 `processing.read`，旧页关闭，未自动重发请求。
- 重开、查看在线处理器、切换排序和手动刷新：三次 `tasks` 均为 200、零条，两次 `processors` 均为 200、各四项；`source` 仍在本地拒绝。撤权后旧页关闭，复查权限为空，重开后任务与处理器查询再次被本地拒绝。移除授权和远端退出均为 204，复查个人授权列表为空。
- 普通测试账号留在测试服，未创建任务、上传文件或变更全服部署。未验证非空任务详情、获准后读取来源、写权限、真实并发撤权、原生弹窗操作及 Windows 实机。

### 动态权限字典与 Records #11

2026-12-30，Desktop [`d27a4a9`](https://github.com/eupho-project/eupho-desktop/commit/d27a4a97af2ebdbb981574205ed823c80eafc4b4)，macOS 26.7.3 arm64、Electron 45.8.2 开发构建。全新隔离用户目录及普通测试账号，不记住登录，自动上传与清理关闭。自动化操作真实工作台和内嵌页面，原生确认由脚本代答。仅访问 20003，实例 ID 匹配，`normal`、Core 0.19.0、`dev0-3`，部署 SHA 未核实。

- 初始原件和个人应用授权均为空。目录有 Records 和 Processing，Core 字典有 11 项。Records 0.1.0 的 `app_revision` 为 `53f9f54a92b72632e7db5015f8ea5278200f5e42c5b6898eb4788b6d3f37bd5b`，初始 `policy_revision` 为 `a31a67f4453b308bbdee367e350032dfadf4a22c092d2917e778438d216076f3`。仅申请 `records.read`，导出 `browse` 和 `record_types`。
- 从 [Records #11 合并提交](https://github.com/eupho-project/eupho-records/tree/da1706baf6e59067884da0f1f0d0ab267cf56ecf/web)按归档规则独立复算：54,532 字节，SHA-256 `d710a50e86318f9c8b398751a3ca4aa423d138229f24e5e2993f303254107f06`。Runtime 1.0，三次实下载均与目录和复算结果一致。仅确认前端内容相同，不推断后端部署提交。
- 零权限添加后打开，`browse` 本地拒绝、零业务请求。详情只展示该应用申请的一项权限；界面与系统确认内容均核对 Core 说明和敏感读取提示。取消后无新增写入，页面保留；确认后仅授予 `records.read`，旧页关闭。重开后首次查询、类别、今天、刷新共三次 `browse` 和一次 `record_types`，均返回 200，空列表及空类别提示正确。
- 撤权后关页，复查权限为空；重开后 `record_types` 本地拒绝，未新增业务请求。移除个人授权和退出均为 204，复查授权列表为空。测试账号留在测试服，未上传文件或修改全服部署。未验证非空记录、向上翻页、分钟定位、Processing 实际授权、新增写权限、真实并发撤权、原生弹窗操作及 Windows 实机。

### 通用宿主与 Records #4

2026-12-29，Desktop `6d8e8b374babc309e77d1446abdbf48365b1aeb3`，macOS 26.7.3 arm64，Electron 45.8.2 开发构建。使用全新隔离目录，自动化通过 Desktop 桥接接口与真实内嵌视图操作，业务请求仅发往 20003，原生确认由脚本代答。实例 ID 与构建配置一致，Core 0.17.0、`normal`、`dev0-3`，部署 SHA 未核实。

- 新普通测试账号注册 201、登录 200，不记住登录。初始原件与个人应用授权均为空，自动上传和清理关闭。该账号目录只见 `eupho.records.main`，版本仍为 0.1.0，入口 `default`，Runtime 1.0。`app_revision` 为 `56326f44bc28b19505299dc0b8c95e1ce1c59086e11847d13fa34ca0b30cdc14`，初始 `policy_revision` 为 `d34d07df359f8a91ae5b0d7e353eb503b463892a536a4d9b164ecbbd235bcd7b`。三次下载均为 16979 字节，SHA-256 均与上表 Records #4 一致。
- 零权限添加后打开，`browse` 本地拒绝，业务请求为零。取消授权保留页面；仅确认 `records.read` 后旧页关闭。重开显示空列表，首次查询、打开「显示基础记录」、选择「今天」和直接通过页面 Bridge 复查共四次请求，均返回 200、零条、无下一页。基础记录开关与按日查询均观察到 `base: true`。
- 撤回授权后旧页关闭，重读目录确认权限清空；重开再请求 `browse` 仍被本地拒绝。移除个人应用授权 204，复查授权列表为空，远端退出 204。测试账号留在测试服，未上传文件、未修改全服安装。未验证非空列表、分页、第二款在线应用、服务端在线换包、原生确认框或 Windows。

### 改造前的 Records #2

2026-12-29，Desktop `d2a27c5a2e5410c076d19a9b6dc1a7ae697775ef`，macOS 26.7.3 arm64，Electron 45.8.2 开发构建。自动化通过 Desktop 桥接接口和内嵌视图操作，限制业务请求到 20003，文件选择和授权确认由脚本代答。两个全新用户目录，不是独立虚拟机或安装包人工验收。实际 Core 0.17.0、`normal`、`dev0-3`，部署 SHA 未核实。

- 两轮各注册一个普通账号（201），登录及 `/users/me` 复核（200），不记住登录，初始原件列表为空，自动上传与清理关闭。每轮手动上传一份[合成 M4A](../tests/fixtures/ear-synthetic.m4a)（一次 PUT，201），核对回执、列表、详情及 14 个采集字段。下载到新位置逐字节一致，5777 字节，SHA-256 `7e4b0a576a35720434090ecd7534a090ec0b6d168bd4d34c804d0ec76247a6e2`，队列为空。
- Records 0.1.0，`default`，`app_revision` 为 `b2c5843c2d2258a89e416374b1293ecc19152226051749b2826a8a9d389022e1`。两轮初始 `policy_revision` 分别为 `e0f2185ad86755088a2e83fcd996ae3d03a02d0c56d7cfb58dcc5cab4373952b`、`2407f63c0ad0828257528b2546ad206f44b7ad76080d44f09ded107e76ecd69c`。目录及实际下载均匹配上表 Records #2。添加到账号后未授权打开，显示无权读取，业务请求为零；仅授权 `records.read` 后重新打开。
- 首轮在上传后首次查询，返回 1 条，因预期空列表而停止，未核实该条内容。核对 [Core 首次收件生成基础记录的规则](https://github.com/eupho-project/eupho-server/blob/4ed92fbac3ea751073765b8c63a27d25fbc8bb9c/src/eupho_core/records/base.py#L12-L36)后，第二轮先确认 `browse` 和页面均为空，再上传并刷新。新增 1 条 `base`，起止时间匹配，页面显示符合基础记录规则。查询前一天 0 条、采集当天 1 条，当天刷新仍为同一条，无下一页。未验证多条倒序、翻页或转写。
- 两轮均撤权并复查个人授权为空，旧视图关闭，远端退出返回 204。账号和合成资料留在测试服。未改全服应用，未验证空模板、同一配置切号、跨实例旧资料、系统原生确认或 Windows。
