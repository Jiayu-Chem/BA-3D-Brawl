#!/usr/bin/env python3
"""Full 10-character round-robin 1v1 tournament simulator & heatmap generator.

Runs all C(10, 2) = 45 unique matchups in parallel across CPU cores on the
simplest map (roof), 50 games per pair by default (2,250 games total), alternating
spawn sides 25/25 to eliminate map cover asymmetry.

Outputs:
  - stimulate/tournament_results.json
  - stimulate/heatmap.svg
  - stimulate/heatmap.html
"""

from __future__ import annotations

import argparse
import html
import json
import os
import random
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Dict, List, Tuple

import sim

HERE = Path(__file__).resolve().parent
DEFAULT_SETTINGS = sim.DEFAULT_SETTINGS
DEFAULT_JSON = HERE / "tournament_results.json"
DEFAULT_SVG = HERE / "heatmap.svg"
DEFAULT_HTML = HERE / "heatmap.html"

SHORT_ZH = {
    "Saori": "纱织",
    "Azusa": "梓",
    "Mika": "未花",
    "Hoshino (Battle)": "星野",
    "Neru (School Uniform)": "尼禄",
    "Miyako": "宫子",
    "Hina": "日奈",
    "Aru": "阿露",
    "Rio (Battle)": "莉音",
    "Arisu (Battle)": "爱丽丝",
}

_WORKER_CFG = None
_WORKER_NAV = None
_WORKER_HZ = 60


def _init_worker(settings_path: str, hz: int) -> None:
    global _WORKER_CFG, _WORKER_NAV, _WORKER_HZ
    _WORKER_CFG = json.loads(Path(settings_path).read_text(encoding="utf-8"))
    _WORKER_NAV = sim.RoofNav(extent=10.0)
    _WORKER_HZ = hz


def _run_pair(task: Tuple[int, int, int, int]) -> dict:
    i, j, repeats, seed = task
    model_i = sim.MODELS[i]
    model_j = sim.MODELS[j]
    rng = random.Random(seed)
    wins_i = 0
    wins_j = 0
    draws = 0
    timeouts = 0
    dur_sum = 0.0
    for k in range(repeats):
        swap = (k % 2) == 1
        a, b = (model_j, model_i) if swap else (model_i, model_j)
        r = sim.simulate_duel(a, b, _WORKER_CFG, _WORKER_NAV, rng, hz=_WORKER_HZ)
        if r["winner"] is None:
            draws += 1
        elif (r["winner"] == 0 and not swap) or (r["winner"] == 1 and swap):
            wins_i += 1
        else:
            wins_j += 1
        if r["timeout"]:
            timeouts += 1
        dur_sum += r["duration"]
    return {
        "i": i,
        "j": j,
        "model_i": model_i,
        "model_j": model_j,
        "wins_i": wins_i,
        "wins_j": wins_j,
        "draws": draws,
        "timeouts": timeouts,
        "avg_duration_s": round(dur_sum / repeats, 2),
        "repeats": repeats,
    }


def _lerp_color(c0: Tuple[int, int, int], c1: Tuple[int, int, int], t: float) -> str:
    t = max(0.0, min(1.0, t))
    r = round(c0[0] + (c1[0] - c0[0]) * t)
    g = round(c0[1] + (c1[1] - c0[1]) * t)
    b = round(c0[2] + (c1[2] - c0[2]) * t)
    return f"#{r:02x}{g:02x}{b:02x}"


def win_rate_color(pct: float) -> str:
    """Diverging color scale: coral-red (0%) -> off-white (50%) -> blue-teal (100%)."""
    low = (198, 56, 67)
    mid = (247, 248, 250)
    high = (21, 118, 173)
    if pct <= 50.0:
        return _lerp_color(low, mid, pct / 50.0)
    return _lerp_color(mid, high, (pct - 50.0) / 50.0)


def text_color(pct: float) -> str:
    return "#ffffff" if pct <= 22.0 or pct >= 78.0 else "#1a2634"


def render_svg(
    order: List[str],
    matrix: Dict[str, Dict[str, dict]],
    overall: Dict[str, dict],
    repeats: int,
    total_matches: int,
    elapsed_s: float,
    dodge_pct: float,
    hz: int,
) -> str:
    n = len(order)
    cell_w = 78
    cell_h = 56
    label_w = 148
    overall_w = 96
    top_h = 108
    col_header_h = 54
    legend_h = 68
    pad_r = 28

    width = label_w + n * cell_w + 18 + overall_w + pad_r
    height = top_h + col_header_h + n * cell_h + legend_h

    lines: List[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}" font-family="Microsoft YaHei, PingFang SC, Segoe UI, sans-serif">',
        "<defs>",
        '  <linearGradient id="scale" x1="0%" y1="0%" x2="100%" y2="0%">',
        '    <stop offset="0%" stop-color="#c63843"/>',
        '    <stop offset="50%" stop-color="#f7f8fa"/>',
        '    <stop offset="100%" stop-color="#1576ad"/>',
        "  </linearGradient>",
        "</defs>",
        f'<rect width="{width}" height="{height}" fill="#ffffff"/>',
        # Title & subtitle
        f'<text x="{label_w}" y="42" font-size="23" font-weight="700" fill="#132238">'
        f"BA-3D-Brawl 10 角色 1v1 胜率热力图（行对列）</text>",
        f'<text x="{label_w}" y="68" font-size="13" fill="#52657a">'
        f"地图: 天台训练场 (roof) · 45 组对阵 × {repeats} 局 = {total_matches} 局 · "
        f"爱丽丝 EX 躲避概率: {dodge_pct:g}% · {hz}Hz · 耗时 {elapsed_s:.1f}s</text>",
        f'<text x="{label_w}" y="88" font-size="12" fill="#708498">'
        f"说明: 单元格数值为左侧角色（行）对阵上方角色（列）的胜率与战绩（胜-负 或 胜-负-平），按总胜率降序排列</text>",
    ]

    grid_x = label_w
    grid_y = top_h + col_header_h

    # Column headers
    for c, opp in enumerate(order):
        cx = grid_x + c * cell_w + cell_w / 2
        cy = top_h + col_header_h - 14
        zh = SHORT_ZH[opp]
        en = opp.split(" (")[0]
        lines.append(
            f'<text x="{cx:.1f}" y="{cy - 14:.1f}" text-anchor="middle" font-size="13" '
            f'font-weight="700" fill="#1b2c40">{html.escape(zh)}</text>'
        )
        lines.append(
            f'<text x="{cx:.1f}" y="{cy + 2:.1f}" text-anchor="middle" font-size="10.5" '
            f'fill="#6b7f93">{html.escape(en)}</text>'
        )

    ov_x = grid_x + n * cell_w + 18
    ov_cx = ov_x + overall_w / 2
    lines.append(
        f'<text x="{ov_cx:.1f}" y="{top_h + col_header_h - 28:.1f}" text-anchor="middle" '
        f'font-size="13" font-weight="700" fill="#1b2c40">总胜率</text>'
    )
    lines.append(
        f'<text x="{ov_cx:.1f}" y="{top_h + col_header_h - 12:.1f}" text-anchor="middle" '
        f'font-size="10.5" fill="#6b7f93">({(n - 1) * repeats} 局)</text>'
    )

    # Matrix rows
    for r, row_model in enumerate(order):
        ry = grid_y + r * cell_h
        zh = SHORT_ZH[row_model]
        en = row_model.split(" (")[0]
        # Row label
        lines.append(
            f'<text x="{grid_x - 12}" y="{ry + cell_h / 2 - 3:.1f}" text-anchor="end" '
            f'font-size="13" font-weight="700" fill="#1b2c40">#{r + 1} {html.escape(zh)}</text>'
        )
        lines.append(
            f'<text x="{grid_x - 12}" y="{ry + cell_h / 2 + 13:.1f}" text-anchor="end" '
            f'font-size="10.5" fill="#6b7f93">{html.escape(en)}</text>'
        )

        for c, col_model in enumerate(order):
            x = grid_x + c * cell_w
            if r == c:
                lines.append(
                    f'<rect x="{x + 1}" y="{ry + 1}" width="{cell_w - 2}" height="{cell_h - 2}" '
                    f'rx="4" fill="#edf1f5" stroke="#dde4ec" stroke-width="1"/>'
                )
                lines.append(
                    f'<text x="{x + cell_w / 2:.1f}" y="{ry + cell_h / 2 + 5:.1f}" '
                    f'text-anchor="middle" font-size="13" fill="#8b9bae">—</text>'
                )
                continue
            cell = matrix[row_model][col_model]
            pct = cell["win_rate_pct"]
            bg = win_rate_color(pct)
            fg = text_color(pct)
            sub_fg = "rgba(255,255,255,0.85)" if fg == "#ffffff" else "#506478"
            rec = (
                f"{cell['wins']}-{cell['losses']}-{cell['draws']}"
                if cell["draws"]
                else f"{cell['wins']}-{cell['losses']}"
            )
            lines.append(
                f'<rect x="{x + 1}" y="{ry + 1}" width="{cell_w - 2}" height="{cell_h - 2}" '
                f'rx="4" fill="{bg}"/>'
            )
            lines.append(
                f'<text x="{x + cell_w / 2:.1f}" y="{ry + cell_h / 2 - 2:.1f}" '
                f'text-anchor="middle" font-size="13.5" font-weight="700" fill="{fg}">'
                f"{pct:.0f}%</text>"
            )
            lines.append(
                f'<text x="{x + cell_w / 2:.1f}" y="{ry + cell_h / 2 + 14:.1f}" '
                f'text-anchor="middle" font-size="10.5" fill="{sub_fg}">{rec}</text>'
            )

        # Overall column
        ov = overall[row_model]
        ov_pct = ov["win_rate_pct"]
        bg = win_rate_color(ov_pct)
        fg = text_color(ov_pct)
        sub_fg = "rgba(255,255,255,0.85)" if fg == "#ffffff" else "#506478"
        ov_rec = (
            f"{ov['wins']}-{ov['losses']}-{ov['draws']}"
            if ov["draws"]
            else f"{ov['wins']}-{ov['losses']}"
        )
        lines.append(
            f'<rect x="{ov_x + 1}" y="{ry + 1}" width="{overall_w - 2}" height="{cell_h - 2}" '
            f'rx="4" fill="{bg}" stroke="#cfd9e3" stroke-width="1"/>'
        )
        lines.append(
            f'<text x="{ov_cx:.1f}" y="{ry + cell_h / 2 - 2:.1f}" text-anchor="middle" '
            f'font-size="14" font-weight="700" fill="{fg}">{ov_pct:.1f}%</text>'
        )
        lines.append(
            f'<text x="{ov_cx:.1f}" y="{ry + cell_h / 2 + 14:.1f}" text-anchor="middle" '
            f'font-size="10.5" fill="{sub_fg}">{ov_rec}</text>'
        )

    # Legend bar
    ly = grid_y + n * cell_h + 26
    lw = 320
    lx = grid_x + (n * cell_w - lw) / 2
    lines.append(
        f'<rect x="{lx:.1f}" y="{ly}" width="{lw}" height="14" rx="7" '
        f'fill="url(#scale)" stroke="#d0d8e2" stroke-width="1"/>'
    )
    for t, label in ((0.0, "0%（劣势）"), (0.5, "50%（均势）"), (1.0, "100%（优势）")):
        tx = lx + t * lw
        lines.append(
            f'<text x="{tx:.1f}" y="{ly + 31}" text-anchor="middle" font-size="11.5" '
            f'fill="#4e6175">{label}</text>'
        )
    lines.append("</svg>")
    return "\n".join(lines)


def render_html(svg: str, order: List[str], overall: Dict[str, dict], meta: dict) -> str:
    rows_html = []
    for idx, model in enumerate(order, 1):
        ov = overall[model]
        rows_html.append(
            f"<tr><td>#{idx}</td><td><strong>{html.escape(SHORT_ZH[model])}</strong> "
            f"<span class='en'>{html.escape(model)}</span></td>"
            f"<td>{ov['wins']}-{ov['losses']}-{ov['draws']}</td>"
            f"<td><strong>{ov['win_rate_pct']:.1f}%</strong></td>"
            f"<td>{ov['avg_duration_s']:.1f}s</td></tr>"
        )
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>BA-3D-Brawl 10角色 1v1 胜率热力图</title>
<style>
  body {{ margin: 0; padding: 28px; background: #f3f6fa; color: #162436; font-family: "Microsoft YaHei", "PingFang SC", system-ui, sans-serif; }}
  .wrap {{ max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }}
  .card {{ background: #fff; border-radius: 12px; padding: 20px 24px; box-shadow: 0 4px 18px rgba(19, 34, 56, 0.06); overflow-x: auto; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 14px; }}
  th, td {{ padding: 9px 12px; border-bottom: 1px solid #e6ecf2; text-align: left; }}
  th {{ color: #54697f; font-weight: 600; background: #f8fafc; }}
  .en {{ color: #708498; font-size: 12px; margin-left: 4px; }}
  .meta {{ color: #60758a; font-size: 13px; margin: 0; }}
</style>
</head>
<body>
<div class="wrap">
  <div class="card">{svg}</div>
  <div class="card">
    <h3 style="margin:0 0 12px">角色总胜率排行</h3>
    <p class="meta" style="margin-bottom:12px">地图：天台训练场 (roof) · 45 组对阵 × {meta['repeats']} 局 = {meta['total_matches']} 局 · 爱丽丝 EX 躲避概率：{meta['laser_dodge_chance_pct']:g}% · 随机种子：{meta['seed']}</p>
    <table>
      <thead><tr><th>排名</th><th>角色</th><th>战绩 (W-L-D)</th><th>总胜率</th><th>平均对局时长</th></tr></thead>
      <tbody>{"".join(rows_html)}</tbody>
    </table>
  </div>
</div>
</body>
</html>
"""


def main() -> None:
    parser = argparse.ArgumentParser(description="Run 10-character round-robin tournament")
    parser.add_argument("--repeats", type=int, default=50, help="Games per unique pair")
    parser.add_argument("--hz", type=int, default=60, help="Simulation tick rate")
    parser.add_argument("--seed", type=int, default=20270102, help="Base RNG seed")
    parser.add_argument("--workers", type=int, default=max(1, min(os.cpu_count() or 2, 4)))
    parser.add_argument("--settings", type=Path, default=DEFAULT_SETTINGS)
    parser.add_argument("--json-out", type=Path, default=DEFAULT_JSON)
    parser.add_argument("--svg-out", type=Path, default=DEFAULT_SVG)
    parser.add_argument("--html-out", type=Path, default=DEFAULT_HTML)
    args = parser.parse_args()

    cfg = json.loads(args.settings.read_text(encoding="utf-8"))
    n = len(sim.MODELS)
    tasks = []
    pair_idx = 0
    for i in range(n):
        for j in range(i + 1, n):
            tasks.append((i, j, args.repeats, args.seed + pair_idx * 1009))
            pair_idx += 1

    t0 = time.perf_counter()
    with ProcessPoolExecutor(
        max_workers=args.workers,
        initializer=_init_worker,
        initargs=(str(args.settings), args.hz),
    ) as pool:
        pair_results = list(pool.map(_run_pair, tasks))
    elapsed = time.perf_counter() - t0

    matrix: Dict[str, Dict[str, dict]] = {m: {} for m in sim.MODELS}
    totals: Dict[str, dict] = {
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

    overall: Dict[str, dict] = {}
    for m, t in totals.items():
        overall[m] = {
            "zh": SHORT_ZH[m],
            "wins": t["wins"],
            "losses": t["losses"],
            "draws": t["draws"],
            "games": t["games"],
            "win_rate_pct": round(t["wins"] / t["games"] * 100.0, 2),
            "avg_duration_s": round(t["dur_sum"] / t["games"], 2),
        }

    order = sorted(sim.MODELS, key=lambda m: (-overall[m]["win_rate_pct"], m))
    dodge_pct = float(cfg["ai"].get("laserDodgeChance", 65))

    meta = {
        "map": "roof",
        "pairs": len(tasks),
        "repeats": args.repeats,
        "total_matches": total_matches,
        "total_timeouts": total_timeouts,
        "hz": args.hz,
        "seed": args.seed,
        "laser_dodge_chance_pct": dodge_pct,
        "elapsed_s": round(elapsed, 2),
        "workers": args.workers,
        "order": order,
        "overall": overall,
        "matrix": matrix,
    }
    args.json_out.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    svg = render_svg(order, matrix, overall, args.repeats, total_matches, elapsed, dodge_pct, args.hz)
    args.svg_out.write_text(svg, encoding="utf-8")
    args.html_out.write_text(render_html(svg, order, overall, meta), encoding="utf-8")

    print(
        f"Tournament done: {len(tasks)} pairs x {args.repeats} = {total_matches} matches | "
        f"timeouts={total_timeouts} | {elapsed:.2f}s ({args.workers} workers)"
    )
    print("\nOverall Rankings:")
    for rank, m in enumerate(order, 1):
        ov = overall[m]
        print(
            f"  #{rank:2d} {SHORT_ZH[m]:<4} ({m:<21}) "
            f"{ov['wins']:3d}-{ov['losses']:3d}-{ov['draws']:2d}  "
            f"{ov['win_rate_pct']:5.1f}%  avg={ov['avg_duration_s']:4.1f}s"
        )
    print(f"\nSaved: {args.json_out}")
    print(f"Saved: {args.svg_out}")
    print(f"Saved: {args.html_out}")


if __name__ == "__main__":
    main()
