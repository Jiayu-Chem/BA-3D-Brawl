import { makeDungeonGroups, buildDungeon } from './dungeon.mjs'
import defaults from './default-settings.json' with { type: 'json' }
export const maps = {
  roof: '天台训练场',
  coast: '潮汐冲浪站',
  school: '校园中庭',
  market: '商业街',
  desert: '沙漠前哨',
  factory: '军工厂',
  ice: '冰封海域',
  tunnel: '废弃隧道',
}
// Each numeric field defines its label, initial value, minimum, maximum and precision.
export const models = [
  'Saori',
  'Azusa',
  'Mika',
  'Hoshino (Battle)',
  'Neru (School Uniform)',
  'Miyako',
  'Hina',
  'Aru',
  'Rio (Battle)',
  'Arisu (Battle)',
]
export const groups = {
  移动与动作: {
    animationSpeed: ['全角色动作播放倍率', 1, 0.1, 2],
    walk: ['常速 · m/s', 2.5, 0.1, 10],
    sprint: ['疾跑 · m/s', 3.65, 0.1, 10],
    turn: ['转身 · rad/s', 17, 1, 60],
    brake: ['触发急停所需疾跑 · 秒', 0.5, 0, 5],
    raise: ['举枪 · 秒', 0.13, 0.01, 2],
    lower: ['收枪 · 秒', 0.28, 0.01, 2],
    stop: ['急停动作 · 秒', 0.28, 0.01, 2],
    blendFade: ['默认动作过渡 · 秒', 0.13, 0.01, 1],
    moveAnimBase: ['跑动动画基准速度 · m/s', 2.5, 0.5, 10, 0.1],
  },
  训练靶与伤害: {
    targetHp: ['靶子生命', 1200, 1, 1000000, 1],
    targetDef: ['靶子防御', 25, 0, 10000, 1],
    counter: ['反击伤害', 180, 0, 100000, 1],
    warning: ['反击延迟 · 秒', 1.5, 0.01, 60],
    respawn: ['靶子重生 · 秒', 3, 0.01, 60],
    armor: ['减伤公式基数', 100, 1, 10000, 1],
  },
  镜头与瞄准: {
    aimAssist: ['辅助瞄准默认状态', 0, 0, 1, 1],
    sensitivity: ['鼠标灵敏度 · 倍', 1, 0.01, 5],
    aimSensitivity: ['EX 灵敏度 · %', 45, 1, 200],
    slow: ['EX 瞄准速度 · %', 5, 1, 100],
    distance: ['初始镜头距离 · m', 3.55, 2.5, 5],
    minDistance: ['最近镜头距离 · m', 2.5, 1, 5, 0.05],
    maxDistance: ['最远镜头距离 · m', 5, 2.5, 12, 0.1],
    fov: ['视野 · °', 44, 25, 95],
    smoothing: ['镜头跟随速率', 32, 1, 100],
    cameraLimit: ['镜头转速上限 · rad/s', 14, 1, 60],
    arrows: ['方向键转速 · rad/s', 2, 0.1, 10],
    zoom: ['滚轮缩放 · 倍', 1, 0.1, 5],
    range: ['EX 与训练靶射程 · m', 40, 5, 150],
    minPitch: ['最小俯角 · rad', -0.15, -1.2, 0.5],
    maxPitch: ['最大仰角 · rad', 0.95, 0.2, 1.5],
    shoulderOffset: ['越肩水平偏移 · m', 0.55, -1.5, 1.5, 0.05],
    cameraHeightOffset: ['镜头注视高度 · m', 1, 0.2, 2.2, 0.05],
  },
  战斗与特效: {
    targetRadius: ['训练靶半径 · m', 0.4, 0.15, 1.2],
    hitFlash: ['命中闪烁时长 · 秒', 0.18, 0.02, 1],
    tracerFade: ['破甲光轨淡出 · 秒', 0.36, 0.05, 2],
    exTimeScale: ['EX 期间全局速度 · 倍', 0.25, 0.05, 1, 0.05],
    exDefenseBonus: ['EX 期间防御加成 · %', 100, 0, 1000, 5],
    playerHitboxRadius: ['玩家受击半径 · m', 0.3, 0.1, 0.8],
    playerHeightStand: ['玩家站姿高度 · m', 1.4, 0.6, 2.2, 0.05],
    playerHeightKneel: ['玩家蹲姿高度 · m', 1.0, 0.4, 1.8, 0.05],
    opponentHitboxRadius: ['AI 受击半径 · m', 0.34, 0.1, 0.8],
    opponentHeightStand: ['AI 站姿高度 · m', 1.45, 0.6, 2.2, 0.05],
    opponentHeightKneel: ['AI 蹲姿高度 · m', 1.05, 0.4, 1.8, 0.05],
  },
}
export const aiGroups = {
  生存与火力: {
    hpScale: ['AI 生命倍率', 0.9, 0.1, 5, 0.05],
    damageScale: ['AI 普攻伤害倍率', 0.55, 0.05, 5, 0.05],
    exDamageScale: ['AI EX 伤害倍率', 0.5, 0.05, 5, 0.05],
    rpmScale: ['AI 射速倍率', 0.72, 0.1, 3, 0.02],
    bulletSpeedScale: ['AI 弹速倍率', 0.85, 0.2, 3, 0.05],
  },
  瞄准与反应: {
    spreadDeg: ['普攻散布角 · °', 5.2, 0, 30, 0.1],
    exSpreadDeg: ['通用 EX 散布角（梓除外） · °', 4.0, 0, 30, 0.1],
    azusaExSpreadDeg: ['梓 EX 散布角 · °', 2.2, 0, 30, 0.1],
    aimLagRate: ['瞄准跟随速率', 3.4, 0.5, 20, 0.1],
    reactionMin: ['反应延迟下限 · 秒', 0.55, 0, 5, 0.05],
    reactionMax: ['反应延迟上限 · 秒', 0.85, 0, 5, 0.05],
  },
  射击节奏与EX: {
    burstMin: ['每轮点射最少 · 发', 3, 1, 50, 1],
    burstMax: ['每轮点射最多 · 发', 5, 1, 50, 1],
    burstRestMin: ['点射停顿下限 · 秒', 1.05, 0, 10, 0.05],
    burstRestMax: ['点射停顿上限 · 秒', 1.65, 0, 10, 0.05],
    exRangeMin: ['EX 最小距离 · m', 1, 0, 30],
    exRangeMax: ['EX 最大距离 · m', 24, 1, 80],
    exArmorScale: ['宫子 EX 护甲倍率', 1, 0, 5],
    exInitialCooldown: ['开局 EX 冷却 · 秒', 7.5, 0, 60, 0.5],
    exCooldownScale: ['EX 冷却倍率', 2.2, 0.5, 10, 0.05],
    exCooldownMin: ['EX 最短冷却 · 秒', 10, 0, 120, 0.5],
  },
  走位与回合: {
    moveSpeedScale: ['AI 移速倍率', 0.72, 0.1, 2, 0.02],
    idealDistMin: ['偏好交战近距 · m', 5.5, 1, 30, 0.5],
    idealDistMax: ['偏好交战远距 · m', 11.5, 2, 40, 0.5],
    kneelChance: ['点射蹲下概率 · %', 25, 0, 100, 1],
    laserDodgeChance: ['躲避爱丽丝 EX 概率 · %', 65, 0, 100, 1],
    strafeSwitchMin: ['横移变向最短 · 秒', 1.4, 0.2, 10, 0.1],
    strafeSwitchMax: ['横移变向最长 · 秒', 2.8, 0.2, 15, 0.1],
    roundLimit: ['对局时间限制 · 秒', 120, 10, 600, 1],
    retargetTime: ['混战重新选敌间隔 · 秒', 0.8, 0.1, 10],
    focusBias: ['混战优先残血目标 · m', 3, 0, 30],
    playerBias: ['混战优先攻击玩家 · m', 0, -30, 30],
    spawnSpacing: ['混战出生间距 · m', 4, 1, 6],
    roundDelay: ['结算最短展示 · 秒', 2.6, 0.5, 15, 0.1],
  },
  星野形态决策: {
    shieldHp: ['持盾生命阈值 · %', 40, 0, 100, 1],
    shieldDistance: ['近身持盾距离 · m', 4, 0, 30],
    switchInterval: ['切换后最短维持 · 秒', 3, 0, 30],
    shieldEx: ['对手释放 EX 时持盾 · 0 关 / 1 开', 1, 0, 1, 1],
    dashStop: ['冲刺保留距离 · m', 1.2, 0, 6],
  },
}
const common = {
  capacity: ['弹匣容量 · 发', 15, 1, 999, 1],
  rpm: ['射速 · 发/分钟', 400, 30, 1200, 1],
  power: ['普攻伤害', 100, 0, 100000, 1],
  speed: ['子弹速度 · m/s', 28, 5, 300],
  hp: ['生命上限', 1000, 1, 1000000, 1],
  heal: ['治疗包恢复量', 150, 0, 100000, 1],
  healCooldown: ['治疗包冷却 · 秒', 20, 0, 300],
  defense: ['防御', 50, 0, 10000, 1],
  bonus: ['蹲射加成 · %', 25, 0, 500],
  reload: ['换弹播放速度 · 倍', 1, 0.1, 10],
  burstSize: ['每轮连射 · 发（0 不停顿）', 0, 0, 999, 1],
  burstPause: ['连射停顿 · 秒', 0.5, 0, 10],
}
// Hip-fire cone half-angle (degrees), optical zoom, normal shot range (metres).
const ballistics = {
  Saori: [1.6, 1.6, 45],
  Azusa: [1.2, 2, 55],
  Mika: [2.4, 1.35, 32],
  'Hoshino (Battle)': [2, 1.5, 40],
  'Neru (School Uniform)': [3, 1.2, 26],
  Miyako: [2.2, 1.4, 34],
  Hina: [1.8, 1, 50],
  Aru: [2.8, 3, 70],
  'Rio (Battle)': [1.9, 1.4, 30],
  'Arisu (Battle)': [2, 2, 55],
}
const weaponDefaults = {
  Aru: { capacity: 5, rpm: 45, power: 480, speed: 85 },
  'Rio (Battle)': { capacity: 12, rpm: 180, power: 165, speed: 38 },
  'Arisu (Battle)': { capacity: 6, rpm: 60, power: 360, speed: 75 },
}
const exDefaults = {
  Mika: { power: 48, start: 1.03 },
  'Hoshino (Battle)': { power: 120, start: 0.87 },
  'Neru (School Uniform)': { power: 28, start: 0.33 },
  Hina: { power: 40, start: 1 },
  Aru: { power: 500, start: 0.6 },
  'Rio (Battle)': { power: 120, start: 0.67 },
}
const times = [0.36, 0.46, 0.56, 1.7, 1.9, 2.1, 2.8]
export const dungeonGroups = makeDungeonGroups(models, maps)
export const dungeonPlan = (d) => buildDungeon(d, models, maps)
export const fields = {
  global: Object.assign({}, ...Object.values(groups)),
  ai: Object.assign({}, ...Object.values(aiGroups)),
  dungeon: Object.assign({}, ...Object.values(dungeonGroups)),
}
for (const model of models) {
  const row = (fields[model] = structuredClone(common))
  const [spread, zoom, range] = ballistics[model]
  row.hipSpread = ['腰射散布半角 · °', spread, 0, 30]
  row.aimZoom = ['瞄准倍率 · 倍（1 无瞄具）', zoom, 1, 8]
  row.shotRange = ['普攻射程 · m', range, 1, 150]
  for (const [key, value] of Object.entries(weaponDefaults[model] ?? {})) {
    row[key][1] = value
  }
  const formLabel = model === 'Hoshino (Battle)' ? '01 ' : ''
  row.exAnimSpeed = [formLabel + 'EX 动画播放速度 · 倍', 1, 0.1, 4, 0.05]
  if (model === 'Arisu (Battle)') {
    Object.assign(row, {
      bonus: ['架枪加成 · %', 25, 0, 500],
      cooldown: ['EX 冷却 · 秒', 5, 0, 300],
      exPower: ['EX 激光伤害', 1000, 0, 100000, 1],
      laserRadius: ['EX 激光半径 · m', 2.5, 0.1, 20],
      laserDelay: ['EX 落炮延时 · 秒', 1.8, 0.1, 10],
      laserDuration: ['EX 持续时间 · 秒', 2, 0.1, 20],
      laserInterval: ['EX 伤害间隔 · 秒', 0.2, 0.05, 5],
    })
    continue
  }
  if (model === 'Miyako') {
    Object.assign(row, {
      cooldown: ['EX 冷却 · 秒', 5, 0, 300],
      shieldPoints: ['EX 护甲值', 300, 0, 100000, 1],
      shieldSeconds: ['EX 护甲持续 · 秒', 6, 0, 60],
      defenseDown: ['EX 目标防御降低 · %', 50, 0, 100, 1],
      weakenSeconds: ['EX 减防持续 · 秒', 5, 0, 60],
    })
    continue
  }
  row.exFireRate = [formLabel + 'EX 射击速度 · 倍', 1, 0.1, 4, 0.05]
  if (model === 'Hoshino (Battle)') {
    row.power = ['普攻整发霰弹伤害', common.power[1], 0, 100000, 1]
    row.pellets = ['每发霰弹弹丸数（含 01 EX）', 10, 2, 24, 1]
    row.pelletAngle = ['普攻霰弹散布半角 · °', 4.5, 0.1, 20]
    row.exPelletAngle = ['01 EX 霰弹散布半角 · °', 3, 0.1, 20]
    row.dashAnimSpeed = ['02 EX 动画播放速度 · 倍', 1, 0.1, 4, 0.05]
    row.bonus = ['持盾瞄准加成 · %', 25, 0, 500]
    row.pistol = ['换弹手枪伤害', 55, 0, 100000, 1]
    row.pistolSpeed = ['换弹手枪弹速 · m/s', 28, 5, 300]
    row.arc = ['正面格挡角度 · °', 120, 1, 180]
    row.shieldReduction = ['02 常规持盾减伤 · %', 30, 0, 100, 1]
    row.shiftShieldReduction = ['02 按住 Shift 持盾减伤 · %', 30, 0, 100, 1]
    row.switchSpeed = ['切换形态速度 · 倍', 1, 0.1, 5]
  }
  if (model === 'Saori' || model === 'Azusa') {
    const ap = model === 'Azusa'
    Object.assign(row, {
      cooldown: ['EX 冷却 · 秒', 5, 0, 300],
      exPower: ['EX 单发伤害', ap ? 900 : 140, 0, 100000, 1],
      exSpeed: ['EX 弹速 · m/s', ap ? 58 : 36, 5, 300],
      exEndMargin: ['EX 收招提前 · 秒', 0.08, 0, 1],
    })
    if (ap)
      Object.assign(row, {
        penetration: ['无视防御 · %', 100, 0, 100],
        angle: ['枪口容差 · °', 10, 0.1, 90],
        time1: ['发射窗口开始 · 秒', 0.96, 0.01, 3.5],
        until: ['发射窗口结束 · 秒', 1.14, 0.01, 3.5],
      })
    else
      times.forEach(
        (t, i) => (row['time' + (i + 1)] = ['EX 第 ' + (i + 1) + ' 发 · 秒', t, 0.01, 3.9]),
      )
    continue
  }
  const battle = model === 'Hoshino (Battle)'
  const barrage = model === 'Hina'
  const dual = model === 'Neru (School Uniform)'
  const { power, start } = exDefaults[model]
  const sniper = model === 'Aru'
  const explosive = model === 'Mika' || sniper
  const prefix = battle ? '01 EX ' : 'EX '
  Object.assign(row, {
    cooldown: [prefix + '冷却 · 秒', 5, 0, 300],
    exPower: [
      prefix + (battle ? '整发霰弹伤害' : explosive ? '直击伤害' : '单发伤害'),
      power,
      0,
      100000,
      1,
    ],
    exSpeed: [prefix + '弹速 · m/s', sniper ? 100 : 48, 5, 300],
    time1: [prefix + '起射 · 秒', start, 0.01, 4],
  })
  if (explosive) {
    row.blastPower = ['EX 爆炸伤害', 650, 0, 100000, 1]
    row.blastRadius = ['EX 爆炸半径 · m', 2.5, 0.1, 20]
    row.blastDelay = ['EX 引爆延迟 · 秒', sniper ? 0.6 : 0.15, 0, 2]
    continue
  }
  if (barrage) {
    row.exCount = ['EX 弹幕发数', 201, 1, 600, 1]
    row.exInterval = ['EX 发射间隔 · 秒', 0.02, 0.005, 0.5, 0.005]
    row.sweepAngle = ['EX 水平散射全角 · °', 36, 1, 90]
    row.verticalAngle = ['EX 垂直散射全角 · °', 4, 0, 40]
  }
  if (model === 'Rio (Battle)') {
    row.time1 = ['召唤完成并恢复移动 · 秒', start, 0.01, 4]
    row.sweepDuration = ['日鞠散射持续时间 · 秒', 4.8, 0.1, 50]
    row.exCount = ['日鞠散射总发数', 61, 3, 600, 1]
    row.sweepAngle = ['水平散射全角 · °', 36, 1, 90]
    row.verticalAngle = ['垂直散射全角 · °', 6, 0, 40]
    row.retreatDuration = ['日鞠撤离时间 · 秒', 2, 0.2, 10]
    row.retreatHeight = ['撤离上升高度 · m', 6, 0, 20]
    row.retreatDistance = ['撤离后退距离 · m', 2, 0, 15]
  }
  if (dual) {
    row.exInterval = ['EX 每轮间隔 · 秒', 0.1, 0.01, 0.5]
    row.leftStart = ['EX 左枪起射 · 秒', 1.73, 0.01, 8]
    row.pairStart = ['EX 双枪起射 · 秒', 4.2, 0.01, 8]
  }
  if (battle)
    Object.assign(row, {
      pistolStart: ['01 EX 手枪起射 · 秒', 2.17, 0.01, 6],
      exPistolPower: ['01 EX 手枪单发伤害', 120, 0, 100000, 1],
      dashCooldown: ['02 EX 冷却 · 秒', 5, 0, 300],
      dashDistance: ['02 EX 最大冲刺距离 · m', 4, 0, 20],
      dashDuration: ['02 EX 冲刺时间 · 秒', 0.55, 0.1, 2.5],
      dashShieldReduction: ['02 EX 持盾减伤 · %', 70, 0, 100, 1],
      dashDefense: ['02 EX 防御加成 · %', 100, 0, 1000],
      dashBuffTime: ['02 EX 加成持续 · 秒', 6, 0, 60],
    })
}
// The console groups share these definitions with fields. Keep the schema's
// initial value only for new fields that aren't in the snapshot yet.
for (const [id, defs] of Object.entries(fields)) {
  for (const [key, def] of Object.entries(defs)) {
    if (defaults[id]?.[key] !== undefined) def[1] = defaults[id][key]
  }
}

export function settings(input = {}) {
  const output = {}
  for (const [id, defs] of Object.entries(fields)) {
    const row = (output[id] = {})
    for (const [key, [label, initial, min, max, step = 0.01]] of Object.entries(defs)) {
      // Older saves had a single healing amount for all characters.
      let fallback = key === 'heal' ? (input.global?.heal ?? initial) : initial
      // Older Rio saves stored a shot interval instead of the sweep duration.
      if (key === 'sweepDuration' && input[id]?.exInterval && input[id]?.exCount)
        fallback = Math.max(0.1, input[id].exInterval * (input[id].exCount - 1))
      const value = input[id]?.[key] === undefined ? fallback : input[id][key]
      if (
        !Number.isFinite(value) ||
        value < min ||
        value > max ||
        Math.abs(value / step - Math.round(value / step)) > 1e-6
      )
        throw Error(id + ' · ' + label + ' 超出范围或精度不符')
      row[key] = value
    }
  }
  const g = output.global
  const neru = output['Neru (School Uniform)']
  if (
    neru.leftStart <= neru.time1 + 11 * neru.exInterval ||
    neru.pairStart <= neru.leftStart + 11 * neru.exInterval
  )
    throw Error('尼禄每段单枪连射 12 发，请将下一段起射时间设在上一段末发之后')
  const hos = output['Hoshino (Battle)']
  if (hos.pistolStart <= hos.time1 + 12 / 30) throw Error('星野的手枪起射需晚于主枪末发')
  if (g.maxDistance < g.minDistance) throw Error('最远镜头距离不能小于最近镜头距离')
  if (g.distance < g.minDistance || g.distance > g.maxDistance)
    throw Error('初始镜头距离必须位于最近与最远镜头距离之间')
  if (g.maxPitch < g.minPitch) throw Error('最大仰角不能小于最小俯角')
  const a = output.ai
  if (a.exRangeMax < a.exRangeMin) throw Error('AI EX 最大距离不能小于最小距离')
  if (a.reactionMax < a.reactionMin) throw Error('AI 反应延迟上限不能小于下限')
  if (a.burstMax < a.burstMin) throw Error('AI 每轮点射最多发数不能小于最少发数')
  if (a.burstRestMax < a.burstRestMin) throw Error('AI 点射停顿上限不能小于下限')
  if (a.idealDistMax < a.idealDistMin) throw Error('AI 偏好交战远距不能小于近距')
  if (a.strafeSwitchMax < a.strafeSwitchMin) throw Error('AI 横移变向最长时间不能小于最短时间')
  if (output.Azusa.until <= output.Azusa.time1) throw Error('梓的发射窗口结束时间必须晚于开始时间')
  for (let i = 2; i <= 7; i++)
    if (output.Saori['time' + i] <= output.Saori['time' + (i - 1)])
      throw Error('纱织 EX 发射时间必须逐发递增')
  return output
}
