# BA-3D-Brawl 后台对战模拟器

基于 Python 3 标准库的无渲染 1v1 后台对战模拟器，直接读取仓库根目录的 `training-settings.json`，在最简单的地图 `roof`（天台训练场，20×20m 平地 + 8 个固定掩体）上模拟角色 1v1 对战。

## 运行方式

```powershell
python stimulate/sim.py
```

默认配置：
- 主角：`Azusa`（梓）
- 对手：其余 9 个角色
- 每组重复：20 次（每盘交替南北出生点以消除掩体不对称偏差）
- 步长：60 Hz
- 结果输出：终端汇总表 + `stimulate/results.json`

## 常用参数

```powershell
# 自定义重复次数和随机种子
python stimulate/sim.py --repeats 20 --seed 42

# 对比关闭 / 开启爱丽丝 EX 躲避概率
python stimulate/sim.py --laser-dodge 0
python stimulate/sim.py --laser-dodge 65

# 切换测试主角或更低成本的 30Hz 模拟
python stimulate/sim.py --subject "Arisu (Battle)" --hz 30

# 全角色 10×10 循环赛（45 组 × 50 局 = 2250 局）并生成热力图
python stimulate/tournament.py --repeats 50 --hz 60
```

循环赛产物：
- `stimulate/tournament_results.json`：完整胜率矩阵、排名与平均时长数据
- `stimulate/heatmap.svg`：矢量胜率热力图
- `stimulate/heatmap.html`：独立 HTML 热力图与排行榜报告

## 实际 DPS 与坦度评估

```powershell
# 默认以 10 角色平均防御（76）为目标，测试 100%/80%/60%/40% 命中率（含/不含 EX）
python stimulate/dps_eval.py

# 可自定义目标防御（如训练靶 25）与命中率档位
python stimulate/dps_eval.py --target-def 25 --acc 100,75,50
```

## 一键自动化平衡性测试与 HTML 报告

- **在控制台点击**：启动 `demo.cmd` 打开 `/console.html`，保存修改（Apply）后点击右上角 **「平衡性测试」**，完成后会自动打开 `/balance-report`（报告含胜率热力图、输出-坦度象限图、综合排行、不含/含 EX 多命中率 DPS 表、坦度 EHP 表与自动诊断）。
- **双击脚本运行**：运行 `stimulate\run_balance.cmd`，或命令行执行：

```powershell
python stimulate/balance_suite.py --repeats 50 --hz 60 --workers 4
```

默认并行进程数为 `4`（降低 CPU 发热与风扇噪音，也可按需通过 `--workers 2` 或 `--workers 8` 调整）。
