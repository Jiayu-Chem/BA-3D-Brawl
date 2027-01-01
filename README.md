# BA-3D-Brawl · demo5.0

Windows 独立游戏包。下载并完整解压，或克隆本仓库。双击 **demo.cmd**，保持命令窗口开启。无需安装 Node.js 或下载素材。使用支持 WebGL 2 的新版 Edge 或 Chrome。如果浏览器没有自动打开，请复制命令窗口中的游戏地址。关闭命令窗口即可停止服务。

在大厅选择 PVE 可单人挑战副本，或带两名 AI 队友出战。按 R 换弹，T 切换辅助瞄准，Esc 暂停后可重开副本。

数值控制台随游戏提供。保存时更新根目录的 training-settings.json，恢复默认值使用 web/default-settings.json。两份文件均纳入 Git。

本地服务只监听 127.0.0.1。已附带 server.exe。如需重新编译，在仓库根目录打开 Windows 命令提示符运行以下命令。

    "%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /r:System.Web.Extensions.dll /out:server.exe server.cs

Three.js r180 的许可见 [three/LICENSE](three/LICENSE)。
