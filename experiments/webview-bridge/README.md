# Desktop · WebView 二进制交付实验

2026-12-28，参照 [Server #161](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8145964479)、[Phone 模拟器实验](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8146492177) 和 [#167 固定评审稿](https://github.com/eupho-project/eupho-server/blob/668d6e98fe9ac860019c8ffa754cc8d497d7833d/docs/proposals/webview.md)。合入的是提案，不是上线通知。**此目录不参与主程序启动、编译或打包**，不安装第三方应用，不调用真实 Core，不代表完整 W1–W6 验收。

首发不要求旧版兼容。[主程序 WebView](../../ARCHITECTURE.md#webview-应用宿主)使用 `dev0-3`，进度见[发行前验收](../../ROADMAP.md#webview-发行前验收)。独立实验的 10 MiB 样本不是 [#168](https://github.com/eupho-project/eupho-server/issues/161#issuecomment-8147498204) 的 10,000,000 字节业务上限。

## 独立运行

在仓库根目录使用已有锁定依赖（首次 `npm ci`），macOS 终端：

```sh
set -e
node_modules/.bin/tsc --ignoreConfig --target ES2022 --module commonjs --strict --skipLibCheck --outDir .cache/bridge experiments/webview-bridge/preload.ts
profile=$(mktemp -d "$PWD/.cache/bridge-profile.XXXXXXXX")
env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron --user-data-dir="$profile" experiments/webview-bridge/main.mjs
```

实验只使用临时用户目录和固定合成输入；失败退出码非零。测试界面为隐藏的独立 `BrowserWindow`，不是主程序内嵌视图，也不是 Electron `<webview>` 标签。

## W4–W6 实测结果

环境：macOS 26.7.3 arm64，Electron 45.8.2，Chromium 156.0.8078.159。只测本机；Windows、手机、真实网络和服务器端 Pipe 不在范围内。

- **接收**：[宿主](main.mjs)还原固定 PNG，通过 [沙箱 preload](preload.ts) 交给主页面一个专用 `MessagePort`，二进制实际经 `MessageChannelMain` 传输。宿主校验大小和摘要，[Bridge](bridge.js) 在页面世界构造 Blob，[测试页](page.js) 只调用 `eupho.call('thumbnail', …, {responseType:'blob'})`。得到真正的 `image/png` Blob，69 字节，SHA-256 `d69816b759d930c3649c23f4afb813a57049f05cdc0687f06263b937539ad4ff`。插入图片、解码为 1×1、释放对象 URL 后再次加载失败。空 Blob 与缺少结果分开处理。
- **拒绝交付**：合成截断、超限、错摘要、取消、超时以及模拟切号时在途结果均未交给页面。旧通道不再接受后续业务操作。传入 `body` 在转发前拒绝。未实现双向流、标准化错误对象、真实切号或跨进程文件暂存。
- **内存**：单次 10 MiB 合成二进制接收并在页面验摘要，`app.getAppMetrics()` 每 5 ms 采样所有 Electron 进程工作集之和，基线 389632 KiB、观测峰值 451632 KiB、增量 62000 KiB（约 60.5 MiB）。包括测试页 `arrayBuffer()` 与散列开销，可能重复统计共享内存、漏采瞬时峰值。消息结构化克隆、Blob 快照和验摘要的读回都涉及数据副本，未测得引擎内部精确复制次数。建议首轮单次最多 10 MiB、一次一份，**不是协议限额**；下一步与 Phone 建议的一次性同源地址对照，不直接比较两端不同口径的峰值。
- **隔离**：启用沙箱、上下文隔离、禁 Node，页面未见 `require`、`process`、`ear` 或 `ipcRenderer`。同一来源、同一套资源换实例、用户或模块的内存分区后，均读不到先前的 localStorage 键和 IndexedDB 库。仅声明 `temporary`，未验跨重启持久化、重装和升级。固定本地资源白名单、CSP、拒绝设备权限、下载和外部导航不等于能阻断任意恶意脚本或 WebRTC；未做完整 T10 验收。
- **主题**：[候选变量映射](theme.css)采用 #167 的 `--eupho-color-*`、字体和尺寸名称，首段应用脚本读到浅色背景；深色切换时 `themechange` 处理函数读到新颜色，无页面重载。建议由宿主处理系统返回和强退，不保证回收前能通知页面；`setDirty`、返回事件及崩溃恢复尚未实测。

本实验的 `ping` 和 `thumbnail` 仅用于合成测试，不是 Records 的导出或应用协议要求。正式窗口的空模板和 Records 回归见[开发说明](../../CONTRIBUTING.md#主程序-webview-回归)。
