#!/usr/bin/env python3
"""Headless 1v1 battle simulator for BA-3D-Brawl on the simplest map (roof).

Mirrors combat rules, weapon timelines, projectile sweeping, cover/navigation,
and AI behavior from web/combat.js, web/shots.js, web/ai.js, web/laser.js,
web/roof.js, and web/navigation.js without any browser or WebGL overhead.
"""

from __future__ import annotations

import argparse
import heapq
import json
import math
import random
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SETTINGS = ROOT / "training-settings.json"
DEFAULT_OUTPUT = Path(__file__).resolve().parent / "results.json"

MODELS = [
    "Saori",
    "Azusa",
    "Mika",
    "Hoshino (Battle)",
    "Neru (School Uniform)",
    "Miyako",
    "Hina",
    "Aru",
    "Rio (Battle)",
    "Arisu (Battle)",
]

ZH_NAMES = {
    "Saori": "纱织",
    "Azusa": "梓",
    "Mika": "未花",
    "Hoshino (Battle)": "星野（战斗）",
    "Neru (School Uniform)": "尼禄（校服）",
    "Miyako": "宫子",
    "Hina": "日奈",
    "Aru": "阿露",
    "Rio (Battle)": "莉音（战斗）",
    "Arisu (Battle)": "爱丽丝（战斗）",
}

# Exact clip durations extracted from models/*.glb (seconds at 1.0x speed).
CLIP_DURATIONS = {
    "Saori": {"Exs": 4.0, "reload": 1.8},
    "Azusa": {"Exs": 3.6333, "reload": 1.8667},
    "Mika": {"Exs": 5.9, "reload": 2.2},
    "Hoshino (Battle)": {
        "Exs01": 6.3333,
        "Exs02": 2.6,
        "reload01": 3.3333,
        "reload02": 1.8333,
        "Switch": 3.0,
    },
    "Neru (School Uniform)": {"Exs": 7.6333, "reload": 2.0},
    "Miyako": {"Exs": 1.3667, "reload": 1.9333},
    "Hina": {"Exs": 5.7333, "reload": 2.6667},
    "Aru": {"Exs": 4.3333, "reload": 2.3333},
    "Rio (Battle)": {"Exs": 5.5, "reload": 2.6667},
    "Arisu (Battle)": {"Exs": 4.0, "reload": 2.2},
}

RECOVERY_FRAMES = {
    "Saori": 86,
    "Azusa": 43,
    "Mika": 88,
    "Hoshino (Battle)": 83,
    "Neru (School Uniform)": 186,
    "Miyako": 23,
    "Aru": 40,
    "Arisu (Battle)": 105,
    "Hina": 158,
}

# Exact obstacle layout from web/roof.js: (x, z, w, d)
ROOF_OBSTACLES = [
    (-3.0, -3.0, 2.7, 1.1),
    (3.0, -4.0, 1.3, 1.3),
    (4.3, -4.0, 1.3, 1.3),
    (-5.0, 2.0, 1.3, 1.3),
    (4.0, 2.0, 1.2, 2.6),
    (-3.0, 7.0, 2.7, 1.1),
    (6.0, 7.0, 1.3, 1.3),
    (0.0, -8.0, 2.7, 1.1),
]

ROOF_SPAWNS = [(0.0, -5.5), (-1.5, -5.0), (1.5, -5.0)]
ROOF_WATCH_START = (0.0, 3.0)

ROOF_LIMIT = 9.55
WALK_PAD = 0.24
MEDKIT_DURATION = 2.5
EX_TRACK_MAX_ANGLE_RAD = math.radians(35.0)
EX_TRACK_SPEED = 2.8
ESCAPE_ANGLES = [
    math.radians(d) for d in (0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180)
]
GOLDEN_ANGLE = math.pi * (3.0 - math.sqrt(5.0))


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def angle_diff(a: float, b: float) -> float:
    d = b - a
    return math.atan2(math.sin(d), math.cos(d))


def v_norm(x: float, y: float, z: float) -> Tuple[float, float, float]:
    n = math.sqrt(x * x + y * y + z * z)
    if n < 1e-12:
        return (0.0, 0.0, 0.0)
    inv = 1.0 / n
    return (x * inv, y * inv, z * inv)


def cross(
    ax: float, ay: float, az: float, bx: float, by: float, bz: float
) -> Tuple[float, float, float]:
    return (ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx)


def ray_aabb(
    ox: float,
    oy: float,
    oz: float,
    dx: float,
    dy: float,
    dz: float,
    minx: float,
    miny: float,
    minz: float,
    maxx: float,
    maxy: float,
    maxz: float,
    max_t: float,
) -> Optional[float]:
    if minx <= ox <= maxx and miny <= oy <= maxy and minz <= oz <= maxz:
        return 0.0
    tmin = 0.0
    tmax = max_t
    if abs(dx) < 1e-12:
        if ox < minx or ox > maxx:
            return None
    else:
        inv = 1.0 / dx
        t1 = (minx - ox) * inv
        t2 = (maxx - ox) * inv
        if t1 > t2:
            t1, t2 = t2, t1
        if t1 > tmin:
            tmin = t1
        if t2 < tmax:
            tmax = t2
        if tmin > tmax:
            return None
    if abs(dy) < 1e-12:
        if oy < miny or oy > maxy:
            return None
    else:
        inv = 1.0 / dy
        t1 = (miny - oy) * inv
        t2 = (maxy - oy) * inv
        if t1 > t2:
            t1, t2 = t2, t1
        if t1 > tmin:
            tmin = t1
        if t2 < tmax:
            tmax = t2
        if tmin > tmax:
            return None
    if abs(dz) < 1e-12:
        if oz < minz or oz > maxz:
            return None
    else:
        inv = 1.0 / dz
        t1 = (minz - oz) * inv
        t2 = (maxz - oz) * inv
        if t1 > t2:
            t1, t2 = t2, t1
        if t1 > tmin:
            tmin = t1
        if t2 < tmax:
            tmax = t2
        if tmin > tmax:
            return None
    return tmin if 0.0 <= tmin <= max_t else None


# Solid boxes used by web/shots.js (y in [-0.01, 0.77], w+0.06, d+0.06)
ROOF_SOLIDS = [
    (x - (w + 0.06) * 0.5, -0.01, z - (d + 0.06) * 0.5, x + (w + 0.06) * 0.5, 0.77, z + (d + 0.06) * 0.5)
    for (x, z, w, d) in ROOF_OBSTACLES
]


def can_stand_at(x: float, z: float) -> bool:
    if abs(x) > ROOF_LIMIT or abs(z) > ROOF_LIMIT:
        return False
    for ox, oz, w, d in ROOF_OBSTACLES:
        if abs(x - ox) < w * 0.5 + WALK_PAD and abs(z - oz) < d * 0.5 + WALK_PAD:
            return False
    return True


def has_cover(
    fx: float, fy: float, fz: float, tx: float, ty: float, tz: float
) -> bool:
    dx = tx - fx
    dy = ty - fy
    dz = tz - fz
    dist = math.sqrt(dx * dx + dy * dy + dz * dz)
    if dist < 1e-9:
        return False
    inv = 1.0 / dist
    ndx, ndy, ndz = dx * inv, dy * inv, dz * inv
    for minx, miny, minz, maxx, maxy, maxz in ROOF_SOLIDS:
        t = ray_aabb(fx, fy, fz, ndx, ndy, ndz, minx, miny, minz, maxx, maxy, maxz, dist)
        if t is not None:
            return True
    return False


def has_line_of_sight(
    fx: float, fy: float, fz: float, tx: float, ty: float, tz: float, max_range: float
) -> bool:
    dx = tx - fx
    dy = ty - fy
    dz = tz - fz
    dist_sq = dx * dx + dy * dy + dz * dz
    limit_sq = dist_sq - 0.04
    if limit_sq > max_range * max_range:
        return False
    if limit_sq <= 0.0:
        return True
    dist = math.sqrt(dist_sq)
    inv = 1.0 / dist
    ndx, ndy, ndz = dx * inv, dy * inv, dz * inv
    limit = math.sqrt(limit_sq)
    for minx, miny, minz, maxx, maxy, maxz in ROOF_SOLIDS:
        t = ray_aabb(fx, fy, fz, ndx, ndy, ndz, minx, miny, minz, maxx, maxy, maxz, limit)
        if t is not None:
            return False
    return True


def scenery_hit_dist(
    ox: float, oy: float, oz: float, dx: float, dy: float, dz: float, max_range: float
) -> Tuple[float, bool]:
    best = max_range
    hit = False
    if dy < -1e-9:
        t_floor = -oy / dy
        if 0.0 <= t_floor <= best:
            gx = ox + dx * t_floor
            gz = oz + dz * t_floor
            if abs(gx) <= 10.0 and abs(gz) <= 10.0:
                best = t_floor
                hit = True
    for minx, miny, minz, maxx, maxy, maxz in ROOF_SOLIDS:
        t = ray_aabb(ox, oy, oz, dx, dy, dz, minx, miny, minz, maxx, maxy, maxz, best)
        if t is not None and t < best:
            best = t
            hit = True
    return best, hit


def pick_spawn(occupied: List[Tuple[float, float]], spacing: float) -> Tuple[float, float]:
    candidates = list(ROOF_SPAWNS)
    cx, cz = candidates[0]
    for i in range(16):
        a = i * math.pi / 8.0
        for r in (6.0, 4.0, 8.0, 2.0, 10.0):
            candidates.append((cx + math.cos(a) * r, cz + math.sin(a) * r))
    sp = spacing
    while sp >= 0.5:
        for x, z in candidates:
            if can_stand_at(x, z) and all(math.hypot(x - ox, z - oz) >= sp for ox, oz in occupied):
                return (x, z)
        sp *= 0.7
    return (0.0, -5.5)


class RoofNav:
    """0.5m navigation grid mirroring web/navigation.js."""

    def __init__(self, extent: float = 10.0) -> None:
        self.half = math.ceil(extent * 2) + 1
        self.width = 2 * self.half + 1
        self.size = self.width * self.width
        w = self.width
        self.offsets = [1, -1, w, -w, w + 1, w - 1, 1 - w, -w - 1]
        self.points: List[Optional[Tuple[float, float]]] = [None] * self.size
        self.links = [0] * self.size
        self.edge = [False] * self.size
        for j in range(1, w - 1):
            for i in range(1, w - 1):
                x = (i - self.half) * 0.5
                z = (j - self.half) * 0.5
                if can_stand_at(x, z):
                    self.points[j * w + i] = (x, z)
        for idx in range(self.size):
            p = self.points[idx]
            if p is None:
                continue
            mask = 0
            for d, off in enumerate(self.offsets):
                q = self.points[idx + off]
                if q is None:
                    continue
                if d >= 4:
                    p1 = self.points[idx + self.offsets[d % 2]]
                    p2 = self.points[idx + self.offsets[2 if d < 6 else 3]]
                    if p1 is None or p2 is None:
                        continue
                if self.clear(p[0], p[1], q[0], q[1]):
                    mask |= 1 << d
            self.links[idx] = mask
            self.edge[idx] = mask != 255

    def index(self, x: float, z: float) -> int:
        return (round(z * 2) + self.half) * self.width + round(x * 2) + self.half

    def clear(self, ax: float, az: float, bx: float, bz: float, limit: float = math.inf) -> bool:
        dist = math.hypot(bx - ax, bz - az)
        frac = min(1.0, limit / (dist or 1.0))
        n = max(1, math.ceil((dist * frac) / 0.16))
        x, z = ax, az
        for i in range(1, n + 1):
            t = i * frac / n
            nx = ax + (bx - ax) * t
            nz = az + (bz - az) * t
            if not (can_stand_at(nx, z) and can_stand_at(x, nz) and can_stand_at(nx, nz)):
                return False
            x, z = nx, nz
        return True

    def nearest(self, px: float, pz: float) -> int:
        base = self.index(px, pz)
        best = -1
        min_d = math.inf
        for j in (-1, 0, 1):
            for i in (-1, 0, 1):
                idx = base + j * self.width + i
                if idx < 0 or idx >= self.size:
                    continue
                q = self.points[idx]
                if q is None:
                    continue
                d = (q[0] - px) ** 2 + (q[1] - pz) ** 2
                if d < min_d and self.clear(px, pz, q[0], q[1]):
                    best = idx
                    min_d = d
        return best

    def _reconstruct(
        self, idx: int, parent: Dict[int, int], ox: float, oz: float
    ) -> List[Tuple[float, float]]:
        if idx < 0:
            return []
        route: List[Tuple[float, float]] = []
        cur = idx
        while cur >= 0:
            pt = self.points[cur]
            if pt is not None:
                route.append(pt)
            cur = parent.get(cur, -1)
        route.reverse()
        smooth: List[Tuple[float, float]] = []
        fx, fz = ox, oz
        i = 0
        while i < len(route):
            j = min(i + 5, len(route) - 1)
            while j > i and not self.clear(fx, fz, route[j][0], route[j][1]):
                j -= 1
            fx, fz = route[j]
            if (fx - ox) ** 2 + (fz - oz) ** 2 > 0.0001:
                smooth.append((fx, fz))
            i = j + 1
        return smooth

    def approach(self, ax: float, az: float, bx: float, bz: float) -> List[Tuple[float, float]]:
        start = self.nearest(ax, az)
        goal = self.nearest(bx, bz)
        if start < 0 or goal < 0 or start == goal:
            return []
        tx, tz = self.points[goal]  # type: ignore[misc]
        heap = [(0.0, start)]
        cost = {start: 0.0}
        parent = {start: -1}
        closed = set()
        for _ in range(1800):
            if not heap:
                break
            _, idx = heapq.heappop(heap)
            if idx in closed:
                continue
            closed.add(idx)
            if idx == goal:
                return self._reconstruct(idx, parent, ax, az)
            g0 = cost[idx]
            mask = self.links[idx]
            for d, off in enumerate(self.offsets):
                if not (mask & (1 << d)):
                    continue
                nxt = idx + off
                if nxt in closed:
                    continue
                g = g0 + (0.5 if d < 4 else 0.7071067811865476)
                if g < cost.get(nxt, math.inf):
                    cost[nxt] = g
                    parent[nxt] = idx
                    qx, qz = self.points[nxt]  # type: ignore[misc]
                    heapq.heappush(heap, (g + math.hypot(qx - tx, qz - tz), nxt))
        return []

    def cover(self, ax: float, az: float, evaluate) -> Tuple[List[Tuple[float, float]], bool]:
        start = self.nearest(ax, az)
        if start < 0:
            return ([], False)
        heap = [(0.0, start)]
        cost = {start: 0.0}
        parent = {start: -1}
        closed = set()
        best = -1
        best_score = -math.inf
        best_peek = False
        checked = 0
        for _ in range(550):
            if not heap:
                break
            _, idx = heapq.heappop(heap)
            if idx in closed:
                continue
            closed.add(idx)
            g0 = cost[idx]
            if g0 > 7.5:
                break
            if idx != start and (self.edge[idx] or g0 <= 1.1):
                p = self.points[idx]
                par = self.points[parent[idx]]
                val, peek = evaluate(p, g0, par)  # type: ignore[arg-type]
                if val > best_score:
                    best_score = val
                    best = idx
                    best_peek = peek
                checked += 1
                if checked >= 26 or best_score >= 95:
                    break
            mask = self.links[idx]
            for d, off in enumerate(self.offsets):
                if not (mask & (1 << d)):
                    continue
                nxt = idx + off
                if nxt in closed:
                    continue
                g = g0 + (0.5 if d < 4 else 0.7071067811865476)
                if g < cost.get(nxt, math.inf):
                    cost[nxt] = g
                    parent[nxt] = idx
                    heapq.heappush(heap, (g, nxt))
        chosen = parent[best] if best >= 0 and best_peek else best
        return (self._reconstruct(chosen, parent, ax, az), best_score > -math.inf)


def hit_power(power: float, bonus: float, defense: float, armor: float, pellets: int = 1) -> int:
    return round(((power / pellets) * (1.0 + bonus) * armor) / (armor + defense)) * pellets


def build_ex_events(model: str, ch: dict) -> List[Tuple[float, str]]:
    def events(frames: List[int], start: float, gun: str) -> List[Tuple[float, str]]:
        return [(start + (f - frames[0]) / 30.0, gun) for f in frames]

    if model == "Saori":
        return [(ch[f"time{i + 1}"], "fire_01" if i < 3 else "fire_02") for i in range(7)]
    if model == "Azusa":
        return [(ch["time1"], "fire_01")]
    if model == "Aru":
        return [(ch["time1"], "fire_01")]
    if model == "Mika":
        return events([31, 35, 39, 43, 54, 58, 63, 67, 72, 76], ch["time1"], "fire_01")
    if model == "Hoshino (Battle)":
        return events([26, 32, 38], ch["time1"], "fire_01") + events(
            [65, 69, 73, 78, 82], ch["pistolStart"], "pistol"
        )
    if model == "Neru (School Uniform)":
        out = []
        for start, count, guns in (
            (ch["time1"], 12, ("second_fire_01",)),
            (ch["leftStart"], 12, ("fire_01",)),
            (ch["pairStart"], 20, ("second_fire_01", "fire_01")),
        ):
            for i in range(count):
                for g in guns:
                    out.append((start + i * ch["exInterval"], g))
        return out
    if model == "Hina":
        return [(ch["time1"] + i * ch["exInterval"], "fire_01") for i in range(int(ch["exCount"]))]
    if model == "Rio (Battle)":
        interval = ch["sweepDuration"] / max(1, int(ch["exCount"]) - 1)
        return [(ch["time1"] + i * interval, "SM033201") for i in range(int(ch["exCount"]))]
    return []


def apply_spread(
    dx: float, dy: float, dz: float, deg: float, rng: random.Random
) -> Tuple[float, float, float]:
    bx, by, bz = v_norm(dx, dy, dz)
    if deg <= 0.0:
        return (bx, by, bz)
    rad = math.radians(deg)
    angle = rng.random() * math.tau
    radius = math.sqrt(rng.random()) * math.tan(rad)
    ref = (1.0, 0.0, 0.0) if abs(by) > 0.9 else (0.0, 1.0, 0.0)
    rx, ry, rz = v_norm(*cross(bx, by, bz, *ref))
    ux, uy, uz = v_norm(*cross(rx, ry, rz, bx, by, bz))
    ca = math.cos(angle) * radius
    sa = math.sin(angle) * radius
    return v_norm(bx + rx * ca + ux * sa, by + ry * ca + uy * sa, bz + rz * ca + uz * sa)


def scatter_dir(
    dx: float, dy: float, dz: float, sweep_deg: float, vert_deg: float, rng: random.Random
) -> Tuple[float, float, float]:
    bx, by, bz = v_norm(dx, dy, dz)
    rx, ry, rz = v_norm(*cross(bx, by, bz, 0.0, 1.0, 0.0))
    ux, uy, uz = cross(rx, ry, rz, bx, by, bz)
    sx = math.tan(math.radians((rng.random() - 0.5) * sweep_deg))
    sy = math.tan(math.radians((rng.random() - 0.5) * vert_deg))
    return v_norm(bx + rx * sx + ux * sy, by + ry * sx + uy * sy, bz + rz * sx + uz * sy)


def pellet_pattern(
    ax: float, ay: float, az: float, count: int, angle_deg: float, rng: random.Random
) -> List[Tuple[float, float, float]]:
    bx, by, bz = v_norm(ax, ay, az)
    ref = (1.0, 0.0, 0.0) if abs(by) > 0.9 else (0.0, 1.0, 0.0)
    rx, ry, rz = v_norm(*cross(bx, by, bz, *ref))
    ux, uy, uz = v_norm(*cross(rx, ry, rz, bx, by, bz))
    phase = rng.random() * math.tau
    radius = math.tan(math.radians(angle_deg))
    out = []
    denom = max(1, count - 1)
    for i in range(count):
        r = radius * math.sqrt(i / denom)
        a = phase + i * GOLDEN_ANGLE
        px = r * math.cos(a)
        py = r * math.sin(a)
        out.append(v_norm(bx + rx * px + ux * py, by + ry * px + uy * py, bz + rz * px + uz * py))
    return out


@dataclass
class Projectile:
    owner: int
    sx: float
    sy: float
    sz: float
    dx: float
    dy: float
    dz: float
    speed: float
    max_len: float
    wall_hit: bool
    power: float
    penetration: float
    ex: bool
    blast_power: int = 0
    blast_radius: float = 0.0
    blast_delay: float = 0.0
    travel: float = 0.0
    life: float = 0.0


@dataclass
class PendingBlast:
    owner: int
    px: float
    py: float
    pz: float
    attached_to: Optional[int]
    ox: float
    oy: float
    oz: float
    power: int
    radius: float
    time_left: float


@dataclass
class LaserStrike:
    owner: int
    cast_id: int
    cx: float
    cz: float
    radius: float
    delay: float
    duration: float
    interval: float
    power: int
    clock: float = 0.0
    ticks: int = 0
    max_ticks: int = 0
    placed: bool = True

    @property
    def hazard(self) -> bool:
        return self.placed and self.clock < self.delay + self.duration

    @property
    def windup(self) -> float:
        return max(0.0, self.delay - self.clock) if self.placed else 0.0


@dataclass
class SupportSummon:
    owner: int
    ox: float
    oz: float
    oy: float
    tx: float
    ty: float
    tz: float
    events: List[Tuple[float, str]]
    step: int = 0
    clock: float = 0.0
    active: bool = True


@dataclass
class Fighter:
    idx: int
    model: str
    ch: dict
    rules: dict
    ai: dict
    x: float
    z: float
    yaw: float
    ex_events: List[Tuple[float, str]]
    dual: bool
    battle: bool
    barrage: bool
    summon: bool
    can_kneel: bool
    piercing: Optional[Tuple[float, float]]  # (until, min_dot)
    max_hp: int
    hp: float
    defense: float
    armor_points: float = 0.0
    armor_max: float = 0.0
    armor_time: float = 0.0
    weaken: float = 0.0
    weaken_time: float = 0.0
    buff_time: float = 0.0
    medkit_cd: float = 0.0
    healing: float = 0.0
    form: str = "02"
    switching: bool = False
    switch_time: float = 0.0
    form_timer: float = 0.0
    guard: bool = False
    ammo: int = 0
    reloading: bool = False
    reload_time: float = 0.0
    reload_dur: float = 1.0
    skill: bool = False
    ex_time: float = 0.0
    ex_elapsed: float = 0.0
    ex_step: int = 0
    ex_cd: float = 0.0
    ex_start_yaw: float = 0.0
    ex_tx: float = 0.0
    ex_ty: float = 0.85
    ex_tz: float = 0.0
    dash_length: float = 0.0
    delay: float = 0.0
    kneel: bool = False
    burst_left: int = 0
    burst_rest: float = 0.5
    reaction_timer: float = 0.4
    can_see: bool = False
    blocked: bool = False
    los_timer: float = 0.0
    strafe_dir: int = 1
    strafe_timer: float = 1.8
    aim_init: bool = False
    aim_x: float = 0.0
    aim_y: float = 0.85
    aim_z: float = 0.0
    plan_kind: Optional[str] = None
    plan_path: List[Tuple[float, float]] = field(default_factory=list)
    plan_pending: bool = False
    plan_low: bool = False
    plan_exposed: bool = False
    plan_retried: bool = False
    protected_action: bool = False
    relocated: bool = False
    safety_timer: float = 0.0
    route: List[Tuple[float, float]] = field(default_factory=list)
    route_timer: float = 0.0
    route_tx: float = 0.0
    route_tz: float = 0.0
    stalled: float = 0.0
    hold_time: float = 0.0
    sprinting: bool = False
    prev_x: float = 0.0
    prev_z: float = 0.0
    motion_x: float = 0.0
    motion_z: float = 0.0
    dealt: int = 0
    ex_casts: int = 0
    laser_dodges: int = 0
    laser_ticks_hit: int = 0
    laser_dodged_casts: set = field(default_factory=set)
    laser_decisions: Dict[int, Tuple[int, bool, float]] = field(default_factory=dict)

    def shield(self) -> bool:
        return self.battle and self.form == "02"

    def hitbox(self) -> Tuple[float, float, float, float, float, float]:
        r = self.rules.get("opponentHitboxRadius", 0.34)
        h = (
            self.rules.get("opponentHeightKneel", 1.05)
            if self.kneel
            else self.rules.get("opponentHeightStand", 1.45)
        )
        return (self.x - r, 0.0, self.z - r, self.x + r, h, self.z + r)

    def shield_yaw(self) -> Optional[float]:
        return self.yaw if self.guard else None

    def shield_reduction(self) -> float:
        if self.buff_time > 0:
            return self.ch["dashShieldReduction"] / 100.0
        return self.ch["shieldReduction"] / 100.0

    def defense_bonus(self) -> float:
        b = 0.0
        if self.skill:
            b += self.rules.get("exDefenseBonus", 0.0) / 100.0
        if self.buff_time > 0 and self.ch.get("dashDefense"):
            b += self.ch["dashDefense"] / 100.0
        return b

    def ex_clip_duration(self) -> float:
        cd = CLIP_DURATIONS[self.model]
        if self.battle:
            return cd["Exs02"] if self.shield() else cd["Exs01"]
        return cd["Exs"]

    def current_reload_dur(self) -> float:
        cd = CLIP_DURATIONS[self.model]
        if self.battle:
            return cd["reload02"] if self.shield() else cd["reload01"]
        return cd["reload"]


def make_fighter(
    idx: int,
    model: str,
    cfg: dict,
    x: float,
    z: float,
    rng: random.Random,
    ai_override: Optional[dict] = None,
) -> Fighter:
    rules = cfg["global"]
    ai = ai_override if ai_override is not None else cfg["ai"]
    ch = cfg[model]
    dual = model == "Neru (School Uniform)"
    battle = model == "Hoshino (Battle)"
    barrage = model == "Hina"
    summon = model == "Rio (Battle)"
    can_kneel = (not battle) and (model != "Arisu (Battle)")
    piercing = (
        (ch["until"], math.cos(math.radians(ch["angle"]))) if model == "Azusa" else None
    )
    max_hp = max(1, round(ch["hp"] * ai["hpScale"]))
    return Fighter(
        idx=idx,
        model=model,
        ch=ch,
        rules=rules,
        ai=ai,
        x=x,
        z=z,
        yaw=0.0,
        ex_events=build_ex_events(model, ch),
        dual=dual,
        battle=battle,
        barrage=barrage,
        summon=summon,
        can_kneel=can_kneel,
        piercing=piercing,
        max_hp=max_hp,
        hp=float(max_hp),
        defense=float(ch["defense"]),
        ammo=int(ch["capacity"]),
        ex_cd=float(ai["exInitialCooldown"]),
        burst_left=rng.randint(int(ai["burstMin"]), int(ai["burstMax"])),
        burst_rest=rng.uniform(0.45, 0.8),
        reaction_timer=rng.uniform(ai["reactionMin"], ai["reactionMax"]),
        strafe_dir=-1 if rng.random() < 0.5 else 1,
        strafe_timer=rng.uniform(ai["strafeSwitchMin"], ai["strafeSwitchMax"]),
        prev_x=x,
        prev_z=z,
    )


def apply_damage(
    victim: Fighter,
    power: float,
    penetration: float,
    armor: float,
    source: Optional[Fighter] = None,
) -> int:
    if victim.hp <= 0:
        return 0
    eff_def = (
        victim.defense
        * (1.0 + victim.defense_bonus())
        * (1.0 - penetration)
        * (1.0 - victim.weaken)
    )
    incoming = hit_power(power, 0.0, eff_def, armor)
    absorbed = min(victim.armor_points, incoming)
    if absorbed > 0:
        victim.armor_points -= absorbed
        if victim.armor_points <= 0:
            victim.armor_points = 0.0
            victim.armor_max = 0.0
    amount = int(min(victim.hp, incoming - absorbed))
    victim.hp -= amount
    if amount > 0 and source is not None and source is not victim:
        source.dealt += amount
    return amount


def apply_protect(caster: Fighter, target: Optional[Fighter]) -> None:
    ch = caster.ch
    sec = ch.get("shieldSeconds", 0.0)
    caster.armor_time = sec
    caster.armor_points = round(ch["shieldPoints"] * caster.ai["exArmorScale"]) if sec else 0.0
    caster.armor_max = caster.armor_points
    if target is not None and target.hp > 0:
        wsec = ch.get("weakenSeconds", 0.0)
        target.weaken_time = wsec
        target.weaken = ch["defenseDown"] / 100.0 if wsec else 0.0


def step_pos(f: Fighter, dx: float, dz: float) -> bool:
    moved = False
    ox = f.x
    f.x += dx
    if not can_stand_at(f.x, f.z):
        f.x = ox
    elif abs(f.x - ox) > 1e-5:
        moved = True
    oz = f.z
    f.z += dz
    if not can_stand_at(f.x, f.z):
        f.z = oz
    elif abs(f.z - oz) > 1e-5:
        moved = True
    return moved


def turn_toward(f: Fighter, tx: float, tz: float, dt: float, max_rate: float) -> None:
    dx = tx - f.x
    dz = tz - f.z
    if dx * dx + dz * dz < 1e-5:
        return
    wanted = math.atan2(dx, dz)
    diff = angle_diff(f.yaw, wanted)
    f.yaw += clamp(diff, -dt * max_rate, dt * max_rate)


def covered(f: Fighter, ex: float, ey: float, ez: float, px: float, pz: float, low: bool) -> bool:
    return has_cover(ex, ey, ez, px, 0.56 if low else 1.05, pz)


def clear_shot(f: Fighter, tx: float, ty: float, tz: float, px: float, pz: float) -> bool:
    dist = math.hypot(px - tx, pz - tz)
    ai = f.ai
    return (
        ai["exRangeMin"] <= dist <= ai["exRangeMax"]
        and has_line_of_sight(px, 1.05, pz, tx, ty, tz, f.rules["range"])
    )


def find_cover(
    f: Fighter,
    nav: RoofNav,
    kind: str,
    ex: float,
    ey: float,
    ez: float,
    tx: float,
    ty: float,
    tz: float,
) -> Tuple[List[Tuple[float, float]], bool, bool]:
    casting = kind == "ex"
    healing = kind == "heal"
    ox, oz = f.x, f.z
    dx, dz = ex - ox, ez - oz
    distance = math.hypot(dx, dz) or 1.0
    radius = f.rules.get("opponentHitboxRadius", 0.34) * 0.85
    offx = (dz / distance) * radius
    offz = (-dx / distance) * radius
    best = -math.inf
    low = False
    precise = 0

    def rank(p: Tuple[float, float], cost: float, parent: Optional[Tuple[float, float]]) -> Tuple[float, bool]:
        nonlocal best, low, precise
        px, pz = p
        standing = covered(f, ex, ey, ez, px, pz, False)
        if not standing and (not f.can_kneel or not covered(f, ex, ey, ez, px, pz, True)):
            return (-math.inf, False)
        step_back = False
        value = 100.0 - cost * (4.0 if healing else 7.0)
        if casting:
            if cost > 3.0 or parent is None:
                return (-math.inf, False)
            step_back = standing
            sx, sz = parent if standing else p
            if not clear_shot(f, tx, ty, tz, sx, sz):
                return (-math.inf, False)
        else:
            if precise >= 6:
                return (-math.inf, False)
            precise += 1
            y = 1.05 if standing else 0.56
            if not has_cover(ex, ey, ez, px, 1.38 if standing else 0.98, pz):
                value -= 16.0 if healing else 8.0
            if not has_cover(ex, ey, ez, px + offx, y, pz + offz):
                value -= 10.0
            if not has_cover(ex, ey, ez, px - offx, y, pz - offz):
                value -= 10.0
            if cost > 1.0 and parent is not None and not has_cover(ex, ey, ez, parent[0], 1.05, parent[1]):
                value -= 5.0
            value -= max(0.0, distance - math.hypot(ex - px, ez - pz)) * 3.0
        if value > best:
            best = value
            low = not standing
        return (value, step_back)

    here_val = -math.inf if casting else rank((ox, oz), 0.0, None)[0]
    if here_val >= 95.0:
        return ([], low, False)
    path, found = nav.cover(ox, oz, rank)
    if here_val == best:
        path = []
    exposed = (not found) and (here_val == -math.inf)
    return (path, low, exposed)


def pick_laser_escape_dir(
    f: Fighter,
    target_laser: LaserStrike,
    lasers: List[LaserStrike],
    enemy_x: float,
    enemy_z: float,
) -> Tuple[float, float]:
    bx = f.x - target_laser.cx
    bz = f.z - target_laser.cz
    dist = math.hypot(bx, bz)
    if dist > 0.05:
        bx /= dist
        bz /= dist
    else:
        ex = enemy_x - f.x
        ez = enemy_z - f.z
        ed = math.hypot(ex, ez)
        if ed > 0.05:
            bx, bz = -ez / ed, ex / ed
        else:
            bx, bz = 1.0, 0.0
    safe_r = target_laser.radius + 0.3
    max_march = target_laser.radius + 1.4
    best_score = -math.inf
    best_x, best_z = bx, bz
    for angle in ESCAPE_ANGLES:
        c = math.cos(angle)
        s = math.sin(angle)
        ux = bx * c - bz * s
        uz = bx * s + bz * c
        reach = 0.0
        cleared_target = False
        cleared_all = False
        last_dist = dist
        step_d = 0.25
        while step_d <= max_march:
            tx = f.x + ux * step_d
            tz = f.z + uz * step_d
            if not can_stand_at(tx, tz):
                break
            reach = step_d
            last_dist = math.hypot(tx - target_laser.cx, tz - target_laser.cz)
            if last_dist >= safe_r:
                cleared_target = True
                hit_other = any(
                    other is not target_laser
                    and math.hypot(tx - other.cx, tz - other.cz) < other.radius + 0.25
                    for other in lasers
                )
                if not hit_other:
                    cleared_all = True
                    break
            step_d += 0.25
        score = (
            (1000.0 - reach * 10.0)
            if cleared_all
            else (500.0 - reach * 10.0)
            if cleared_target
            else last_dist * 10.0
        ) - abs(angle) * 0.25
        if score > best_score:
            best_score = score
            best_x, best_z = ux, uz
    return (best_x, best_z)


def ensure_laser_decision(
    f: Fighter, laser: LaserStrike, rng: random.Random
) -> Tuple[int, bool, float]:
    cur = f.laser_decisions.get(laser.owner)
    if cur is None or cur[0] != laser.cast_id:
        base_chance = clamp(f.ai.get("laserDodgeChance", 65.0), 0.0, 100.0) / 100.0
        # Hoshino (shield form) stands her ground and presses forward rather than dodging.
        chance = base_chance * 0.25 if f.shield() else base_chance
        will_dodge = rng.random() < chance
        react = rng.uniform(f.ai["reactionMin"] * 0.4, f.ai["reactionMax"] * 0.8)
        cur = (laser.cast_id, will_dodge, react)
        f.laser_decisions[laser.owner] = cur
    return cur


def update_laser_dodge(
    f: Fighter,
    dt: float,
    lasers: List[LaserStrike],
    enemy_x: float,
    enemy_z: float,
    rng: random.Random,
) -> Optional[Tuple[Tuple[float, float], int]]:
    hostile = [l for l in lasers if l.hazard and l.owner != f.idx]
    if not hostile:
        f.laser_decisions.clear()
        return None
    urgent = None
    urgent_prio = math.inf
    for laser in hostile:
        dist = math.hypot(f.x - laser.cx, f.z - laser.cz)
        if dist > laser.radius + 0.35:
            continue
        cast_id, will_dodge, react = ensure_laser_decision(f, laser, rng)
        if not will_dodge:
            continue
        react = max(0.0, react - dt)
        f.laser_decisions[laser.owner] = (cast_id, will_dodge, react)
        if react > 0.0:
            continue
        prio = laser.windup if laser.windup > 0.0 else -max(0.0, laser.radius - dist)
        if prio < urgent_prio:
            urgent_prio = prio
            urgent = laser
    if urgent is None:
        return None
    return (pick_laser_escape_dir(f, urgent, hostile, enemy_x, enemy_z), urgent.cast_id)


def would_enter_laser(
    f: Fighter,
    nx: float,
    nz: float,
    lasers: List[LaserStrike],
    rng: random.Random,
) -> bool:
    for laser in lasers:
        if not laser.hazard or laser.owner == f.idx:
            continue
        guard_r = laser.radius + 0.25
        prev_d = math.hypot(f.x - laser.cx, f.z - laser.cz)
        next_d = math.hypot(nx - laser.cx, nz - laser.cz)
        if prev_d >= guard_r and next_d < guard_r:
            _, will_dodge, _ = ensure_laser_decision(f, laser, rng)
            if will_dodge:
                return True
    return False


def simulate_duel(
    model_a: str,
    model_b: str,
    cfg: dict,
    nav: RoofNav,
    rng: random.Random,
    hz: int = 60,
    laser_dodge_override: Optional[float] = None,
) -> dict:
    rules = cfg["global"]
    ai_cfg = dict(cfg["ai"])
    if laser_dodge_override is not None:
        ai_cfg["laserDodgeChance"] = laser_dodge_override

    spawn_a = ROOF_WATCH_START
    spawn_b = pick_spawn([spawn_a], ai_cfg["spawnSpacing"])

    fighters = [
        make_fighter(0, model_a, cfg, spawn_a[0], spawn_a[1], rng, ai_cfg),
        make_fighter(1, model_b, cfg, spawn_b[0], spawn_b[1], rng, ai_cfg),
    ]
    fighters[0].yaw = math.atan2(fighters[1].x - fighters[0].x, fighters[1].z - fighters[0].z)
    fighters[1].yaw = math.atan2(fighters[0].x - fighters[1].x, fighters[0].z - fighters[1].z)

    projectiles: List[Projectile] = []
    blasts: List[PendingBlast] = []
    lasers: List[LaserStrike] = []
    supports: List[SupportSummon] = []
    laser_cast_seq = 0

    anim_speed = rules["animationSpeed"]
    armor = float(rules["armor"])
    ex_time_scale = float(rules.get("exTimeScale", 0.25))
    global_range = float(rules["range"])
    round_limit = float(ai_cfg["roundLimit"])

    real_dt = 1.0 / hz
    elapsed_time = 0.0
    max_ticks = int(round_limit * hz) + 5

    def launch(
        shooter: Fighter,
        sx: float,
        sy: float,
        sz: float,
        dx: float,
        dy: float,
        dz: float,
        *,
        power: float,
        speed: float,
        max_range: float,
        ex: bool = False,
        penetration: float = 0.0,
        pellets: Optional[int] = None,
        pellet_angle: float = 0.0,
        blast: Optional[Tuple[int, float, float]] = None,
    ) -> None:
        ax, ay, az = v_norm(dx, dy, dz)
        if ax == 0.0 and ay == 0.0 and az == 0.0:
            return
        if pellets and pellets > 1:
            pp = power / pellets
            for pdx, pdy, pdz in pellet_pattern(ax, ay, az, pellets, pellet_angle, rng):
                mlen, whit = scenery_hit_dist(sx, sy, sz, pdx, pdy, pdz, max_range)
                projectiles.append(
                    Projectile(
                        owner=shooter.idx,
                        sx=sx,
                        sy=sy,
                        sz=sz,
                        dx=pdx,
                        dy=pdy,
                        dz=pdz,
                        speed=speed,
                        max_len=mlen,
                        wall_hit=whit,
                        power=pp,
                        penetration=penetration,
                        ex=ex,
                        life=mlen / speed,
                    )
                )
        else:
            mlen, whit = scenery_hit_dist(sx, sy, sz, ax, ay, az, max_range)
            bp, br, bd = blast if blast else (0, 0.0, 0.0)
            projectiles.append(
                Projectile(
                    owner=shooter.idx,
                    sx=sx,
                    sy=sy,
                    sz=sz,
                    dx=ax,
                    dy=ay,
                    dz=az,
                    speed=speed,
                    max_len=mlen,
                    wall_hit=whit,
                    power=power,
                    penetration=penetration,
                    ex=ex,
                    blast_power=bp,
                    blast_radius=br,
                    blast_delay=bd,
                    life=mlen / speed,
                )
            )

    def detonate(b: PendingBlast) -> None:
        shooter = fighters[b.owner]
        for victim in fighters:
            if victim.idx == b.owner or victim.hp <= 0:
                continue
            minx, miny, minz, maxx, maxy, maxz = victim.hitbox()
            cx = clamp(b.px, minx, maxx)
            cy = clamp(b.py, miny, maxy)
            cz = clamp(b.pz, minz, maxz)
            if (cx - b.px) ** 2 + (cy - b.py) ** 2 + (cz - b.pz) ** 2 <= b.radius * b.radius:
                apply_damage(victim, b.power, 0.0, armor, shooter)

    for _ in range(max_ticks):
        if fighters[0].hp <= 0 or fighters[1].hp <= 0 or elapsed_time >= round_limit:
            break

        any_ex = fighters[0].skill or fighters[1].skill
        dt = real_dt * (ex_time_scale if any_ex else 1.0)
        ex_dt = real_dt
        elapsed_time += dt

        # Track body motion before projectile sweep
        for f in fighters:
            f.motion_x = f.x - f.prev_x
            f.motion_z = f.z - f.prev_z
            f.prev_x = f.x
            f.prev_z = f.z

        # Advance projectiles
        alive_projs: List[Projectile] = []
        for p in projectiles:
            p.life -= dt
            step_len = p.speed * dt
            limit = min(step_len, p.max_len - p.travel)
            hit_victim: Optional[Fighter] = None
            hit_dist = limit
            if limit > 0.0:
                segx = p.sx + p.dx * p.travel
                segy = p.sy + p.dy * p.travel
                segz = p.sz + p.dz * p.travel
                victim = fighters[1 - p.owner]
                if victim.hp > 0:
                    minx, miny, minz, maxx, maxy, maxz = victim.hitbox()
                    rx = segx + victim.motion_x
                    ry = segy
                    rz = segz + victim.motion_z
                    rvx = p.dx * step_len - victim.motion_x
                    rvy = p.dy * step_len
                    rvz = p.dz * step_len - victim.motion_z
                    if minx <= rx <= maxx and miny <= ry <= maxy and minz <= rz <= maxz:
                        d_hit = 0.0
                    else:
                        rlen = math.sqrt(rvx * rvx + rvy * rvy + rvz * rvz)
                        if rlen > 1e-12:
                            t = ray_aabb(
                                rx,
                                ry,
                                rz,
                                rvx / rlen,
                                rvy / rlen,
                                rvz / rlen,
                                minx,
                                miny,
                                minz,
                                maxx,
                                maxy,
                                maxz,
                                rlen,
                            )
                            d_hit = (t / rlen) * step_len if t is not None else None
                        else:
                            d_hit = None
                    if d_hit is not None and d_hit <= hit_dist:
                        hit_dist = d_hit
                        hit_victim = victim
            p.travel += hit_dist
            if hit_victim is not None or p.life <= 0.0:
                ipx = p.sx + p.dx * p.travel
                ipy = p.sy + p.dy * p.travel
                ipz = p.sz + p.dz * p.travel
                if hit_victim is not None:
                    red = 0.0
                    syaw = hit_victim.shield_yaw()
                    if syaw is not None:
                        incoming = math.atan2(-p.dx, -p.dz)
                        if math.cos(incoming - syaw) >= math.cos(
                            math.radians(hit_victim.ch["arc"] * 0.5)
                        ):
                            red = hit_victim.shield_reduction()
                    if red < 1.0:
                        apply_damage(
                            hit_victim,
                            p.power * (1.0 - red),
                            p.penetration,
                            armor,
                            fighters[p.owner],
                        )
                if p.blast_radius > 0.0:
                    if hit_victim is not None:
                        ox, oy, oz = ipx - hit_victim.x, ipy, ipz - hit_victim.z
                        att = hit_victim.idx
                    else:
                        ox, oy, oz = 0.0, 0.0, 0.0
                        att = None
                    if p.blast_delay <= 0.0:
                        detonate(
                            PendingBlast(p.owner, ipx, ipy, ipz, att, ox, oy, oz, p.blast_power, p.blast_radius, 0.0)
                        )
                    else:
                        blasts.append(
                            PendingBlast(
                                p.owner, ipx, ipy, ipz, att, ox, oy, oz, p.blast_power, p.blast_radius, p.blast_delay
                            )
                        )
            else:
                alive_projs.append(p)
        projectiles = alive_projs

        # Advance delayed blasts
        alive_blasts: List[PendingBlast] = []
        for b in blasts:
            b.time_left -= dt
            if b.attached_to is not None:
                v = fighters[b.attached_to]
                b.px = v.x + b.ox
                b.py = b.oy
                b.pz = v.z + b.oz
            if b.time_left <= 0.0:
                detonate(b)
            else:
                alive_blasts.append(b)
        blasts = alive_blasts

        # Update both AI fighters
        planning_cover = 1
        planning_route = 1
        for f in fighters:
            if f.hp <= 0:
                continue
            opp = fighters[1 - f.idx]
            # Status / medkit update
            f.armor_time = max(0.0, f.armor_time - dt)
            f.weaken_time = max(0.0, f.weaken_time - dt)
            if f.armor_time <= 0.0:
                f.armor_points = f.armor_max = 0.0
            if f.weaken_time <= 0.0:
                f.weaken = 0.0
            f.buff_time = max(0.0, f.buff_time - dt)
            f.medkit_cd = max(0.0, f.medkit_cd - dt)
            if f.healing > 0.0:
                f.healing = max(0.0, f.healing - dt)
                if f.healing <= 1e-8:
                    f.healing = 0.0
                    restored = min(f.max_hp - f.hp, f.ch["heal"])
                    if restored > 0:
                        f.hp += restored
                        f.medkit_cd = f.ch["healCooldown"]

            ai = f.ai
            ch = f.ch
            wants_heal = (
                ch["heal"] > 0
                and f.medkit_cd <= 0.0
                and f.max_hp - f.hp >= min(ch["heal"], f.max_hp * 0.45)
            )
            target_y = 0.56 if opp.kneel else 0.85
            if not f.aim_init:
                f.aim_x, f.aim_y, f.aim_z = opp.x, target_y, opp.z
                f.aim_init = True
            else:
                lag = 1.0 - math.exp(-ai["aimLagRate"] * dt)
                f.aim_x += (opp.x - f.aim_x) * lag
                f.aim_y += (target_y - f.aim_y) * lag
                f.aim_z += (opp.z - f.aim_z) * lag

            dx = opp.x - f.x
            dz = opp.z - f.z
            dist = math.hypot(dx, dz)
            ideal_min = min(ai["idealDistMin"], 1.8) if f.shield() else ai["idealDistMin"]
            ideal_max = min(ai["idealDistMax"], 3.8) if f.shield() else ai["idealDistMax"]
            advance = dist > min(ideal_max, ch["shotRange"] * 0.9)
            enemy_eye_x, enemy_eye_y, enemy_eye_z = opp.x, (0.72 if opp.kneel else 1.05), opp.z

            f.los_timer -= dt
            if f.los_timer <= 0.0:
                f.los_timer = 0.12
                from_y = 0.72 if f.kneel else 1.05
                prev_see = f.can_see
                rng_max = max(global_range, ch["shotRange"])
                f.can_see = has_line_of_sight(f.x, from_y, f.z, opp.x, target_y, opp.z, rng_max)
                f.blocked = (
                    (not f.can_see and (dx * dx + (target_y - from_y) ** 2 + dz * dz) <= rng_max * rng_max)
                    or ((advance or not f.can_see) and not nav.clear(f.x, f.z, opp.x, opp.z, 2.0))
                )
                if f.can_see and not prev_see and not f.skill:
                    f.reaction_timer = rng.uniform(ai["reactionMin"], ai["reactionMax"])

            f.delay = max(0.0, f.delay - dt)
            if f.battle and f.delay < 1e-8:
                f.delay = 0.0
            f.ex_cd = max(0.0, f.ex_cd - dt)
            f.burst_rest = max(0.0, f.burst_rest - dt)
            f.reaction_timer = max(0.0, f.reaction_timer - dt)
            f.strafe_timer -= dt
            if f.strafe_timer <= 0.0:
                f.strafe_dir = -f.strafe_dir
                f.strafe_timer = rng.uniform(ai["strafeSwitchMin"], ai["strafeSwitchMax"])
            f.hold_time = max(0.0, f.hold_time - dt)

            # Check EX completion (mirrors combat.js exFinished)
            if f.skill:
                clip_dur = f.ex_clip_duration()
                end_t = clip_dur - ch.get("exEndMargin", 0.08)
                finished = False
                if f.summon:
                    finished = f.ex_step > 0
                elif ch.get("laserRadius"):
                    finished = f.ex_step > 0 or f.ex_time >= end_t
                elif f.shield():
                    if f.ex_time >= ch["dashDuration"]:
                        rec = 27.0 / 30.0
                        finished = f.ex_time >= end_t or f.ex_time >= rec
                elif f.ex_step >= len(f.ex_events) or (
                    f.piercing is not None and f.ex_time > f.piercing[0]
                ):
                    rec = RECOVERY_FRAMES[f.model] / 30.0
                    finished = f.ex_time >= end_t or f.ex_time >= rec
                if finished:
                    was_dash = f.shield()
                    f.skill = False
                    # Hoshino keeps pressuring right in front of the target after a shield dash.
                    if was_dash:
                        f.plan_kind = None
                        f.plan_path = []
                        f.plan_pending = False
                        f.burst_rest = rng.uniform(0.1, 0.25)
                    else:
                        f.plan_kind = "retreat"
                        f.plan_path = []
                        f.plan_pending = True
                        f.plan_retried = False
                        f.burst_rest = rng.uniform(0.9, 1.4)
                    f.burst_left = rng.randint(int(ai["burstMin"]), int(ai["burstMax"]))

            if f.reloading and f.reload_time >= f.reload_dur:
                f.ammo = int(ch["capacity"])
                f.reloading = False
                f.burst_left = rng.randint(int(ai["burstMin"]), int(ai["burstMax"]))
                f.burst_rest = rng.uniform(0.15, 0.35) if f.shield() else rng.uniform(0.35, 0.7)

            f.form_timer = max(0.0, f.form_timer - dt)
            if f.switching and f.switch_time >= CLIP_DURATIONS["Hoshino (Battle)"]["Switch"]:
                f.switching = False
                f.form = "01" if f.form == "02" else "02"
                f.form_timer = ai["switchInterval"]

            # Safety re-cover check
            f.safety_timer -= dt
            if (f.healing > 0.0 or (f.reloading and not f.shield())) and f.protected_action and not f.relocated and f.safety_timer <= 0.0:
                f.safety_timer = 0.25
                left = (
                    f.healing
                    if f.healing > 0.0
                    else (f.reload_dur - f.reload_time) / ch["reload"]
                )
                if left > 0.9 and not covered(f, enemy_eye_x, enemy_eye_y, enemy_eye_z, f.x, f.z, f.kneel):
                    f.plan_kind = "heal" if f.healing > 0.0 else "reload"
                    f.plan_path = []
                    f.plan_pending = True
                    f.plan_retried = False
                    f.healing = 0.0
                    f.reloading = False
                    f.relocated = True

            # Laser dodge check (mirrors web/ai.js)
            dodge_res = update_laser_dodge(f, dt, lasers, opp.x, opp.z, rng)
            dodge = dodge_res[0] if dodge_res is not None else None
            can_dodge = (dodge is not None) and (not f.skill) and (not f.switching)
            if can_dodge and dodge_res is not None:
                cast_id = dodge_res[1]
                if cast_id not in f.laser_dodged_casts:
                    f.laser_dodged_casts.add(cast_id)
                    f.laser_dodges += 1
                f.healing = 0.0
                f.reloading = False
                f.plan_kind = None
                f.plan_path = []
                f.plan_pending = False
                f.protected_action = False
                f.hold_time = 0.0
                f.kneel = False
                f.route.clear()

            ready = (
                (not can_dodge)
                and f.healing <= 0.0
                and (not f.skill)
                and (not f.reloading)
                and (not f.switching)
                and f.delay <= 0.0
            )
            if ready and f.plan_kind is None and f.hold_time <= 0.0:
                f.relocated = False
                kind = None
                if wants_heal:
                    kind = "heal"
                elif f.ammo <= 0:
                    kind = "reload"
                elif (
                    not f.can_see
                    and f.ammo <= ch["capacity"] * 0.2
                    and f.blocked
                    and covered(f, enemy_eye_x, enemy_eye_y, enemy_eye_z, f.x, f.z, f.kneel)
                ):
                    kind = "reload"
                elif (
                    f.ex_cd <= 0.0
                    and f.can_see
                    and (f.burst_rest <= 0.0 or (f.shield() and dist > 2.5))
                    and clear_shot(f, opp.x, target_y, opp.z, f.x, f.z)
                ):
                    kind = "ex"
                # Hoshino always stays in shield form (02) and never switches, rushing directly on reload/EX.
                if kind is not None:
                    f.plan_kind = kind
                    f.plan_path = []
                    f.plan_pending = not (f.shield() and kind in ("ex", "reload"))
                    f.plan_retried = False
                    f.plan_exposed = f.shield() and kind == "reload"
                    f.plan_low = False

            can_cast_ex = False
            if f.plan_kind is not None:
                f.route.clear()
                f.route_timer = 0.0
                if f.plan_pending and planning_cover > 0:
                    planning_cover -= 1
                    path, low, exposed = find_cover(
                        f, nav, f.plan_kind, enemy_eye_x, enemy_eye_y, enemy_eye_z, opp.x, target_y, opp.z
                    )
                    f.plan_path = path
                    f.plan_low = low
                    f.plan_exposed = exposed
                    f.plan_pending = False
                if not f.plan_pending and not f.plan_path:
                    if (
                        f.plan_kind != "ex"
                        and not f.plan_exposed
                        and not covered(f, enemy_eye_x, enemy_eye_y, enemy_eye_z, f.x, f.z, f.plan_low)
                    ):
                        if not f.plan_retried:
                            f.plan_pending = True
                            f.plan_retried = True
                        else:
                            f.plan_exposed = True
                    if not f.plan_pending:
                        f.kneel = f.can_kneel and f.plan_low
                        f.protected_action = not f.plan_exposed
                        f.safety_timer = 0.25
                        pk = f.plan_kind
                        if pk == "switch":
                            f.switching = True
                            f.switch_time = 0.0
                        elif pk == "reload":
                            f.reloading = True
                            f.reload_time = 0.0
                            f.reload_dur = f.current_reload_dur()
                        elif pk == "heal":
                            if f.hp < f.max_hp and f.medkit_cd <= 0.0:
                                f.healing = MEDKIT_DURATION
                        elif pk == "ex":
                            can_cast_ex = clear_shot(f, opp.x, target_y, opp.z, f.x, f.z)
                        elif not f.plan_exposed:
                            f.hold_time = 0.45
                        f.plan_kind = None
                        f.los_timer = 0.0

            if can_cast_ex:
                f.skill = True
                f.ex_casts += 1
                f.ex_step = 0
                f.ex_time = 0.0
                f.ex_elapsed = 0.0
                if ch.get("shieldPoints") is not None:
                    apply_protect(f, opp)
                if f.shield():
                    f.buff_time = ch["dashBuffTime"]
                    f.dash_length = min(ch["dashDistance"], max(0.0, dist - ai["dashStop"]))
                base_cd = ch["dashCooldown"] if f.shield() else ch["cooldown"]
                f.ex_cd = max(ai["exCooldownMin"], base_cd * ai["exCooldownScale"])
                f.ex_tx, f.ex_ty, f.ex_tz = opp.x, target_y, opp.z
                f.ex_start_yaw = math.atan2(f.ex_tx - f.x, f.ex_tz - f.z)
                f.yaw = f.ex_start_yaw
                if ch.get("laserRadius"):
                    laser_cast_seq += 1
                    dur = ch.get("laserDuration", 2.0)
                    itv = ch.get("laserInterval", 0.2)
                    max_t = int((dur - 1e-6) / itv) + 1
                    lasers.append(
                        LaserStrike(
                            owner=f.idx,
                            cast_id=laser_cast_seq,
                            cx=opp.x,
                            cz=opp.z,
                            radius=ch["laserRadius"],
                            delay=ch["laserDelay"],
                            duration=dur,
                            interval=itv,
                            power=round(ch["exPower"] * ai["exDamageScale"]),
                            max_ticks=max_t,
                        )
                    )
                if f.summon:
                    supports.append(
                        SupportSummon(
                            owner=f.idx,
                            ox=f.x,
                            oy=1.35,
                            oz=f.z,
                            tx=f.ex_tx,
                            ty=f.ex_ty,
                            tz=f.ex_tz,
                            events=list(f.ex_events),
                        )
                    )

            wants_fire = (
                (not can_dodge)
                and f.healing <= 0.0
                and f.plan_kind is None
                and f.hold_time <= 0.0
                and (not f.switching)
                and (not f.skill)
                and (not f.reloading)
                and f.ammo > 0
                and f.can_see
                and dist <= ch["shotRange"]
                and f.reaction_timer <= 0.0
                and f.burst_rest <= 0.0
                and f.burst_left > 0
            )
            firing = (not can_dodge) and (
                wants_fire or ((not f.skill) and (not f.reloading) and f.delay > 0.0)
            )

            bx, bz = f.x, f.z
            ai_step_dt = ex_dt if f.skill else dt
            prev_ex_elapsed = f.ex_elapsed

            if f.skill:
                is_dash = f.shield()
                rate = ch["dashAnimSpeed"] if is_dash else ch["exAnimSpeed"]
                f.ex_elapsed += ai_step_dt * anim_speed * (ch["dashAnimSpeed"] if is_dash else 1.0)
                if f.piercing is not None and f.ex_time < f.piercing[0] and ai_step_dt > 0.0:
                    rate = ch["exFireRate"]
                f.ex_time += ai_step_dt * anim_speed * rate
            if f.reloading:
                f.reload_time += dt * anim_speed * ch["reload"]
            if f.switching:
                f.switch_time += dt * anim_speed * ch["switchSpeed"]

            # Movement
            if f.switching or f.healing > 0.0 or (f.skill and ch.get("laserRadius")):
                pass
            elif f.skill and f.shield():
                dd = ch["dashDuration"]
                travel = f.dash_length * (min(1.0, f.ex_elapsed / dd) - min(1.0, prev_ex_elapsed / dd))
                if travel > 0.0:
                    count = max(1, math.ceil(travel / 0.08))
                    sx = math.sin(f.ex_start_yaw) * travel / count
                    sz = math.cos(f.ex_start_yaw) * travel / count
                    for _ in range(count):
                        if not can_stand_at(f.x + sx, f.z + sz):
                            break
                        step_pos(f, sx, sz)
            elif f.skill:
                raw_yaw = math.atan2(opp.x - f.x, opp.z - f.z)
                diff = angle_diff(f.ex_start_yaw, raw_yaw)
                clamped_yaw = f.ex_start_yaw + clamp(diff, -EX_TRACK_MAX_ANGLE_RAD, EX_TRACK_MAX_ANGLE_RAD)
                hd = max(0.5, dist)
                gx = f.x + math.sin(clamped_yaw) * hd
                gz = f.z + math.cos(clamped_yaw) * hd
                tlag = 1.0 - math.exp(-ai["aimLagRate"] * 0.7 * ai_step_dt)
                f.ex_tx += (gx - f.ex_tx) * tlag
                f.ex_ty += (target_y - f.ex_ty) * tlag
                f.ex_tz += (gz - f.ex_tz) * tlag
                turn_toward(f, f.ex_tx, f.ex_tz, ai_step_dt, min(rules["turn"], EX_TRACK_SPEED))
            elif firing:
                turn_toward(f, f.aim_x, f.aim_z, dt, rules["turn"] * 0.8)
            elif can_dodge and dodge is not None:
                f.sprinting = True
                f.kneel = False
                spd = rules["sprint"] * ai["moveSpeedScale"]
                if not step_pos(f, dodge[0] * spd * dt, dodge[1] * spd * dt):
                    f.strafe_dir = -f.strafe_dir
                turn_toward(f, f.x + dodge[0], f.z + dodge[1], dt, rules["turn"] * 0.85)
            elif f.plan_kind is not None:
                f.sprinting = True
                f.kneel = False
                if f.plan_path:
                    gx, gz = f.plan_path[0]
                    rem = math.hypot(gx - f.x, gz - f.z)
                    if rem > 1e-6:
                        tr = min(rem, rules["sprint"] * ai["moveSpeedScale"] * dt)
                        turn_toward(f, gx, gz, dt, rules["turn"] * 0.78)
                        step_pos(f, ((gx - f.x) / rem) * tr, ((gz - f.z) / rem) * tr)
                    after = math.hypot(gx - f.x, gz - f.z)
                    if after < 0.001 or (rem > 1e-6 and after >= rem - 1e-5):
                        f.plan_path.pop(0)
            elif (not f.reloading) and f.hold_time <= 0.0 and dist > 0.1:
                f.route_timer -= dt
                if f.can_see and not f.blocked and f.stalled < 0.45:
                    f.route.clear()
                if (
                    (f.blocked or f.stalled >= 0.45 or f.route)
                    and f.route_timer <= 0.0
                    and (not f.route or (f.route_tx - opp.x) ** 2 + (f.route_tz - opp.z) ** 2 > 2.25 or f.stalled >= 0.45)
                    and planning_route > 0
                ):
                    planning_route -= 1
                    f.route = nav.approach(f.x, f.z, opp.x, opp.z)
                    f.route_tx, f.route_tz = opp.x, opp.z
                    f.route_timer = 0.6
                    f.stalled = 0.0
                if f.route:
                    f.sprinting = True
                    f.kneel = False
                    gx, gz = f.route[0]
                    rem = math.hypot(gx - f.x, gz - f.z)
                    if rem > 1e-6:
                        tr = min(rem, rules["sprint"] * ai["moveSpeedScale"] * dt)
                        turn_toward(f, gx, gz, dt, rules["turn"] * 0.78)
                        step_pos(f, ((gx - f.x) / rem) * tr, ((gz - f.z) / rem) * tr)
                    after = math.hypot(gx - f.x, gz - f.z)
                    if after < 0.001 or (rem > 1e-6 and after >= rem - 1e-5):
                        f.route.pop(0)
                else:
                    tx_dir, tz_dir = dx / dist, dz / dist
                    rx_dir, rz_dir = tz_dir, -tx_dir  # cross((0,1,0), toPlayer)
                    des_x = 0.0
                    des_z = 0.0
                    if not f.can_see:
                        des_x += tx_dir * 0.85 + rx_dir * f.strafe_dir * 0.55
                        des_z += tz_dir * 0.85 + rz_dir * f.strafe_dir * 0.55
                    elif f.shield():
                        # Hoshino aggressively closes into shotgun range and avoids backing off.
                        if advance:
                            des_x += tx_dir * 1.25 + rx_dir * f.strafe_dir * 0.25
                            des_z += tz_dir * 1.25 + rz_dir * f.strafe_dir * 0.25
                        else:
                            push = 0.5 if dist > ideal_min else 0.0
                            des_x += tx_dir * push + rx_dir * f.strafe_dir * 0.55
                            des_z += tz_dir * push + rz_dir * f.strafe_dir * 0.55
                    else:
                        if advance:
                            des_x += tx_dir * 0.8
                            des_z += tz_dir * 0.8
                        elif dist < min(ideal_min, ch["shotRange"] * 0.7):
                            des_x -= tx_dir * 0.7
                            des_z -= tz_dir * 0.7
                        des_x += rx_dir * f.strafe_dir * 0.78
                        des_z += rz_dir * f.strafe_dir * 0.78
                    dlen = math.hypot(des_x, des_z)
                    if dlen > 0.1:
                        des_x /= dlen
                        des_z /= dlen
                        f.sprinting = (
                            (not f.can_see)
                            or dist > ideal_max
                            or ((not f.shield()) and dist < ideal_min)
                            or opp.skill
                            or (
                                f.sprinting
                                and (
                                    dist > ideal_max - 1.0
                                    or ((not f.shield()) and dist < ideal_min + 1.0)
                                )
                            )
                        )
                        spd = (rules["sprint"] if f.sprinting else rules["walk"]) * ai["moveSpeedScale"]
                        sx = des_x * spd * dt
                        sz = des_z * spd * dt
                        if would_enter_laser(f, f.x + sx, f.z + sz, lasers, rng):
                            f.strafe_dir = -f.strafe_dir
                        else:
                            if not step_pos(f, sx, sz):
                                f.strafe_dir = -f.strafe_dir
                        prog = (f.x - bx) * des_x + (f.z - bz) * des_z
                        f.stalled = f.stalled + dt if prog < spd * dt * 0.35 else 0.0
                        turn_toward(f, f.x + des_x, f.z + des_z, dt, rules["turn"] * 0.65)

            moving = math.hypot(f.x - bx, f.z - bz) > 0.0001
            f.guard = f.shield() and (not moving) and (not f.switching)

            # Fire EX shots (non-summon, non-laser)
            if f.skill and (not f.summon) and (not ch.get("laserRadius")) and (not f.shield()):
                while f.ex_step < len(f.ex_events):
                    ev_time, weapon = f.ex_events[f.ex_step]
                    clock = f.ex_time if f.piercing is not None else f.ex_elapsed * ch["exFireRate"]
                    if clock < ev_time:
                        break
                    if f.piercing is not None and clock > f.piercing[0]:
                        break
                    sy = 0.78 if f.kneel else 1.05
                    rdx, rdy, rdz = f.ex_tx - f.x, f.ex_ty - sy, f.ex_tz - f.z
                    if f.barrage:
                        ddx, ddy, ddz = scatter_dir(
                            rdx, rdy, rdz, ch["sweepAngle"], ch["verticalAngle"], rng
                        )
                    else:
                        spread = ai["azusaExSpreadDeg"] if f.piercing is not None else ai["exSpreadDeg"]
                        ddx, ddy, ddz = apply_spread(rdx, rdy, rdz, spread, rng)
                    if f.piercing is not None:
                        mdx, mdy, mdz = v_norm(math.sin(f.yaw), 0.0, math.cos(f.yaw))
                        if mdx * ddx + mdy * ddy + mdz * ddz < f.piercing[1]:
                            # Still within tolerance normally; if outside, skip like shots.js
                            break
                    is_last = f.ex_step == len(f.ex_events) - 1
                    blast = (
                        (round(ch["blastPower"] * ai["exDamageScale"]), ch["blastRadius"], ch["blastDelay"])
                        if ch.get("blastRadius") and is_last
                        else None
                    )
                    pwr = round(
                        (ch["exPistolPower"] if weapon == "pistol" else ch["exPower"])
                        * ai["exDamageScale"]
                    )
                    launch(
                        f,
                        f.x,
                        sy,
                        f.z,
                        ddx,
                        ddy,
                        ddz,
                        power=pwr,
                        speed=ch["exSpeed"],
                        max_range=global_range,
                        ex=True,
                        penetration=ch["penetration"] / 100.0 if f.piercing is not None else 0.0,
                        pellets=int(ch["pellets"]) if (weapon == "fire_01" and ch.get("pellets")) else None,
                        pellet_angle=ch.get("exPelletAngle", 0.0),
                        blast=blast,
                    )
                    f.ex_step += 1
            # Fire normal weapon
            elif firing and f.ammo > 0 and f.delay <= 0.0:
                sy = 0.72 if f.kneel else 1.05
                rdx, rdy, rdz = f.aim_x - f.x, f.aim_y - sy, f.aim_z - f.z
                ddx, ddy, ddz = apply_spread(rdx, rdy, rdz, ai["spreadDeg"], rng)
                launch(
                    f,
                    f.x,
                    sy,
                    f.z,
                    ddx,
                    ddy,
                    ddz,
                    power=round(ch["power"] * ai["damageScale"]),
                    speed=ch["speed"] * ai["bulletSpeedScale"],
                    max_range=ch["shotRange"],
                    ex=False,
                    pellets=int(ch["pellets"]) if ch.get("pellets") else None,
                    pellet_angle=ch.get("pelletAngle", 0.0),
                )
                f.ammo -= 1
                f.burst_left -= 1
                f.delay = 60.0 / (ch["rpm"] * ai["rpmScale"])
                if f.burst_left <= 0 and f.ammo > 0:
                    f.burst_rest = (
                        rng.uniform(ai["burstRestMin"] * 0.35, ai["burstRestMax"] * 0.45)
                        if f.shield()
                        else rng.uniform(ai["burstRestMin"], ai["burstRestMax"])
                    )
                    f.burst_left = rng.randint(int(ai["burstMin"]), int(ai["burstMax"]))
                    f.kneel = f.can_kneel and (rng.random() < ai["kneelChance"] / 100.0)

        # Advance Himari support summons (Rio Battle EX)
        alive_supports: List[SupportSummon] = []
        for s in supports:
            shooter = fighters[s.owner]
            if shooter.hp <= 0:
                continue
            s.clock += ex_dt * anim_speed * shooter.ch["exFireRate"]
            while s.step < len(s.events) and s.clock >= s.events[s.step][0]:
                if s.step == 0:
                    shooter.ex_step = 1
                ddx, ddy, ddz = scatter_dir(
                    s.tx - s.ox,
                    s.ty - s.oy,
                    s.tz - s.oz,
                    shooter.ch["sweepAngle"],
                    shooter.ch["verticalAngle"],
                    rng,
                )
                launch(
                    shooter,
                    s.ox,
                    s.oy,
                    s.oz,
                    ddx,
                    ddy,
                    ddz,
                    power=round(shooter.ch["exPower"] * shooter.ai["exDamageScale"]),
                    speed=shooter.ch["exSpeed"],
                    max_range=global_range,
                    ex=True,
                )
                s.step += 1
            if s.step < len(s.events):
                alive_supports.append(s)
        supports = alive_supports

        # Advance Arisu lasers
        alive_lasers: List[LaserStrike] = []
        for l in lasers:
            shooter = fighters[l.owner]
            if shooter.hp <= 0:
                continue
            l.clock += (ex_dt if shooter.skill else dt) * anim_speed
            age = l.clock - l.delay
            while l.ticks < l.max_ticks and age >= l.ticks * l.interval:
                l.ticks += 1
                victim = fighters[1 - l.owner]
                if victim.hp > 0 and math.hypot(victim.x - l.cx, victim.z - l.cz) <= l.radius:
                    victim.laser_ticks_hit += 1
                    apply_damage(victim, l.power, 0.0, armor, shooter)
            if age < l.duration + 0.4:
                alive_lasers.append(l)
            else:
                l.placed = False
                if shooter.skill and shooter.ch.get("laserRadius"):
                    shooter.ex_step = 1
        lasers = alive_lasers

    f0, f1 = fighters
    if f0.hp <= 0 and f1.hp <= 0:
        winner = None
    elif f0.hp <= 0:
        winner = 1
    elif f1.hp <= 0:
        winner = 0
    else:
        r0 = f0.hp / f0.max_hp
        r1 = f1.hp / f1.max_hp
        winner = 0 if r0 > r1 else 1 if r1 > r0 else None

    return {
        "winner": winner,
        "duration": round(elapsed_time, 2),
        "timeout": f0.hp > 0 and f1.hp > 0,
        "hp_a": round(f0.hp, 1),
        "hp_b": round(f1.hp, 1),
        "ex_casts_a": f0.ex_casts,
        "ex_casts_b": f1.ex_casts,
        "laser_dodges_a": f0.laser_dodges,
        "laser_dodges_b": f1.laser_dodges,
        "laser_ticks_hit_a": f0.laser_ticks_hit,
        "laser_ticks_hit_b": f1.laser_ticks_hit,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Headless 1v1 battle simulator on roof map")
    parser.add_argument("--subject", default="Azusa", choices=MODELS, help="Subject character")
    parser.add_argument("--repeats", type=int, default=20, help="Matches per opponent")
    parser.add_argument("--hz", type=int, default=60, help="Simulation tick rate")
    parser.add_argument("--seed", type=int, default=20270101, help="RNG seed")
    parser.add_argument("--settings", type=Path, default=DEFAULT_SETTINGS, help="Settings JSON path")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output JSON path")
    parser.add_argument(
        "--laser-dodge",
        type=float,
        default=None,
        help="Override ai.laserDodgeChance (0-100)",
    )
    args = parser.parse_args()

    cfg = json.loads(args.settings.read_text(encoding="utf-8"))
    if args.laser_dodge is not None:
        cfg["ai"]["laserDodgeChance"] = args.laser_dodge

    nav = RoofNav(extent=10.0)
    rng = random.Random(args.seed)
    subject = args.subject
    opponents = [m for m in MODELS if m != subject]

    t0 = time.perf_counter()
    results = []
    total_wins = 0
    total_draws = 0
    total_matches = 0

    for opp in opponents:
        wins = 0
        losses = 0
        draws = 0
        timeouts = 0
        dur_sum = 0.0
        dodge_sum = 0
        laser_hit_sum = 0
        opp_ex_sum = 0
        matches = []
        for i in range(args.repeats):
            # Alternate spawn side so roof's asymmetric cover cannot bias the matchup.
            swap = (i % 2) == 1
            a, b = (opp, subject) if swap else (subject, opp)
            r = simulate_duel(a, b, cfg, nav, rng, hz=args.hz, laser_dodge_override=args.laser_dodge)
            if r["winner"] is None:
                draws += 1
                res_label = "draw"
            elif (r["winner"] == 1 and swap) or (r["winner"] == 0 and not swap):
                wins += 1
                res_label = "win"
            else:
                losses += 1
                res_label = "loss"
            if r["timeout"]:
                timeouts += 1
            dur_sum += r["duration"]
            dodge_sum += r["laser_dodges_b"] if swap else r["laser_dodges_a"]
            laser_hit_sum += r["laser_ticks_hit_b"] if swap else r["laser_ticks_hit_a"]
            opp_ex_sum += r["ex_casts_a"] if swap else r["ex_casts_b"]
            matches.append({"game": i + 1, "swapped": swap, "result": res_label, "duration": r["duration"]})

        win_rate = wins / args.repeats * 100.0
        total_wins += wins
        total_draws += draws
        total_matches += args.repeats
        row = {
            "opponent": opp,
            "opponent_zh": ZH_NAMES[opp],
            "wins": wins,
            "losses": losses,
            "draws": draws,
            "timeouts": timeouts,
            "win_rate_pct": round(win_rate, 1),
            "avg_duration_s": round(dur_sum / args.repeats, 1),
            "azusa_laser_dodges": dodge_sum,
            "azusa_laser_ticks_hit": laser_hit_sum,
            "opp_ex_casts": opp_ex_sum,
            "matches": matches,
        }
        results.append(row)

    elapsed = time.perf_counter() - t0
    overall_wr = total_wins / max(1, total_matches) * 100.0
    dodge_pct = cfg["ai"].get("laserDodgeChance", 65)

    summary = {
        "map": "roof",
        "subject": subject,
        "subject_zh": ZH_NAMES[subject],
        "repeats": args.repeats,
        "hz": args.hz,
        "seed": args.seed,
        "laser_dodge_chance_pct": dodge_pct,
        "total_matches": total_matches,
        "total_wins": total_wins,
        "total_losses": total_matches - total_wins - total_draws,
        "total_draws": total_draws,
        "overall_win_rate_pct": round(overall_wr, 1),
        "elapsed_s": round(elapsed, 2),
        "matchups": results,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"Map: roof | {ZH_NAMES[subject]} ({subject}) 1v1 x{args.repeats} | "
        f"laserDodgeChance={dodge_pct}% | {args.hz}Hz | seed={args.seed} | {elapsed:.2f}s"
    )
    print(f"{'Opponent':<24} {'W-L-D':<9} {'WinRate':>8} {'AvgDur':>8} {'Dodge/Hit':>10}")
    print("-" * 65)
    for row in results:
        extra = (
            f"{row['azusa_laser_dodges']}/{row['azusa_laser_ticks_hit']}"
            if row["opponent"] == "Arisu (Battle)"
            else "-"
        )
        print(
            f"{row['opponent']:<24} "
            f"{row['wins']}-{row['losses']}-{row['draws']:<5} "
            f"{row['win_rate_pct']:>7.1f}% "
            f"{row['avg_duration_s']:>7.1f}s "
            f"{extra:>10}"
        )
    print("-" * 65)
    print(
        f"{'OVERALL':<24} "
        f"{total_wins}-{total_matches - total_wins - total_draws}-{total_draws:<5} "
        f"{overall_wr:>7.1f}%"
    )
    print(f"Saved: {args.output}")


if __name__ == "__main__":
    main()
