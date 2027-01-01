# BA-3D-Brawl · demo5.0

Windows 独立游戏包。下载并完整解压，或克隆本仓库。双击 **demo.cmd**，保持命令窗口开启。无需安装 Node.js 或下载素材。使用支持 WebGL 2 的新版 Edge 或 Chrome。如果浏览器没有自动打开，请复制命令窗口中的游戏地址。关闭命令窗口即可停止服务。

在大厅选择 PVE 可单人挑战副本，或带两名 AI 队友出战。按 R 换弹，T 切换辅助瞄准，Esc 暂停后可重开副本。

数值控制台随游戏提供。保存时更新根目录的 training-settings.json，恢复默认值使用 web/default-settings.json。两份文件均纳入 Git。

## 手动更新

关闭游戏服务窗口，双击 **update.cmd**。程序显示本地和 GitHub 的最新提交时间（按本机时区）与版本号。如果 GitHub 的 `main` 在本地版本上有新提交，就自动更新。判断依据是 Git 提交历史，文件时间和电脑时钟不会影响结果。只想检查版本时，在项目目录运行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\update.ps1 -CheckOnly`。

**[下载 ZIP](https://github.com/Jiayu-Chem/BA-3D-Brawl/archive/refs/heads/main.zip) 解压版**使用 Windows 自带的 PowerShell，无需 Git 或 GitHub 账号。请完整解压到可写目录。旧版用户可从新 ZIP 中单独复制 `update.cmd` 和 `update.ps1` 到旧游戏根目录，再双击更新。请勿把新版的 `zip-version.txt` 复制到旧版。

- ZIP 版通过 GitHub 获取文件清单，只下载新增或变化的文件，校验后再替换。旧文件保存在 `.update-backups`，确认游戏正常后可自行清理。需要能访问 `api.github.com` 和 `raw.githubusercontent.com`。
- 有版本记录时，更新会保留自定义的 `training-settings.json`。其他游戏文件如有本地修改且与新版不同，更新会停止。没有版本记录时，首次运行会逐个比对文件，保留现有配置，并备份、替换其他同名但内容不同的文件。
- **Git 克隆版**仍使用 [Git for Windows](https://gitforwindows.org/)。有已跟踪的本地修改（包括控制台保存的配置）时，程序会列出文件并停止。请先备份并处理这些改动。两个版本都不会自动合并分叉的提交历史。

## Tailscale 和局域网联机

1. 每台电脑使用同一版本的独立包。异地玩家先连接 [Tailscale](https://tailscale.com/download/windows)，确保队员可以访问房主的 Tailscale 设备。同一局域网也可以直接使用可互通的内网 IPv4。
2. 各自双击 `demo.cmd`，在作战准备界面选择「局域网联机」。房主选自己的 Tailscale 地址（通常是 100.x.x.x）或局域网地址，点击「创建房间」和「复制邀请」。127.0.0.1 仅用于同一台电脑测试。
3. 队员粘贴完整邀请后加入房间。房主选择模式和场景，每个人选择自己的角色，队员点击「准备」。房主切换模式或地图后，队员需要重新准备。
4. 房主点击「开始作战」。所有人加载完毕后各自点击画面锁定鼠标，最后一人就绪才开始。请保持游戏窗口在前台。

PVE 支持 2～3 名真人，双人时由一名 AI 补位。副本地图和波次取自房主配置。PVP 单挑和混战支持 2～6 名真人。2v2 和 3v3 按加入顺序交替分队，空位由 AI 补齐。角色可重复，以 P1、P2 等席位号区分。

联机时按住 Q 原速瞄准 EX，左键或右键释放，松开 Q 取消。T 仍可切换辅助瞄准。Esc 或窗口失焦会暂停全局，切回后点击画面继续。结算后全员点击可再战，按 L 退出。房主离开或剩余真人不足两人时房间解散。对局中掉线的角色出局，当前版本无法中途加入、重连或迁移房主。

房主浏览器运行 AI 并裁定命中、血量和胜负，各端自行控制移动、瞄准和射击动作。对局只在内存中使用房主打开联机界面时的配置，不会覆盖队员的存档。此模式适合可信好友，未实现竞技防作弊。只向好友分享邀请。

### 连接排查

- 找不到 Tailscale 网卡时，在 PowerShell 运行 `tailscale ip -4`。确认已连接后重新打开联机界面。队员可用 `tailscale ping 房主的100地址` 检查链路。持续经过 DERP 中继时延迟可能较高。
- 建房后，队员可用 `Test-NetConnection 房主的100地址 -Port 8766` 检查游戏端口。确认 Tailscale 访问策略和房主 Windows 防火墙允许队员访问该 TCP 端口。如果浏览器询问本地网络权限，请允许本机游戏页面连接。
- 房主仅在建房期间监听选定 IPv4 的 TCP 8766。资源、配置和控制台仍只监听 127.0.0.1。无需映射公网端口。更换房间后请重新复制邀请。

## 重新编译和测试

已附带 server.exe。如需重新编译，在仓库根目录打开 Windows 命令提示符运行以下命令。

    "%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /r:System.Web.Extensions.dll /out:server.exe server.cs lan.cs

可选开发测试需要 Node.js、可加载的 Playwright 包和 Edge。运行 `node tests/lan.cjs`，脚本启动三个本机服务和独立浏览器上下文，检查 PVP 命中、EX、暂停、掉线、PVE 结算和单机慢动作。测试用配置只在浏览器内生效。

Three.js r180 的许可见 [three/LICENSE](three/LICENSE)。
