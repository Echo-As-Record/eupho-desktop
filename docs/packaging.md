# Eupho Desktop 内测包

`0.2.0-beta.1` 仅供内部验收。**主程序接入 WebView 并通过[发行前验收](../ROADMAP.md#webview-发行前验收)前，不打发行标签、不发布 Release（包括 Pre-release）。** 打包不改变[联调目标、资料目录或自动清理策略](../src/shell/main/environment.ts)，不提供正式签名、公证或自动更新。只用合成资料和专用测试账号。

## 触发与取包

[Desktop Windows](../.github/workflows/desktop.yml) 和 [Desktop macOS](../.github/workflows/desktop-macos.yml) 独立执行 `npm ci` 和 `npm run check`。**Windows 出包只等 Windows 检查。** 仅当 `push` 到 `refs/heads/main`（包括合并后推送）且 `verify_windows` 成功，`package` 才会在 Windows x64 上检出同一 SHA、构建并上传 EXE 和校验和。PR、`dev`、其他分支、标签和 `workflow_dispatch` 不打包；普通 `npm run build` 仍只编译。

macOS 云端检查排队、失败或取消时，单独跟进该工作流，不影响 Windows 构建、下载或重跑。Mac 安装包只在本地生成。

### macOS arm64：在本机独立目录打包

先核对目标 `main` 推送的完整 SHA。使用 Apple Silicon、Node 24 或 26，从仓库根目录执行，在独立工作目录中通过本机全检后打包：

```sh
set -e
git fetch origin main
sha=$(git rev-parse refs/remotes/origin/main)
echo "$sha"  # 与目标 main 推送的 SHA 一致才继续
git worktree add --detach "../eupho-mac-$sha" "$sha"
cd "../eupho-mac-$sha"
npm ci
npm run check
CSC_IDENTITY_AUTO_DISCOVERY=false node scripts/package-desktop.mjs
(cd "release/$sha" && shasum -a 256 -c SHA256SUMS)
```

全检已包含编译，不必再构建。Mac 脚本拒绝 GitHub Actions、非 `origin/main` 提交、不干净的工作区和已存在的同 SHA 输出目录。该检查依据本机远端跟踪引用，不代替人工核对云端结果。保留该工作目录的 `release/<SHA>/` 中的 DMG、ZIP 和 `SHA256SUMS`；如构建中断，先检查并另存残留文件再决定是否重建。脚本不自动上传或发布。

### 运行器不足或任务失败时

1. Windows 缺包时，在 **Desktop Windows** 打开原 `main` **push** 的运行页，核对 SHA。优先选 **Re-run failed jobs**；被取消的任务若没有该选项，选 **Re-run all jobs**。不要用 **Run workflow**，它会创建独立手动检查。
2. 重跑沿用原事件、运行 ID 和提交。Windows 打包任务在检出代码前按本次运行 ID 查询带平台和完整 SHA 的产物，只补缺失的 Windows 包，不生成 Mac 包。重跑全部任务仍会占用检查和查询所需的运行器。
3. 仅当查询明确返回无匹配产物时补包。已上传且未过期、非空的同名产物直接复用；如果查询失败、同名结果异常或显示已过期，任务会报错并停止，留待人工核对，不覆盖已有文件。复用判断仅检查元数据，下载后仍须核对校验和。

重跑使用原提交的工作流；旧运行仍可能等待 Mac 检查并触发云端 Mac 打包。独立构建从包含本修订的 `main` 推送开始生效。

### 下载与校验

Windows 从目标提交的 **Desktop Windows** 运行页核对 `verify (windows-latest)`、`package` 结果与 SHA，下载 artifact 并解开外层压缩包；Mac 直接使用本地文件。两端一起验收时核对完整 SHA 一致。

| 来源 | 内含文件（另附各自的 `SHA256SUMS`） |
| --- | --- |
| Mac 本地 `release/<SHA>/` | `Eupho-Desktop-0.2.0-beta.1-macos-arm64.zip`、同名 `.dmg` |
| `Eupho-Desktop-windows-x64-<SHA>` | `Eupho-Desktop-0.2.0-beta.1-windows-x64.exe`（NSIS 安装程序） |

在各自解压目录核验，校验对象是内层文件，不是 Actions 外层包：

- macOS：`shasum -a 256 -c SHA256SUMS`，两项均应为 `OK`。
- Windows PowerShell：`Get-FileHash -Algorithm SHA256 .\*.exe`，将文件名及完整摘要与 `Get-Content .\SHA256SUMS` 的对应行逐一核对（十六进制不区分大小写）。

不一致或缺件时停止安装。校验和不能代替来源验证或代码签名。工作流只读仓库内容，打包任务另有 `actions: read` 用于查询本次运行的产物，不创建标签、草稿或 Release。正式发布前另行审核，按 SHA 留存并复用已验收的文件和校验和，注意 Actions 的保留期限。

## 构建与待验收项

[打包脚本](../scripts/package-desktop.mjs) 由 [npm 脚本](../package.json) 在编译后调用，只接受原生 macOS arm64 或 Windows x64。使用[锁文件](../package-lock.json)指定的 Electron 和 electron-builder；需要能下载对应运行时与平台工具。应用内容取自 `dist`、包元数据和运行依赖，打包到 ASAR。`release` 下的未封装目录、调试配置和增量更新文件不上传。版本号取自 npm 包，macOS 的两个数字版本字段使用去掉预发布后缀的版本号，不能据此区分同版不同提交。

- macOS 使用现有 [Dock 图标](../src/ui/public/eupho-dock.png)、ad hoc 签名和麦克风用途说明，未使用 Developer ID，未公证。Windows 使用现有 [ICO](../src/ui/public/eupho.ico)，CI 不注入签名证书。遇到 Gatekeeper 或 SmartScreen 拦截应记录现象，不关闭系统保护。
- 两平台沿用 `org.echoasrecord.ear-desktop`。同一安装身份可能导致 NSIS 升级或替换旧安装；更名也不隔离已有 `EAR Desktop` 资料与安全存储。优先在隔离系统或虚拟机中验收，先退出程序并按[交付说明](../CONTRIBUTING.md#交付)完整备份。独立 `--user-data-dir` 隔离客户端配置，不隔离安装程序。不要让旧程序读取新库。
- 首次 Release 不要求旧版本升级或迁移验证。记录 Actions 运行、SHA、平台与摘要；分别验证首次安装、启动、图标、合成数据重启恢复、系统麦克风权限拒绝和允许、卸载后的资料保留。开发窗口测试和静态验证不等于安装包验收。
