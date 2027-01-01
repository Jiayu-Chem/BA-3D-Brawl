// Configuration is saved as numeric fields like the rest of the training console.
// Selects use stable indices in the model and map lists.
export const mobs = [
  'Genbu Store Mob (AR)',
  'Genbu Store Mob (MG)',
  'Genbu Store Mob (SG)',
  'Genryumon Mob (AR)',
  'Genryumon Mob (HG)',
  'Genryumon Mob (MG)',
]
const lanes = [
  [
    [0, -5.5],
    [-5.6, -4.5],
    [5.6, -4.5],
    [-7, 0],
    [7, 0],
  ],
  [
    [0, -6.5],
    [5.4, -2],
    [-5.4, -2],
    [7, -7],
    [-7, -7],
  ],
]
const weapons = {
  AR: { label: '步枪兵', capacity: 18, rpm: 360, power: 52 },
  MG: { label: '机枪兵', capacity: 36, rpm: 540, power: 38 },
  SG: { label: '霰弹兵', capacity: 6, rpm: 85, power: 135, pellets: 8, pelletAngle: 5 },
  HG: { label: '手枪兵', capacity: 10, rpm: 240, power: 65 },
}

export const mobLabels = mobs.map(
  (model, i) =>
    '0' + (60 + i) + ' · ' + (i < 3 ? '玄武' : '玄龙') + weapons[model.slice(-3, -1)].label,
)
const axis = (label, value) => [label + ' · m', value, -27, 27, 0.1]
const multiplier = (label, value = 1, min = 0) => [label + '倍率', value, min, 50, 0.05]
const choice = (label, value, options) => [label, value, 0, options.length - 1, 1, options]
export function makeDungeonGroups(models, maps) {
  const groups = {
    关卡规则: {
      map: choice('副本地图', 0, Object.values(maps)),
      waveCount: ['小怪波数', 2, 0, 4, 1],
      restSeconds: ['波间休整 · 秒', 5, 0, 120, 0.1],
      timeLimit: ['总时限 · 秒（0 不限）', 0, 0, 3600, 1],
      spacing: ['出生安全间距 · m', 5, 0.5, 15, 0.1],
      boss: choice('最终 BOSS', models.indexOf('Hoshino (Battle)'), models),
      bossX: axis('BOSS 出生 X', 0),
      bossZ: axis('BOSS 出生 Z', -5.5),
    },
  }
  for (const [key, label] of [
    ['solo', '单人'],
    ['squad', '三人小队'],
  ]) {
    const solo = key === 'solo'
    const row = (groups[label + ' · 难度'] = {
      [key + 'MobHp']: multiplier('小怪生命', 1, 0.05),
      [key + 'Power']: multiplier('小怪伤害', solo ? 0.55 : 1),
      [key + 'BossHp']: multiplier('BOSS 生命', solo ? 2 : 5, 0.05),
      [key + 'BossPower']: multiplier('BOSS 普攻'),
      [key + 'BossEx']: multiplier('BOSS EX 伤害'),
      [key + 'BossMove']: multiplier('BOSS 移速', 1, 0.05),
    })
    if (!solo)
      Object.assign(row, {
        allyHp: multiplier('队友生命', 1, 0.05),
        allyPower: multiplier('队友普攻'),
        allyEx: multiplier('队友 EX 伤害'),
        allyMove: multiplier('队友移速', 1, 0.05),
      })
  }
  for (let w = 1; w <= groups.关卡规则.waveCount[3]; w++) {
    const prefix = 'wave' + w
    const row = (groups['第 ' + w + ' 波 · 编成与出生点'] = {
      [prefix + 'Count']: ['出场人数', 3, 1, 5, 1],
    })
    lanes[(w - 1) % 2].forEach(([x, z], i) => {
      const slot = prefix + 'Slot' + (i + 1)
      row[slot] = choice('位置 ' + (i + 1) + ' · 小怪', ((w - 1) * 3 + i) % mobs.length, mobLabels)
      row[slot + 'X'] = axis('位置 ' + (i + 1) + ' · X', x)
      row[slot + 'Z'] = axis('位置 ' + (i + 1) + ' · Z', z)
    })
  }
  mobs.forEach((model, i) => {
    const gun = weapons[model.slice(-3, -1)]
    const prefix = 'mob' + (60 + i)
    const row = (groups[mobLabels[i] + ' · ' + model.slice(-4)] = {})
    const params = {
      Hp: ['生命', 420, 1, 1000000, 1],
      Defense: ['防御', 20, 0, 10000, 1],
      Power: ['单发伤害', gun.power, 0, 100000, 1],
      Capacity: ['弹匣容量', gun.capacity, 1, 999, 1],
      Rpm: ['射速 · 发/分钟', gun.rpm, 30, 1200, 1],
      Speed: ['弹速 · m/s', 25, 5, 300],
      ShotRange: ['射程 · m', gun.pellets ? 14 : 32, 1, 150],
      Reload: ['换弹速度倍率', 1, 0.1, 10],
      Move: multiplier('移速', 1, 0.05),
    }
    if (gun.pellets) {
      params.Pellets = ['每发弹丸数', gun.pellets, 1, 60, 1]
      params.PelletAngle = ['霰弹散布半角 · °', gun.pelletAngle, 0, 45]
    }
    if (model.endsWith('(AR)')) {
      params.Kneel = ['点射后蹲下概率 · %（-1 跟随 AI）', -1, -1, 100, 1]
      params.Bonus = ['蹲射加成 · %', 0, 0, 500, 1]
    }
    for (const [k, v] of Object.entries(params)) row[prefix + k] = v
  })
  return groups
}

export function buildDungeon(d, models, maps) {
  const waves = [],
    spawnLanes = []
  for (let w = 1; w <= d.waveCount; w++) {
    const key = 'wave' + w
    const slots = Array.from({ length: d[key + 'Count'] }, (_, i) => key + 'Slot' + (i + 1))
    waves.push(slots.map((slot) => mobs[d[slot]]))
    spawnLanes.push(slots.map((slot) => [d[slot + 'X'], 0, d[slot + 'Z']]))
  }
  const boss = models[d.boss]
  waves.push([boss])
  spawnLanes.push([[d.bossX, 0, d.bossZ]])
  return { waves, spawnLanes, boss, mapId: Object.keys(maps)[d.map] }
}

export function mobConfig(model, d) {
  const prefix = 'mob' + (60 + mobs.indexOf(model))
  const value = (k) => d[prefix + k]
  return {
    mob: true,
    label: weapons[model.slice(-3, -1)].label,
    heal: 0,
    bonus: value('Bonus') ?? 0,
    hp: value('Hp'),
    defense: value('Defense'),
    power: value('Power'),
    capacity: value('Capacity'),
    rpm: value('Rpm'),
    speed: value('Speed'),
    shotRange: value('ShotRange'),
    reload: value('Reload'),
    pellets: value('Pellets'),
    pelletAngle: value('PelletAngle'),
  }
}

export function dungeonAI(ai, d, squad, ally, model) {
  const party = squad ? 'squad' : 'solo'
  const mob = mobs.indexOf(model)
  const prefix = mob >= 0 ? 'mob' + (60 + mob) : ally ? 'ally' : party + 'Boss'
  const tuning = { ...ai }
  tuning.hpScale *= d[mob >= 0 ? party + 'MobHp' : prefix + 'Hp']
  tuning.damageScale *= d[mob >= 0 ? party + 'Power' : prefix + 'Power']
  tuning.moveSpeedScale *= d[prefix + 'Move']
  if (mob < 0) tuning.exDamageScale *= d[prefix + 'Ex']
  if (d[prefix + 'Kneel'] >= 0) tuning.kneelChance = d[prefix + 'Kneel']
  return tuning
}

export function createDungeon() {
  return { wave: 0, remaining: 0, elapsed: 0, result: null }
}

// Only called on live simulation ticks, after the roster has loaded.
export function advanceDungeon(run, dt, allies, enemies, config) {
  if (run.result) return
  run.elapsed += dt
  if (!allies || (config.timeLimit && run.elapsed >= config.timeLimit)) return (run.result = 'lose')
  if (run.remaining > 0) {
    run.remaining = Math.max(0, run.remaining - dt)
    if (run.remaining < 1e-8) {
      run.remaining = 0
      run.wave++
      return 'spawn'
    }
  } else if (!enemies) {
    if (run.wave === config.waveCount) return (run.result = 'win')
    run.remaining = config.restSeconds
    if (!run.remaining) {
      run.wave++
      return 'spawn'
    }
    return 'rest'
  }
}
