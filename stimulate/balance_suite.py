#!/usr/bin/env python3
"""Automated end-to-end balance & strength test suite for BA-3D-Brawl.

Runs:
  1. Actual cycle-accurate DPS evaluation (no-EX & with-EX across hit rates)
  2. Tankiness (EHP) calculation with EX defense bonus & defensive mechanics
  3. Full 10-character round-robin 1v1 tournament (45 pairs x repeats on roof)
  4. Automated balance diagnostics & unified HTML report (balance_report.html)

Usage:
  python stimulate/balance_suite.py
  python stimulate/balance_suite.py --repeats 50 --hz 60
"""

from __future__ import annotations

import argparse
import html
import json
import math
import os
import statistics
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Tuple

import dps_eval
import sim
import tournament

HERE = Path(__file__).resolve().parent
DEFAULT_SETTINGS = sim.DEFAULT_SETTINGS
DEFAULT_REPORT = HERE / "balance_report.html"
DEFAULT_JSON = HERE / "balance_results.json"


def balance_badge(pct: float) -> Tuple[str, str]:
    if pct >= 68.0:
        return ("过强", "badge-high")
    if pct >= 58.0:
        return ("偏强", "badge-mid-high")
    if pct >= 42.0:
        return ("均衡", "badge-ok")
    if pct >= 32.0:
        return ("偏弱", "badge-mid-low")
    return ("过弱", "badge-low")


def render_scatter_svg(
    order: List[str],
    overall: Dict[str, dict],
    dps_map: Dict[str, dict],
    avg_dps: float,
    avg_ehp: float,
) -> str:
    """SVG scatter plot: X = With-EX 100% DPS, Y = Composite EHP, color = Win Rate."""
    w, h = 760, 420
    pad_l, pad_r, pad_t, pad_b = 76, 42, 46, 56
    pw = w - pad_l - pad_r
    ph = h - pad_t - pad_b

    xs = [dps_map[m]["with_ex"]["100%"]["dps"] for m in order]
    ys = [dps_map[m]["tankiness"]["total_ehp"] for m in order]
    x_min = max(0.0, min(xs) - 45.0)
    x_max = max(xs) + 55.0
    y_min = max(0.0, min(ys) - 350.0)
    y_max = max(ys) + 450.0

    def sx(v: float) -> float:
        return pad_l + (v - x_min) / max(1e-6, x_max - x_min) * pw

    def sy(v: float) -> float:
        return pad_t + ph - (v - y_min) / max(1e-6, y_max - y_min) * ph

    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" '
        f'style="max-width:{w}px;height:auto;display:block;margin:0 auto" '
        f'font-family="Microsoft YaHei, PingFang SC, Segoe UI, sans-serif">',
        f'<rect width="{w}" height="{h}" rx="8" fill="#ffffff"/>',
        f'<text x="{pad_l}" y="26" font-size="15" font-weight="700" fill="#132238">'
        f"强度象限图：含 EX 理论 DPS vs 综合坦度（气泡颜色 = 实战胜率）</text>",
    ]

    # Grid lines
    for i in range(5):
        xv = x_min + (x_max - x_min) * i / 4.0
        xp = sx(xv)
        lines.append(
            f'<line x1="{xp:.1f}" y1="{pad_t}" x2="{xp:.1f}" y2="{pad_t + ph}" '
            f'stroke="#edf1f5" stroke-width="1"/>'
        )
        lines.append(
            f'<text x="{xp:.1f}" y="{pad_t + ph + 18}" text-anchor="middle" '
            f'font-size="11" fill="#6b7f93">{xv:.0f}</text>'
        )
    for i in range(5):
        yv = y_min + (y_max - y_min) * i / 4.0
        yp = sy(yv)
        lines.append(
            f'<line x1="{pad_l}" y1="{yp:.1f}" x2="{pad_l + pw}" y2="{yp:.1f}" '
            f'stroke="#edf1f5" stroke-width="1"/>'
        )
        lines.append(
            f'<text x="{pad_l - 8}" y="{yp + 4:.1f}" text-anchor="end" '
            f'font-size="11" fill="#6b7f93">{yv:.0f}</text>'
        )

    # Average crosshairs
    ax = sx(avg_dps)
    ay = sy(avg_ehp)
    lines.append(
        f'<line x1="{ax:.1f}" y1="{pad_t}" x2="{ax:.1f}" y2="{pad_t + ph}" '
        f'stroke="#9ab0c4" stroke-dasharray="5,4" stroke-width="1.2"/>'
    )
    lines.append(
        f'<line x1="{pad_l}" y1="{ay:.1f}" x2="{pad_l + pw}" y2="{ay:.1f}" '
        f'stroke="#9ab0c4" stroke-dasharray="5,4" stroke-width="1.2"/>'
    )
    lines.append(
        f'<text x="{pad_l + pw - 4}" y="{pad_t + 16}" text-anchor="end" '
        f'font-size="11" fill="#6c8499">高输出 · 高坦度</text>'
    )
    lines.append(
        f'<text x="{pad_l + 6}" y="{pad_t + 16}" text-anchor="start" '
        f'font-size="11" fill="#6c8499">低输出 · 高坦度（重装）</text>'
    )
    lines.append(
        f'<text x="{pad_l + pw - 4}" y="{pad_t + ph - 8}" text-anchor="end" '
        f'font-size="11" fill="#6c8499">高输出 · 低坦度（玻璃炮）</text>'
    )

    # Axis labels
    lines.append(
        f'<text x="{pad_l + pw / 2:.1f}" y="{h - 14}" text-anchor="middle" '
        f'font-size="12" fill="#445b71">含 EX 100% 命中持续 DPS（对平均防御）</text>'
    )
    lines.append(
        f'<text transform="translate(18,{pad_t + ph / 2:.1f}) rotate(-90)" '
        f'text-anchor="middle" font-size="12" fill="#445b71">综合坦度 EHP</text>'
    )

    # Bubbles (label offsets to avoid overlaps)
    for idx, m in enumerate(order):
        wr = overall[m]["win_rate_pct"]
        dx = dps_map[m]["with_ex"]["100%"]["dps"]
        dy = dps_map[m]["tankiness"]["total_ehp"]
        cx, cy = sx(dx), sy(dy)
        r = 10.0 + (wr / 100.0) * 14.0
        col = tournament.win_rate_color(wr)
        stroke = "#1b334a" if 35.0 <= wr <= 65.0 else col
        zh = tournament.SHORT_ZH[m]
        lx = cx + r + 5 if cx < w - 120 else cx - r - 5
        anchor = "start" if cx < w - 120 else "end"
        # Tiny vertical nudge for closely spaced pairs (Azusa/Miyako/Saori/Neru/Aru)
        nudge_y = 4.0
        if m == "Aru":
            nudge_y = -10.0
        elif m == "Neru (School Uniform)":
            nudge_y = 14.0
        elif m == "Hina":
            nudge_y = -10.0
        elif m == "Saori":
            nudge_y = 14.0
        lines.append(
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="{col}" '
            f'fill-opacity="0.88" stroke="{stroke}" stroke-width="1.5"/>'
        )
        lines.append(
            f'<text x="{lx:.1f}" y="{cy + nudge_y:.1f}" text-anchor="{anchor}" '
            f'font-size="11.5" font-weight="700" fill="#16293d">{html.escape(zh)} ({wr:.0f}%)</text>'
        )

    lines.append("</svg>")
    return "\n".join(lines)


def render_balance_report(data: dict, heatmap_svg: str, scatter_svg: str) -> str:
    meta = data["meta"]
    order = data["order"]
    overall = data["overall"]
    dps_map = {r["model"]: r for r in data["dps_rows"]}
    acc_keys = [f"{p}%" for p in data["accuracies_pct"]]

    # Diagnostics
    wrs = [overall[m]["win_rate_pct"] for m in order]
    std_wr = meta["win_rate_std_pct"]
    spread_wr = meta["win_rate_spread_pct"]
    high_outliers = [
        f"{tournament.SHORT_ZH[m]} ({overall[m]['win_rate_pct']:.1f}%)"
        for m in order
        if overall[m]["win_rate_pct"] >= 65.0
    ]
    low_outliers = [
        f"{tournament.SHORT_ZH[m]} ({overall[m]['win_rate_pct']:.1f}%)"
        for m in order
        if overall[m]["win_rate_pct"] < 35.0
    ]
    diag_parts = []
    if high_outliers:
        diag_parts.append(f"偏强/过强提醒：<strong>{'、'.join(high_outliers)}</strong>")
    if low_outliers:
        diag_parts.append(f"偏弱/过弱提醒：<strong>{'、'.join(low_outliers)}</strong>")
    if not diag_parts:
        diag_parts.append("所有角色胜率均位于 35%–65% 区间内，整体平衡良好。")

    # Combined ranking table
    rank_rows = []
    for i, m in enumerate(order, 1):
        ov = overall[m]
        dr = dps_map[m]
        tk = dr["tankiness"]
        label, bcls = balance_badge(ov["win_rate_pct"])
        rank_rows.append(
            f"<tr>"
            f"<td>#{i}</td>"
            f"<td><strong>{html.escape(tournament.SHORT_ZH[m])}</strong> "
            f"<span class='en'>{html.escape(m)}</span></td>"
            f"<td><span class='badge {bcls}'>{label}</span></td>"
            f"<td class='num'><strong>{ov['win_rate_pct']:.1f}%</strong></td>"
            f"<td class='num'>{ov['wins']}-{ov['losses']}-{ov['draws']}</td>"
            f"<td class='num'>{dr['no_ex']['100%']['dps']:.1f}</td>"
            f"<td class='num'>{dr['with_ex']['100%']['dps']:.1f}</td>"
            f"<td class='num'>{tk['total_ehp']:.0f}</td>"
            f"<td class='num'>{tk['index']:.1f}</td>"
            f"<td class='num'>{ov['avg_duration_s']:.1f}s</td>"
            f"</tr>"
        )

    def build_dps_rows(mode_key: str) -> str:
        sorted_m = sorted(order, key=lambda x: -dps_map[x][mode_key][acc_keys[0]]["dps"])
        out = []
        for m in sorted_m:
            dr = dps_map[m]
            crouch = f"+{dr['crouch_bonus_pct']:g}%" if dr["crouch_bonus_pct"] > 0 else "—"
            cells = "".join(
                f"<td class='num'>{dr[mode_key][k]['dps']:.1f}</td>" for k in acc_keys
            )
            out.append(
                f"<tr><td><strong>{html.escape(tournament.SHORT_ZH[m])}</strong> "
                f"<span class='en'>{html.escape(m.split(' (')[0])}</span></td>"
                f"<td class='num'>{crouch}</td>{cells}</tr>"
            )
        return "".join(out)

    acc_headers = "".join(f"<th class='num'>{html.escape(k)} 命中</th>" for k in acc_keys)

    tank_rows = []
    for m in sorted(order, key=lambda x: -dps_map[x]["tankiness"]["total_ehp"]):
        tk = dps_map[m]["tankiness"]
        tank_rows.append(
            f"<tr>"
            f"<td><strong>{html.escape(tournament.SHORT_ZH[m])}</strong> "
            f"<span class='en'>{html.escape(m.split(' (')[0])}</span></td>"
            f"<td class='num'>{tk['hp']}</td>"
            f"<td class='num'>{tk['defense']}</td>"
            f"<td class='num'>{tk['base_ehp']:.0f}</td>"
            f"<td class='num'>{tk['ex_def_uptime_pct']:.1f}%</td>"
            f"<td class='num'>{tk['mechanic_ehp']:.0f}</td>"
            f"<td class='num'><strong>{tk['total_ehp']:.0f}</strong></td>"
            f"<td class='num'>{tk['index']:.1f}</td>"
            f"<td class='note-cell'>{html.escape(tk['mech_note'])}</td>"
            f"</tr>"
        )

    h_ref = dps_map["Hoshino (Battle)"].get("hoshino_01_ref", {})
    h_100_ehp = dps_map["Hoshino (Battle)"]["tankiness"].get("frontal_100_ehp")
    arisu_dodge = data.get("arisu_with_dodge_dps", {})
    arisu_dodge_str = " / ".join(f"{k}: {v}" for k, v in arisu_dodge.items())

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<link rel="icon" href="data:," />
<title>平衡性与强度测试报告 · BA Studio</title>
<style>
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: #eff4f8; color: #16344e; font: 14px 'Microsoft YaHei', 'PingFang SC', system-ui, sans-serif; }}
  header {{ background: #10283f; color: #fff; position: sticky; top: 0; z-index: 4; box-shadow: 0 4px 20px #0b37521a; }}
  .bar {{ max-width: 1200px; margin: 0 auto; padding: 14px 24px; display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }}
  h1 {{ margin: 0; font-size: 18px; border-left: 4px solid #52e2fa; padding-left: 12px; }}
  h1 small {{ display: block; letter-spacing: 2px; font: bold 10px Consolas; color: #68e6ff; margin-bottom: 2px; }}
  nav.links {{ margin-left: auto; display: flex; gap: 14px; font-size: 13px; flex-wrap: wrap; }}
  nav.links a {{ color: #c4ecff; text-decoration: none; }}
  nav.links a:hover {{ color: #fff; text-decoration: underline; }}
  .wrap {{ max-width: 1200px; margin: 0 auto; padding: 22px 24px 48px; display: grid; gap: 18px; }}
  .kpis {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }}
  .kpi {{ background: #fff; border: 1px solid #dae6ef; border-radius: 10px; padding: 14px 16px; }}
  .kpi span {{ display: block; font-size: 12px; color: #627b92; margin-bottom: 4px; }}
  .kpi b {{ font: bold 22px Consolas, 'Microsoft YaHei', sans-serif; color: #102f4b; }}
  .kpi em {{ display: block; font-style: normal; font-size: 11px; color: #7e95aa; margin-top: 2px; }}
  .diag {{ background: #f0f9ff; border: 1px solid #bae2f5; border-left: 4px solid #0b9bc4; border-radius: 10px; padding: 13px 18px; line-height: 1.7; }}
  .card {{ background: #fff; border: 1px solid #dae6ef; border-radius: 12px; padding: 20px 22px; overflow-x: auto; box-shadow: 0 4px 12px #193b5805; scroll-margin-top: 76px; }}
  h2 {{ margin: 0 0 12px; font-size: 17px; color: #13314c; display: flex; align-items: center; justify-content: space-between; gap: 10px; }}
  h2 small {{ font-size: 12px; font-weight: normal; color: #6d859c; }}
  .two-col {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 18px; }}
  table {{ width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 13.5px; }}
  th, td {{ padding: 8px 10px; border-bottom: 1px solid #e7eff5; text-align: left; white-space: nowrap; }}
  th {{ background: #f5f9fc; color: #4d6780; font-weight: 600; font-size: 12.5px; }}
  tr:hover td {{ background: #f7fbff; }}
  td.num, th.num {{ text-align: right; font-family: Consolas, 'Microsoft YaHei', sans-serif; }}
  td.note-cell {{ white-space: normal; color: #546d84; font-size: 12px; min-width: 190px; }}
  .en {{ color: #7a91a7; font-size: 11.5px; margin-left: 3px; }}
  .badge {{ display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }}
  .badge-high {{ background: #fde6e8; color: #b42336; }}
  .badge-mid-high {{ background: #fff0df; color: #b55b0b; }}
  .badge-ok {{ background: #e1f6f1; color: #0f7662; }}
  .badge-mid-low {{ background: #e8f1fb; color: #225c99; }}
  .badge-low {{ background: #e2e8f0; color: #3b4b5e; }}
  .foot {{ color: #5d768d; font-size: 12.5px; line-height: 1.7; margin: 10px 0 0; }}
  .svg-box {{ overflow-x: auto; text-align: center; }}
</style>
</head>
<body>
<header>
  <div class="bar">
    <h1><small>BA STUDIO / AUTOMATED BALANCE REPORT</small>平衡性与强度测试报告</h1>
    <nav class="links">
      <a href="#sec-heatmap">胜率热力图</a>
      <a href="#sec-quadrant">强度象限</a>
      <a href="#sec-rank">综合排行</a>
      <a href="#sec-dps">实际 DPS</a>
      <a href="#sec-tank">坦度参数</a>
      <a href="/console.html">返回控制台</a>
    </nav>
  </div>
</header>
<div class="wrap">
  <div class="kpis">
    <div class="kpi"><span>生成时间</span><b style="font-size:15px">{html.escape(meta['generated_at'])}</b><em>配置来源: {html.escape(meta['settings_file'])}</em></div>
    <div class="kpi"><span>模拟总对局</span><b>{meta['total_matches']}</b><em>45 组 × {meta['repeats']} 局 · {meta['hz']}Hz · {meta['elapsed_s']:.1f}s</em></div>
    <div class="kpi"><span>胜率标准差</span><b>{std_wr:.1f}%</b><em>越低越平衡（理想 &lt; 10%）</em></div>
    <div class="kpi"><span>极差（最高 − 最低）</span><b>{spread_wr:.1f}%</b><em>{tournament.SHORT_ZH[order[0]]} {wrs[0]:.1f}% / {tournament.SHORT_ZH[order[-1]]} {wrs[-1]:.1f}%</em></div>
    <div class="kpi"><span>目标参考防御</span><b>{data['target_def']:.0f}</b><em>10 角色均值 · armor={data['armor']}</em></div>
    <div class="kpi"><span>爱丽丝 EX 躲避率</span><b>{meta['laser_dodge_chance_pct']:g}%</b><em>星野按 25% 折算（更贴脸）</em></div>
  </div>

  <div class="diag">
    <strong>自动平衡性诊断：</strong>{"　｜　".join(diag_parts)}
  </div>

  <section class="card" id="sec-heatmap">
    <h2>10×10 胜率热力图<small>天台训练场 (roof) · 行对列</small></h2>
    <div class="svg-box">{heatmap_svg}</div>
  </section>

  <section class="card" id="sec-quadrant">
    <h2>输出 vs 坦度象限分布<small>气泡大小/颜色表示循环赛总胜率</small></h2>
    <div class="svg-box">{scatter_svg}</div>
  </section>

  <section class="card" id="sec-rank">
    <h2>综合强度排行榜<small>按循环赛总胜率降序</small></h2>
    <table>
      <thead>
        <tr>
          <th>排名</th><th>角色</th><th>状态</th>
          <th class="num">胜率</th><th class="num">战绩 (W-L-D)</th>
          <th class="num">纯普攻 DPS</th><th class="num">含 EX DPS</th>
          <th class="num">综合 EHP</th><th class="num">坦度指数</th>
          <th class="num">平均时长</th>
        </tr>
      </thead>
      <tbody>{"".join(rank_rows)}</tbody>
    </table>
  </section>

  <div class="two-col" id="sec-dps">
    <section class="card">
      <h2>实际 DPS · 不含 EX<small>优先蹲射 · 目标防御 {data['target_def']:.0f}</small></h2>
      <table>
        <thead><tr><th>角色</th><th class="num">蹲射</th>{acc_headers}</tr></thead>
        <tbody>{build_dps_rows('no_ex')}</tbody>
      </table>
    </section>
    <section class="card">
      <h2>实际 DPS · 含 EX<small>600s 稳态循环 · 计入宫子减防</small></h2>
      <table>
        <thead><tr><th>角色</th><th class="num">蹲射</th>{acc_headers}</tr></thead>
        <tbody>{build_dps_rows('with_ex')}</tbody>
      </table>
    </section>
  </div>

  <section class="card" id="sec-tank">
    <h2>坦度参数详情（EHP）<small>均值 {data['avg_total_ehp']:.0f} = 100.0 指数 · 含 1 次治疗包 (150 HP)</small></h2>
    <table>
      <thead>
        <tr>
          <th>角色</th><th class="num">HP</th><th class="num">防御</th>
          <th class="num">基础 EHP</th><th class="num">EX 防覆盖</th>
          <th class="num">机制 EHP</th><th class="num">综合 EHP</th>
          <th class="num">坦度指数</th><th>机制说明</th>
        </tr>
      </thead>
      <tbody>{"".join(tank_rows)}</tbody>
    </table>
    <p class="foot">
      补充说明：星野 02 正面 100% 满格挡理论上限综合 EHP = <strong>{h_100_ehp:.0f}</strong>；
      星野 01 进攻形态参考（100% 命中）：不含 EX <strong>{h_ref.get('no_ex_100', {}).get('dps', '—')}</strong> / 含 EX <strong>{h_ref.get('with_ex_100', {}).get('dps', '—')}</strong>。<br/>
      爱丽丝激光若按当前 <code>laserDodgeChance={meta['laser_dodge_chance_pct']:g}%</code> 折算后的含 EX DPS：<strong>{html.escape(arisu_dodge_str)}</strong>（上表含 EX 列为全命中上限）。
    </p>
  </section>
</div>
</body>
</html>
"""


def run_suite(
    settings_path: Path = DEFAULT_SETTINGS,
    repeats: int = 50,
    hz: int = 60,
    seed: int = 20270102,
    workers: int | None = None,
    target_def: float | None = None,
    report_path: Path = DEFAULT_REPORT,
    json_path: Path = DEFAULT_JSON,
    duel_window: float = 35.0,
) -> dict:
    t0 = time.perf_counter()
    cfg = json.loads(settings_path.read_text(encoding="utf-8"))
    if workers is None:
        # Keep CPU & fan noise low by default (override with --workers if needed).
        workers = max(1, min(os.cpu_count() or 2, 4))

    # 1. DPS & Tankiness evaluation
    accuracies = [1.0, 0.8, 0.6, 0.4]
    avg_def = sum(cfg[m]["defense"] for m in sim.MODELS) / len(sim.MODELS)
    eff_target_def = target_def if target_def is not None else avg_def
    dps_rows = []
    for m in sim.MODELS:
        no_ex = {}
        with_ex = {}
        for acc in accuracies:
            key = f"{round(acc * 100)}%"
            no_ex[key] = dps_eval.simulate_dps(m, cfg, acc, False, eff_target_def, 600.0)
            with_ex[key] = dps_eval.simulate_dps(m, cfg, acc, True, eff_target_def, 600.0)
        tank = dps_eval.compute_tankiness(m, cfg, duel_window)
        row = {
            "model": m,
            "zh": dps_eval.SHORT_ZH[m],
            "crouch_bonus_pct": no_ex["100%"]["crouch_bonus_pct"],
            "can_kneel": no_ex["100%"]["can_kneel"],
            "no_ex": no_ex,
            "with_ex": with_ex,
            "tankiness": tank,
        }
        if m == "Hoshino (Battle)":
            row["hoshino_01_ref"] = {
                "no_ex_100": dps_eval.simulate_dps(m, cfg, 1.0, False, eff_target_def, 600.0, hoshino_form="01"),
                "with_ex_100": dps_eval.simulate_dps(m, cfg, 1.0, True, eff_target_def, 600.0, hoshino_form="01"),
            }
        dps_rows.append(row)

    avg_ehp = sum(r["tankiness"]["total_ehp"] for r in dps_rows) / len(dps_rows)
    for r in dps_rows:
        r["tankiness"]["index"] = round(r["tankiness"]["total_ehp"] / avg_ehp * 100.0, 1)

    dodge_pct = float(cfg["ai"].get("laserDodgeChance", 65.0))
    arisu_dodge_eff = {}
    for acc in accuracies:
        key = f"{round(acc * 100)}%"
        r_ex = dps_eval.simulate_dps("Arisu (Battle)", cfg, acc, True, eff_target_def, 600.0)
        arisu_dodge_eff[key] = round(
            r_ex["normal_dps"] + r_ex["ex_dps"] * (1.0 - dodge_pct / 100.0), 1
        )

    # 2. Full 10x10 Round-Robin Tournament
    n = len(sim.MODELS)
    tasks = []
    pidx = 0
    for i in range(n):
        for j in range(i + 1, n):
            tasks.append((i, j, repeats, seed + pidx * 1009))
            pidx += 1

    with ProcessPoolExecutor(
        max_workers=workers,
        initializer=tournament._init_worker,
        initargs=(str(settings_path), hz),
    ) as pool:
        pair_results = list(pool.map(tournament._run_pair, tasks))

    matrix: Dict[str, Dict[str, dict]] = {m: {} for m in sim.MODELS}
    totals = {
        m: {"wins": 0, "losses": 0, "draws": 0, "games": 0, "dur_sum": 0.0}
        for m in sim.MODELS
    }
    total_matches = 0
    total_timeouts = 0
    for pr in pair_results:
        mi, mj = pr["model_i"], pr["model_j"]
        wi, wj, dr, rep = pr["wins_i"], pr["wins_j"], pr["draws"], pr["repeats"]
        dur = pr["avg_duration_s"]
        total_matches += rep
        total_timeouts += pr["timeouts"]
        matrix[mi][mj] = {
            "wins": wi,
            "losses": wj,
            "draws": dr,
            "win_rate_pct": round(wi / rep * 100.0, 2),
            "avg_duration_s": dur,
        }
        matrix[mj][mi] = {
            "wins": wj,
            "losses": wi,
            "draws": dr,
            "win_rate_pct": round(wj / rep * 100.0, 2),
            "avg_duration_s": dur,
        }
        for m, w, l in ((mi, wi, wj), (mj, wj, wi)):
            totals[m]["wins"] += w
            totals[m]["losses"] += l
            totals[m]["draws"] += dr
            totals[m]["games"] += rep
            totals[m]["dur_sum"] += dur * rep

    overall = {}
    for m, t in totals.items():
        overall[m] = {
            "zh": tournament.SHORT_ZH[m],
            "wins": t["wins"],
            "losses": t["losses"],
            "draws": t["draws"],
            "games": t["games"],
            "win_rate_pct": round(t["wins"] / t["games"] * 100.0, 2),
            "avg_duration_s": round(t["dur_sum"] / t["games"], 2),
        }

    order = sorted(sim.MODELS, key=lambda m: (-overall[m]["win_rate_pct"], m))
    wrs = [overall[m]["win_rate_pct"] for m in order]
    std_wr = statistics.pstdev(wrs) if len(wrs) > 1 else 0.0
    elapsed = time.perf_counter() - t0

    meta = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "settings_file": settings_path.name,
        "map": "roof",
        "pairs": len(tasks),
        "repeats": repeats,
        "total_matches": total_matches,
        "total_timeouts": total_timeouts,
        "hz": hz,
        "seed": seed,
        "workers": workers,
        "laser_dodge_chance_pct": dodge_pct,
        "win_rate_std_pct": round(std_wr, 2),
        "win_rate_spread_pct": round(max(wrs) - min(wrs), 2),
        "elapsed_s": round(elapsed, 2),
    }

    dps_map = {r["model"]: r for r in dps_rows}
    avg_dps_ex = sum(r["with_ex"]["100%"]["dps"] for r in dps_rows) / len(dps_rows)
    heatmap_svg = tournament.render_svg(
        order, matrix, overall, repeats, total_matches, elapsed, dodge_pct, hz
    )
    scatter_svg = render_scatter_svg(order, overall, dps_map, avg_dps_ex, avg_ehp)

    data = {
        "meta": meta,
        "target_def": eff_target_def,
        "armor": cfg["global"]["armor"],
        "ex_defense_bonus_pct": cfg["global"]["exDefenseBonus"],
        "duel_window_s": duel_window,
        "accuracies_pct": [round(a * 100) for a in accuracies],
        "avg_total_ehp": round(avg_ehp, 1),
        "arisu_with_dodge_dps": arisu_dodge_eff,
        "order": order,
        "overall": overall,
        "matrix": matrix,
        "dps_rows": dps_rows,
    }

    # Atomic write so the browser never reads a half-written report.
    report_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_json = json_path.with_suffix(".json.tmp")
    tmp_json.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp_json.replace(json_path)

    tmp_html = report_path.with_suffix(".html.tmp")
    tmp_html.write_text(render_balance_report(data, heatmap_svg, scatter_svg), encoding="utf-8")
    tmp_html.replace(report_path)

    # Keep standalone SVG & companion JSONs fresh too.
    (HERE / "heatmap.svg").write_text(heatmap_svg, encoding="utf-8")
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description="Unified balance & strength test suite")
    parser.add_argument("--settings", type=Path, default=DEFAULT_SETTINGS)
    parser.add_argument("--repeats", type=int, default=50)
    parser.add_argument("--hz", type=int, default=60)
    parser.add_argument("--seed", type=int, default=20270102)
    parser.add_argument("--workers", type=int, default=None)
    parser.add_argument("--target-def", type=float, default=None)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--output", type=Path, default=DEFAULT_JSON)
    args = parser.parse_args()

    data = run_suite(
        settings_path=args.settings,
        repeats=args.repeats,
        hz=args.hz,
        seed=args.seed,
        workers=args.workers,
        target_def=args.target_def,
        report_path=args.report,
        json_path=args.output,
    )
    meta = data["meta"]
    print(
        f"Balance suite complete: {meta['total_matches']} matches | "
        f"std={meta['win_rate_std_pct']:.1f}% | spread={meta['win_rate_spread_pct']:.1f}% | "
        f"elapsed={meta['elapsed_s']:.2f}s"
    )
    print(f"Report: {args.report}")
    print(f"Data:   {args.output}")


if __name__ == "__main__":
    main()
