#!/usr/bin/env python3
"""Actual cycle-accurate DPS tester and Tankiness (EHP) evaluator for BA-3D-Brawl.

Simulates each of the 10 characters firing against a standardized target using
the exact weapon/EX timelines, crouch bonuses, reload durations, and damage
formulas from web/combat.js and training-settings.json.

Tests two modes across multiple hit rates (default: 100%, 80%, 60%, 40%):
  1. No-EX (pure primary weapon cycle, crouching whenever canKneel is true)
  2. With-EX (full steady-state rotation including EX skills & Miyako def-down)

Also computes a transparent, comparable Tankiness (EHP) metric incorporating:
  - Base HP and Defense (100 / (100 + def) damage formula)
  - EX-cast defense bonus (global.exDefenseBonus = +100% during EX cast lock)
  - Character defensive mechanics (Miyako EX armor shield, Hoshino 02 frontal
    shield + 02 EX dash buff)
  - Standardized medkit heal contribution (training-settings.json heal=150)
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Dict, List, Tuple

import sim

HERE = Path(__file__).resolve().parent
DEFAULT_SETTINGS = sim.DEFAULT_SETTINGS
DEFAULT_OUTPUT = HERE / "dps_results.json"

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


def ex_cast_duration(model: str, ch: dict, rules: dict, shield_form: bool = True) -> float:
    """Actual seconds the character stays locked in EX before recovery-interrupt."""
    anim_speed = rules["animationSpeed"]
    if model == "Rio (Battle)":
        return ch["time1"] / (ch["exFireRate"] * anim_speed)
    if model == "Arisu (Battle)":
        # laserRadius allows immediate interrupt after placement in combat.js exFinished.
        return 0.05 / anim_speed
    if model == "Hoshino (Battle)" and shield_form:
        clip_dur = sim.CLIP_DURATIONS[model]["Exs02"]
        end_t = clip_dur - ch.get("exEndMargin", 0.08)
        rec = 27.0 / 30.0
        target_t = min(end_t, max(ch["dashDuration"], rec))
        return target_t / (ch["dashAnimSpeed"] * anim_speed)
    clip_dur = sim.CLIP_DURATIONS[model]["Exs01" if model == "Hoshino (Battle)" else "Exs"]
    end_t = clip_dur - ch.get("exEndMargin", 0.08)
    rec = sim.RECOVERY_FRAMES[model] / 30.0
    events = sim.build_ex_events(model, ch)
    if model == "Azusa":
        # Runs at exFireRate until `until`, then exAnimSpeed to recovery.
        until = ch["until"]
        t_fire = until / (ch["exFireRate"] * anim_speed)
        rem = max(0.0, min(end_t, rec) - until)
        return t_fire + rem / (ch["exAnimSpeed"] * anim_speed)
    if events:
        last_ev = events[-1][0]
        target_t = min(end_t, max(last_ev, rec))
    else:
        target_t = min(end_t, rec)
    rate = ch.get("exFireRate", ch["exAnimSpeed"])
    return target_t / (rate * anim_speed)


def raw_hit(
    power: float,
    bonus: float,
    target_def: float,
    armor: float,
    penetration: float = 0.0,
    weaken: float = 0.0,
    pellets: int = 1,
) -> float:
    eff_def = target_def * (1.0 - penetration) * (1.0 - weaken)
    return float(sim.hit_power(power, bonus, eff_def, armor, pellets))


def simulate_dps(
    model: str,
    cfg: dict,
    accuracy: float,
    with_ex: bool,
    target_def: float,
    duration: float = 600.0,
    hz: int = 100,
    hoshino_form: str = "02",
) -> dict:
    """Deterministic time-stepped DPS measurement against a single target."""
    rules = cfg["global"]
    ch = cfg[model]
    armor = float(rules["armor"])
    anim_speed = float(rules["animationSpeed"])
    battle = model == "Hoshino (Battle)"
    can_kneel = (not battle) and (model != "Arisu (Battle)")
    # Prioritize crouch/braced bonus whenever the character supports it.
    bonus = (ch["bonus"] / 100.0) if (can_kneel or model == "Arisu (Battle)" and ch["bonus"] > 0) else 0.0
    if can_kneel:
        bonus = ch["bonus"] / 100.0

    raise_dur = (min(rules["raise"], 0.05) if battle else rules["raise"]) / anim_speed
    reload_clip = (
        sim.CLIP_DURATIONS[model]["reload02" if hoshino_form == "02" else "reload01"]
        if battle
        else sim.CLIP_DURATIONS[model]["reload"]
    )
    reload_dur = reload_clip / (ch["reload"] * anim_speed)
    interval = 60.0 / ch["rpm"]
    burst_size = int(ch.get("burstSize", 0))
    burst_pause = float(ch.get("burstPause", 0.0))
    capacity = int(ch["capacity"])
    pellets = int(ch.get("pellets", 1))
    ex_events = sim.build_ex_events(model, ch)
    cast_dur = ex_cast_duration(model, ch, rules, shield_form=(hoshino_form == "02"))

    dt = 1.0 / hz
    t = 0.0
    ammo = capacity
    delay = 0.0
    raise_left = raise_dur
    reload_left = 0.0
    burst_count = 0
    burst_wait = 0.0
    ex_cd = 0.0
    ex_lock = 0.0
    ex_clock = 0.0
    ex_step = 0
    weaken_left = 0.0
    weaken_val = 0.0

    # Active background summons (Rio) and lasers (Arisu)
    summons: List[Tuple[float, int]] = []  # (clock, step)
    lasers: List[Tuple[float, int]] = []  # (clock, ticks)
    laser_dur = ch.get("laserDuration", 2.0)
    laser_delay = ch.get("laserDelay", 2.0)
    laser_itv = ch.get("laserInterval", 0.2)
    laser_max_ticks = int((laser_dur - 1e-6) / laser_itv) + 1

    total_dmg = 0.0
    normal_dmg = 0.0
    ex_dmg = 0.0
    ex_casts = 0
    total_shots = 0

    while t < duration:
        t += dt
        if weaken_left > 0.0:
            weaken_left = max(0.0, weaken_left - dt)
            if weaken_left <= 0.0:
                weaken_val = 0.0

        ex_cd = max(0.0, ex_cd - dt)
        delay = max(0.0, delay - dt)
        burst_wait = max(0.0, burst_wait - dt)

        # Background Himari summon (Rio Battle)
        if summons:
            nxt_summons = []
            for s_clk, s_stp in summons:
                s_clk += dt * ch["exFireRate"] * anim_speed
                while s_stp < len(ex_events) and s_clk >= ex_events[s_stp][0]:
                    d = raw_hit(ch["exPower"], 0.0, target_def, armor, weaken=weaken_val) * accuracy
                    ex_dmg += d
                    total_dmg += d
                    s_stp += 1
                if s_stp < len(ex_events):
                    nxt_summons.append((s_clk, s_stp))
            summons = nxt_summons

        # Background Arisu laser
        if lasers:
            nxt_lasers = []
            for l_clk, l_tks in lasers:
                l_clk += dt * anim_speed
                age = l_clk - laser_delay
                while l_tks < laser_max_ticks and age >= l_tks * laser_itv:
                    d = raw_hit(ch["exPower"], 0.0, target_def, armor, weaken=weaken_val) * accuracy
                    ex_dmg += d
                    total_dmg += d
                    l_tks += 1
                if l_tks < laser_max_ticks:
                    nxt_lasers.append((l_clk, l_tks))
            lasers = nxt_lasers

        # Ongoing EX cast lock
        if ex_lock > 0.0:
            ex_lock = max(0.0, ex_lock - dt)
            ex_clock += dt * ch.get("exFireRate", ch["exAnimSpeed"]) * anim_speed
            if model not in ("Rio (Battle)", "Arisu (Battle)") and not (
                battle and hoshino_form == "02"
            ):
                while ex_step < len(ex_events) and ex_clock >= ex_events[ex_step][0]:
                    ev_t, weapon = ex_events[ex_step]
                    if model == "Azusa" and ev_t > ch["until"]:
                        break
                    pen = ch["penetration"] / 100.0 if model == "Azusa" else 0.0
                    pwr = ch["exPistolPower"] if weapon == "pistol" else ch["exPower"]
                    pel = pellets if (weapon == "fire_01" and battle) else 1
                    d = raw_hit(pwr, 0.0, target_def, armor, pen, weaken_val, pel) * accuracy
                    if ch.get("blastRadius") and ex_step == len(ex_events) - 1:
                        d += (
                            raw_hit(ch["blastPower"], 0.0, target_def, armor, 0.0, weaken_val)
                            * accuracy
                        )
                    ex_dmg += d
                    total_dmg += d
                    ex_step += 1
            if ex_lock <= 0.0:
                raise_left = raise_dur
            continue

        # Start EX if available and enabled
        if with_ex and ex_cd <= 0.0 and delay <= 0.0 and reload_left <= 0.0:
            ex_casts += 1
            ex_lock = cast_dur
            ex_clock = 0.0
            ex_step = 0
            burst_count = 0
            burst_wait = 0.0
            if battle and hoshino_form == "02":
                ex_cd = ch["dashCooldown"]
            else:
                ex_cd = ch["cooldown"]
            if model == "Miyako":
                weaken_val = ch["defenseDown"] / 100.0
                weaken_left = ch["weakenSeconds"]
            elif model == "Rio (Battle)":
                summons.append((0.0, 0))
            elif model == "Arisu (Battle)":
                lasers.append((0.0, 0))
            continue

        # Reloading
        if reload_left > 0.0:
            reload_left = max(0.0, reload_left - dt)
            if reload_left <= 0.0:
                ammo = capacity
                raise_left = raise_dur
                burst_count = 0
                burst_wait = 0.0
            continue

        if ammo <= 0 and delay <= 0.0:
            reload_left = reload_dur
            # Hoshino 01 fires 8 pistol rounds during reload (01_Public01)
            if battle and hoshino_form == "01":
                p_dmg = (
                    8
                    * raw_hit(ch["pistol"], 0.0, target_def, armor, weaken=weaken_val)
                    * accuracy
                )
                normal_dmg += p_dmg
                total_dmg += p_dmg
            continue

        # Raising weapon
        if raise_left > 0.0:
            raise_left = max(0.0, raise_left - dt)
            continue

        # Primary fire
        if ammo > 0 and delay <= 0.0 and burst_wait <= 0.0:
            d = raw_hit(ch["power"], bonus, target_def, armor, 0.0, weaken_val, pellets) * accuracy
            normal_dmg += d
            total_dmg += d
            total_shots += 1
            ammo -= 1
            delay = interval
            if burst_size > 0 and burst_pause > interval:
                burst_count += 1
                if burst_count >= burst_size:
                    burst_count = 0
                    if ammo > 0:
                        burst_wait = burst_pause

    return {
        "dps": round(total_dmg / duration, 1),
        "normal_dps": round(normal_dmg / duration, 1),
        "ex_dps": round(ex_dmg / duration, 1),
        "ex_casts": ex_casts,
        "crouch_bonus_pct": round(bonus * 100, 1),
        "can_kneel": can_kneel,
    }


def compute_tankiness(model: str, cfg: dict, duel_window_s: float = 35.0) -> dict:
    """Compute transparent, comparable Tankiness (EHP) metrics for each character.

    Components (using actual combat.js damage formula armor=100):
      1. base_ehp:       HP * (1 + def / 100)
      2. ex_def_uptime:  fraction of time spent in EX cast with exDefenseBonus (+100%)
      3. ex_def_ehp:     HP / [(1 - u)*(100/(100+def)) + u*(100/(100+2*def))]
      4. shield_ehp:     Miyako EX shield (400 post-mitigation HP per 22s CD) scaled by
                         expected casts in the standardized duel window (window / cooldown),
                         converted back to pre-mitigation raw damage EHP via (ehp / hp).
      5. hoshino_shield: Hoshino 02 frontal shield + 02 EX dash buff (6s/10s=60% uptime):
                         effective def = 0.6*60 + 0.4*50 = 56, effective reduction =
                         0.6*70% + 0.4*50% = 62% when facing enemy & guarding.
                         Reports realistic 50% guard-coverage AND 100% pure-frontal bound.
      6. heal_ehp:       1 standard medkit (150 HP) converted to raw EHP via (ehp / hp).
    """
    rules = cfg["global"]
    ch = cfg[model]
    hp = float(ch["hp"])
    defense = float(ch["defense"])
    armor = float(rules["armor"])
    ex_def_bonus = float(rules.get("exDefenseBonus", 100.0)) / 100.0
    heal = float(ch.get("heal", 0.0))

    base_ehp = hp * (1.0 + defense / armor)
    battle = model == "Hoshino (Battle)"

    cd = float(ch["dashCooldown"] if battle else ch["cooldown"])
    cast_t = ex_cast_duration(model, ch, rules, shield_form=True)
    ex_def_uptime = min(1.0, cast_t / cd) if cd > 0 else 0.0

    # Weighted damage-taken multiplier including global EX defense bonus.
    dmg_mult_normal = armor / (armor + defense)
    dmg_mult_ex = armor / (armor + defense * (1.0 + ex_def_bonus))
    avg_dmg_mult = (1.0 - ex_def_uptime) * dmg_mult_normal + ex_def_uptime * dmg_mult_ex
    eff_ehp_factor = 1.0 / avg_dmg_mult  # raw damage needed per 1 HP

    mech_note = "EX 期间防御翻倍"
    mechanic_ehp = hp * eff_ehp_factor
    frontal_100_ehp = None
    shield_uptime = 0.0

    if model == "Miyako":
        # Armor absorbs post-mitigation damage directly.
        # In a 35s duel starting ready, expect ~1 + floor((35-12)/22) or continuous 35/22 = 1.59 casts.
        expected_shields = duel_window_s / cd
        shield_hp = ch["shieldPoints"] * expected_shields
        mechanic_ehp = (hp + shield_hp) * eff_ehp_factor
        mech_note = f"EX 护甲 +{ch['shieldPoints']} ({ch['shieldSeconds']}s/{cd:g}s ≈ {expected_shields:.2f}次)"
    elif battle:
        buff_uptime = min(1.0, ch["dashBuffTime"] / cd)
        eff_def_buff = defense * (1.0 + ch["dashDefense"] / 100.0)
        mult_base = armor / (armor + defense)
        mult_buff = armor / (armor + eff_def_buff)
        avg_def_mult = (1.0 - buff_uptime) * mult_base + buff_uptime * mult_buff
        # Effective frontal reduction during shield-buff uptime vs normal 02 stance.
        eff_red_when_guarded = (
            buff_uptime * (ch["dashShieldReduction"] / 100.0)
            + (1.0 - buff_uptime) * (ch["shieldReduction"] / 100.0)
        )
        # In 1v1 combat, AI alternates between sprinting (unshielded) and shooting/reloading (shielded).
        guard_coverage = 0.50
        avg_shield_mult_50 = 1.0 - guard_coverage * eff_red_when_guarded
        avg_shield_mult_100 = 1.0 - eff_red_when_guarded
        eff_ehp_factor = 1.0 / (avg_def_mult * avg_shield_mult_50)
        mechanic_ehp = hp * eff_ehp_factor
        frontal_100_ehp = (hp + heal) / (avg_def_mult * avg_shield_mult_100)
        shield_uptime = buff_uptime
        mech_note = (
            f"02 持盾减伤 50%→70% (冲刺覆盖 {buff_uptime*100:.0f}% · 防+{ch['dashDefense']}%) · 按 50% 正面格挡计"
        )
    elif model == "Arisu (Battle)":
        mech_note = "无额外减伤/护甲（EX 可立即打断移动）"

    # Standardized 1 medkit in a typical duel
    heal_ehp = heal * eff_ehp_factor
    total_ehp = mechanic_ehp + heal_ehp

    return {
        "hp": int(hp),
        "defense": int(defense),
        "base_ehp": round(base_ehp, 1),
        "ex_def_uptime_pct": round(ex_def_uptime * 100, 1),
        "mechanic_ehp": round(mechanic_ehp, 1),
        "heal_ehp": round(heal_ehp, 1),
        "total_ehp": round(total_ehp, 1),
        "frontal_100_ehp": round(frontal_100_ehp, 1) if frontal_100_ehp is not None else None,
        "mech_note": mech_note,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Actual DPS & Tankiness evaluator")
    parser.add_argument("--settings", type=Path, default=DEFAULT_SETTINGS)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--target-def", type=float, default=None, help="Override target defense")
    parser.add_argument("--duration", type=float, default=600.0, help="Measurement window (s)")
    parser.add_argument("--acc", default="100,80,60,40", help="Comma-separated hit rates (%)")
    parser.add_argument("--duel-window", type=float, default=35.0, help="Window for shield EHP (s)")
    args = parser.parse_args()

    cfg = json.loads(args.settings.read_text(encoding="utf-8"))
    accuracies = [float(x.strip()) / 100.0 for x in args.acc.split(",") if x.strip()]
    avg_def = sum(cfg[m]["defense"] for m in sim.MODELS) / len(sim.MODELS)
    target_def = args.target_def if args.target_def is not None else avg_def

    rows = []
    for m in sim.MODELS:
        no_ex = {}
        with_ex = {}
        for acc in accuracies:
            key = f"{round(acc * 100)}%"
            no_ex[key] = simulate_dps(m, cfg, acc, False, target_def, args.duration)
            with_ex[key] = simulate_dps(m, cfg, acc, True, target_def, args.duration)
        tank = compute_tankiness(m, cfg, args.duel_window)
        row = {
            "model": m,
            "zh": SHORT_ZH[m],
            "crouch_bonus_pct": no_ex[f"{round(accuracies[0] * 100)}%"]["crouch_bonus_pct"],
            "can_kneel": no_ex[f"{round(accuracies[0] * 100)}%"]["can_kneel"],
            "no_ex": no_ex,
            "with_ex": with_ex,
            "tankiness": tank,
        }
        if m == "Hoshino (Battle)":
            row["hoshino_01_ref"] = {
                "no_ex_100": simulate_dps(m, cfg, 1.0, False, target_def, args.duration, hoshino_form="01"),
                "with_ex_100": simulate_dps(m, cfg, 1.0, True, target_def, args.duration, hoshino_form="01"),
            }
        rows.append(row)

    # Normalize tankiness index (average = 100)
    avg_ehp = sum(r["tankiness"]["total_ehp"] for r in rows) / len(rows)
    for r in rows:
        r["tankiness"]["index"] = round(r["tankiness"]["total_ehp"] / avg_ehp * 100.0, 1)

    # Also compute Arisu effective DPS when AI laser dodge = 65%
    arisu_dodge_eff = {}
    for acc in accuracies:
        key = f"{round(acc * 100)}%"
        r_no = simulate_dps("Arisu (Battle)", cfg, acc, False, target_def, args.duration)
        r_ex = simulate_dps("Arisu (Battle)", cfg, acc, True, target_def, args.duration)
        dodge_rate = cfg["ai"].get("laserDodgeChance", 65.0) / 100.0
        eff_ex_dps = r_ex["normal_dps"] + r_ex["ex_dps"] * (1.0 - dodge_rate)
        arisu_dodge_eff[key] = round(eff_ex_dps, 1)

    output = {
        "target_def": target_def,
        "armor": cfg["global"]["armor"],
        "ex_defense_bonus_pct": cfg["global"]["exDefenseBonus"],
        "duration_s": args.duration,
        "duel_window_s": args.duel_window,
        "accuracies_pct": [round(a * 100) for a in accuracies],
        "avg_total_ehp": round(avg_ehp, 1),
        "arisu_with_dodge_dps": arisu_dodge_eff,
        "rows": rows,
    }
    args.output.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # Print crisp console tables
    acc_keys = [f"{round(a * 100)}%" for a in accuracies]
    print(f"Benchmark: targetDef={target_def:.1f} (10-char avg) | armor={cfg['global']['armor']} | duration={args.duration:.0f}s | crouch priority ON")
    print("\n=== DPS (不含 EX / 纯普攻) ===")
    hdr = f"{'角色':<22} {'蹲射':>5} " + " ".join(f"{k:>8}" for k in acc_keys)
    print(hdr)
    print("-" * len(hdr))
    for r in sorted(rows, key=lambda x: -x["no_ex"][acc_keys[0]]["dps"]):
        b = f"+{r['crouch_bonus_pct']:g}%" if r["crouch_bonus_pct"] > 0 else "—"
        vals = " ".join(f"{r['no_ex'][k]['dps']:8.1f}" for k in acc_keys)
        print(f"{r['zh'] + ' ' + r['model'].split(' (')[0]:<22} {b:>5} {vals}")

    print("\n=== DPS (含 EX / 实战循环) ===")
    print(hdr)
    print("-" * len(hdr))
    for r in sorted(rows, key=lambda x: -x["with_ex"][acc_keys[0]]["dps"]):
        b = f"+{r['crouch_bonus_pct']:g}%" if r["crouch_bonus_pct"] > 0 else "—"
        vals = " ".join(f"{r['with_ex'][k]['dps']:8.1f}" for k in acc_keys)
        print(f"{r['zh'] + ' ' + r['model'].split(' (')[0]:<22} {b:>5} {vals}")

    print("\n=== 坦度参数 (EHP，基准均值为 100 指数) ===")
    thdr = f"{'角色':<22} {'HP':>5} {'防御':>4} {'基础EHP':>8} {'EX防覆盖':>7} {'机制EHP':>8} {'综合EHP':>8} {'指数':>6}"
    print(thdr)
    print("-" * len(thdr))
    for r in sorted(rows, key=lambda x: -x["tankiness"]["total_ehp"]):
        tk = r["tankiness"]
        print(
            f"{r['zh'] + ' ' + r['model'].split(' (')[0]:<22} "
            f"{tk['hp']:>5} {tk['defense']:>4} {tk['base_ehp']:>8.0f} "
            f"{tk['ex_def_uptime_pct']:>6.1f}% {tk['mechanic_ehp']:>8.0f} "
            f"{tk['total_ehp']:>8.0f} {tk['index']:>6.1f}"
        )

    h_row = next(r for r in rows if r["model"] == "Hoshino (Battle)")
    print(f"\nNote: 星野 02 正面 100% 满格挡理论上限综合 EHP = {h_row['tankiness']['frontal_100_ehp']:.0f}")
    print(f"Note: 爱丽丝激光按 65% 躲避率折算后含 EX DPS = {arisu_dodge_eff}")
    print(f"Note: 星野 01 进攻形态参考 (100% 命中): 不含EX={h_row['hoshino_01_ref']['no_ex_100']['dps']} / 含EX={h_row['hoshino_01_ref']['with_ex_100']['dps']}")
    print(f"Saved: {args.output}")


if __name__ == "__main__":
    main()
