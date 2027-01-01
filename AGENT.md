# BA-3D-Brawl 开发指南

本仓库是从 BA-3D 拆出的 Windows 独立游戏包，起点是 `demo5.0`。交付标准是克隆后双击 `demo.cmd` 就能玩。开发时请在本仓库根目录操作，避免改到同级的 BA-3D。独立包不依赖原项目的 Node 服务、模型浏览器或公网登录系统。

## 接手时先做什么

1. 执行 `git status -sb` 和 `git diff -- training-settings.json`。控制台会直接改写受版本管理的配置。保留用户已有的调整，先区分本次任务涉及的文件。
2. 在 PowerShell 运行 `.\demo.cmd`。若要自己控制浏览器，改用 `.\server.exe`，打开它打印的地址。资源服务只监听 127.0.0.1，优先用 8765，端口占用时会换端口。联机房间另在房主选定的 IPv4 上监听 TCP 8766。并行运行多个版本时，确认浏览器连接的是本次启动的服务。
3. 用支持 WebGL 2 的新版 Edge 或 Chrome 测试。直接打开 HTML 会绕过资源路由和配置接口。前端使用原生 ES 模块和 Three.js r180，无需 npm 安装或打包。改动前端后强制刷新，查看控制台和网络请求。

以下路径都接在实际服务地址后面。

| 入口 | 用途 |
| --- | --- |
| `/demo.html` | 大厅、角色预览、选图和编队 |
| `/demo.html?play=1` | 直接进训练场 |
| `/demo.html?mode=dungeon&party=solo` | 单人副本 |
| `/demo.html?mode=dungeon&party=squad` | 玩家和两名 AI 队友 |
| `/console.html` | 编辑、导入、导出和恢复配置 |
| `/settings`、`/list` | 查看服务实际返回的配置和模型名列表 |

## 按问题找代码

下表路径相对于 `web/`。从 `demo.html` 的 import map 和 `lobby.js` 开始读。大厅把选择写进 URL，带对局参数时动态导入 `demo.js`。

| 要改的功能 | 先读这里 |
| --- | --- |
| 大厅、立绘、编队、随机对局 | `lobby.js`、`lobby.css`、`preview.js`、`match.mjs` 的 `faces` 和 `drawRound()` |
| 输入、相机、HUD、对局生命周期 | `demo.js` 的 `start()`、`update()`、`reset()`、`finishRound()`、`nextRound()`，结算动画见 `victory.js` |
| 局域网联机 | `lan.js` 管理邀请和编队，`battle-net.js` 同步席位、动作、弹道和结算，房主通过 `demo.js` 驱动战斗，根目录 `lan.cs` 处理连接 |
| 武器、伤害、技能、动作 | `combat.js` 处理角色与战斗规则，`shots.js` 处理弹道、散布和场景碰撞。改动后分别检查玩家和 AI 的调用路径 |
| AI 行为、掩体、出生点 | `ai.js` 的 `createOpponent()`、`pickSpawn()`，寻路见 `navigation.js` |
| 副本编成与波次 | `dungeon.mjs` 定义关卡、数值倍率和状态转换，`demo.js` 的 `enterWave()` 处理实际入场 |
| 地图、渲染、技能表现 | `roof.js`、`coast-map.js`、`arenas.js`、`toon.js`、`vfx.js`、`himari.js`、`laser.js`、`shield.js` |

### 副本和操作约定

- `waveCount` 只统计小怪波。运行时波次从 0 开始，`run.wave === config.waveCount` 对应 Boss。清场后可能先进入休息，也可能立即刷下一波。查看 `advanceDungeon()` 时一并检查暂停、限时、团灭和同帧击杀，避免重复结算。
- 060–065 小怪由 `mobs` 的顺序映射到 `mob60` 至 `mob65`。小怪不治疗、不放 EX。只有模型具备完整蹲姿动作时才允许蹲下，判断在 `ai.js`。不要按队列位置推断动作能力。
- R 换弹，不能重置波次或休息倒计时。副本重开在 Esc 暂停菜单。辅助瞄准默认关闭，T 在对局中切换。检查右键时分别测试站定、移动和 EX 瞄准。切换窗口再返回应保留当前开关和进度。

## 修改参数时区分三层

- `training-settings.json` 是当前实际配置。控制台 Apply 会保存所有页面。测试写入时可在仓库外复制一份独立包运行，避免覆盖用户参数。
- `web/default-settings.json` 提供默认值和重置基准。当前配置文件缺失时，服务会读取它。两份 JSON 的数值可以不同，不要为修复逻辑而整份互相覆盖。
- `web/settings.mjs` 定义字段、分组、范围、步长及跨字段校验。`settings()` 使用默认快照覆盖字段定义中的初始值。副本字段由 `web/dungeon.mjs` 的 `makeDungeonGroups()` 生成，控制台在 `web/console.js` 中渲染。

增加参数时同步检查字段定义、两份 JSON、控制台和实际消费该值的代码。副本可调参数应暴露在控制台。已有模型、地图和小怪选项用数字索引保存，改顺序会改变旧配置的含义。新增选项优先追加，调整顺序时迁移旧索引。

若 Apply 报“请提交完整配置”，先比对两份 JSON 的分组和字段。服务端 `HandleSettings()` 按默认快照检查完整键集，前端负责范围、精度与字段间约束。修改默认值时也要检查当前配置是否仍覆盖它。

## 资源和本地服务

- 角色和小怪放在根目录 `models/`，模型名与 GLB 文件名去扩展名后完全一致。启动时服务扫描顶层 GLB，客户端通过 `/list` 查找索引再请求 `/models/{索引}`。增删或重命名模型后重启服务，避免硬编码索引。
- 立绘在 `pics/`，检查 `match.mjs` 的 `faces` 和 `labels.js`。地图缩略图在 `web/thumbs/`，地图贴图在 `web/arenas/` 和 `web/coast/`，特效在 `web/vfx/`。浏览器路径省略 `web/`。Three.js 及所需插件已随包放在 `three/`。
- 新模块返回 404 时先检查根目录 `server.cs` 的 `WebFiles` 白名单。新增资源类型还要检查路径匹配规则和 MIME 类型。仅修改已有前端文件通常无需重编译。
- 修改 `server.cs` 后先关闭本包正在运行的服务，在仓库根目录用 PowerShell 编译。验证新程序能启动后将源码和可执行文件一起提交。

```powershell
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /optimize+ /r:System.Web.Extensions.dll /out:server.exe server.cs lan.cs
```

## 交付前检查

联机回归可使用 `node tests/lan.cjs`，测试依赖见 README。按影响范围选择验证项，并在交付时说明实际测试结果。

- 启动和资源：从大厅进入训练场，确认预览、地图、射击和换弹正常，浏览器没有模块、模型或贴图加载错误。
- 副本：分别跑单人和双 AI。检查清场、暂停与继续、跨波换弹、Boss 胜负和重开。组队时检查玩家阵亡后队友继续战斗。
- 配置：在独立包的测试副本中修改一项并 Apply，检查 `/settings`、对局效果、重启后持久化及恢复默认。测试结束后确认原目录参数未变。
- Git：本仓库有意不使用 `.gitignore`。保留运行所需的二进制资源、配置和 `server.exe`。将日志、截图、临时脚本和凭据放在仓库外。使用 `git status -sb` 和 `git diff --cached --stat` 核对提交范围，只暂存本次任务相关文件。
