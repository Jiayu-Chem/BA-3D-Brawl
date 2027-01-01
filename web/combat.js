import { settings } from './settings.mjs'
const defaults = settings()
export const EX_TIME_SCALE = 0.25
export const EX_TRACK_MAX_ANGLE_DEG = 35
export const EX_TRACK_SPEED = 2.8

// Aiming slows the whole fight. An EX keeps its own animation and firing cadence.
export function combatStep(realDt, rules, aiming, casting) {
  const aimScale = aiming ? rules.slow / 100 : 1
  const exScale = casting ? (rules.exTimeScale ?? EX_TIME_SCALE) : 1
  return { dt: realDt * Math.min(aimScale, exScale), exDt: realDt * aimScale }
}

export function unit(maxHp, defense) {
  return {
    maxHp,
    hp: maxHp,
    defense,
    armorPoints: 0,
    armorMax: 0,
    armorTime: 0,
    weaken: 0,
    weakenTime: 0,
  }
}
export function tickStatus(u, dt) {
  u.armorTime = Math.max(0, u.armorTime - dt)
  u.weakenTime = Math.max(0, u.weakenTime - dt)
  if (!u.armorTime) u.armorPoints = u.armorMax = 0
  if (!u.weakenTime) u.weaken = 0
}
export function protect(caster, target, ch, scale = 1) {
  caster.armorTime = ch.shieldSeconds
  caster.armorPoints = ch.shieldSeconds ? Math.round(ch.shieldPoints * scale) : 0
  caster.armorMax = caster.armorPoints
  if (target?.hp) {
    target.weakenTime = ch.weakenSeconds
    target.weaken = ch.weakenSeconds ? ch.defenseDown / 100 : 0
  }
}

export function hitPower(power, bonus, defense, armor, pellets = 1) {
  return Math.round(((power / pellets) * (1 + bonus) * armor) / (armor + defense)) * pellets
}

export function damage(
  target,
  power,
  bonus = 0,
  penetration = 0,
  armor = 100,
  defenseBonus = 0,
  source = null,
) {
  const effectiveDefense =
    target.defense * (1 + defenseBonus) * (1 - penetration) * (1 - (target.weaken ?? 0))
  const incoming = hitPower(power, bonus, effectiveDefense, armor)
  const absorbed = Math.min(target.armorPoints ?? 0, incoming)
  if (absorbed) {
    target.armorPoints -= absorbed
    if (!target.armorPoints) target.armorMax = 0
  }
  const amount = Math.min(target.hp, incoming - absorbed)
  target.hp -= amount
  if (target.stats && amount > 0 && source?.stats && source !== target) {
    source.stats.dealt += amount
    if (!target.hp) source.stats.kills++
  }
  return amount
}

export function heal(target, amount) {
  if (!target.hp) return 0
  const restored = Math.min(target.maxHp - target.hp, amount)
  target.hp += restored
  return restored
}

export const medkitDuration = 2.5
function roundStats() {
  return { kills: 0, dealt: 0 }
}
export function createPlayer(student = defaults.Saori, rules = defaults.global) {
  const player = unit(student.hp, student.defense)
  return Object.assign(player, {
    stats: roundStats(),
    buffTime: 0,
    medkitCooldown: 0,
    healing: 0,
    reset() {
      player.stats = roundStats()
      tickStatus(player, Infinity)
      player.buffTime = 0
      player.hp = player.maxHp
      player.medkitCooldown = 0
      player.healing = 0
    },
    useMedkit() {
      if (
        !student.heal ||
        !player.hp ||
        player.hp >= player.maxHp ||
        player.medkitCooldown ||
        player.healing
      )
        return false
      player.healing = medkitDuration
      return true
    },
    receive(power = rules.counter, penetration = 0, defenseBonus = 0, source = null) {
      if (player.buffTime > 0) defenseBonus += student.dashDefense / 100
      return damage(player, power, 0, penetration, rules.armor, defenseBonus, source)
    },
    update(dt, moving = false) {
      tickStatus(player, dt)
      player.buffTime = Math.max(0, player.buffTime - dt)
      player.medkitCooldown = Math.max(0, player.medkitCooldown - dt)
      if (moving || !player.hp) player.healing = 0
      if (!player.healing) return 0
      player.healing = Math.max(0, player.healing - dt)
      if (player.healing > 1e-8) return 0
      player.healing = 0
      const restored = heal(player, student.heal)
      if (restored) player.medkitCooldown = student.healCooldown
      return restored
    },
  })
}

// GLB clip lengths at 30 fps, so the editor doesn't need to load the models.
const reloadFrames = {
  Saori: 54,
  Azusa: 56,
  Mika: 66,
  'Hoshino (Battle)': 55,
  'Neru (School Uniform)': 60,
  Miyako: 58,
  Hina: 80,
  Aru: 70,
  'Rio (Battle)': 80,
  'Arisu (Battle)': 66,
}
export const pistolFrames = [23, 29, 34, 38, 42, 47, 51, 56]

// Public01 raises the main weapon almost entirely in frames 90–96. Start the
// recovery slightly earlier and spread that lift without moving the shot keys.
function smoothPistolReturn(T, clip) {
  const copy = clip.clone()
  for (const track of copy.tracks) {
    const times = track.times
    for (let i = 0; i < times.length; i++) {
      const frame = times[i] * 30
      if (frame <= 64 || frame >= 100) continue
      const lead =
        T.MathUtils.smoothstep(frame, 64, 89) * (1 - T.MathUtils.smoothstep(frame, 89, 100))
      times[i] -= (3.5 * lead) / 30
    }
  }
  return copy
}

export function pistolAim(T, scene, muzzle) {
  const hand = scene.getObjectByName('Bip001_R_Hand')
  const gun = muzzle.parent
  const handRotation = new T.Quaternion(),
    gunRotation = new T.Quaternion()
  const gunPosition = new T.Vector3()
  const pivot = new T.Vector3(),
    barrel = new T.Vector3(),
    offset = new T.Vector3()
  const correction = new T.Quaternion(),
    identity = new T.Quaternion(),
    parent = new T.Quaternion()
  let applied = false
  function rotate(bone) {
    bone.parent.getWorldQuaternion(parent)
    bone.quaternion.premultiply(parent).premultiply(correction).premultiply(parent.invert())
  }
  return {
    // Restore the unmodified pose before Three samples the next frame, including
    // constant tracks which the animation mixer may skip writing.
    restore() {
      if (!applied) return
      hand.quaternion.copy(handRotation)
      gun.quaternion.copy(gunRotation)
      gun.position.copy(gunPosition)
      applied = false
    },
    apply(target, weight) {
      applied = true
      handRotation.copy(hand.quaternion)
      gunRotation.copy(gun.quaternion)
      gunPosition.copy(gun.position)
      hand.getWorldPosition(pivot)
      muzzle.getWorldDirection(barrel)
      muzzle.getWorldPosition(offset).sub(pivot)
      target.sub(pivot)
      // Rotate a point on the barrel ray at the same wrist radius as the
      // crosshair hit. This accounts for both the grip and the shoulder camera.
      offset.addScaledVector(barrel, -offset.dot(barrel))
      offset.addScaledVector(barrel, Math.sqrt(Math.max(0, target.lengthSq() - offset.lengthSq())))
      correction.setFromUnitVectors(offset.normalize(), target.normalize())
      correction.slerp(identity, 1 - weight)
      // The pistol is parented to AccRoot, not the hand. Move both as one.
      gun.getWorldPosition(offset).sub(pivot).applyQuaternion(correction).add(pivot)
      gun.position.copy(gun.parent.worldToLocal(offset))
      rotate(gun)
      rotate(hand)
    },
  }
}
export function estimateDps(model, student, rules) {
  const { targetDef, armor, animationSpeed, raise } = rules
  const { rpm, capacity, power, reload, bonus } = student
  const burstSize = student.burstSize ?? 0
  const burstPause = student.burstPause ?? 0
  const interval = 60 / rpm
  const pauses =
    burstSize > 0 && burstPause > interval ? Math.max(0, Math.ceil(capacity / burstSize) - 1) : 0
  const fireTime = capacity * interval + pauses * (burstPause - interval)
  const battle = model === 'Hoshino (Battle)'
  function row(label, modifier = 0, pistol = false) {
    const hit = hitPower(power, modifier, targetDef, armor, student.pellets)
    const extra = pistol ? pistolFrames.length * hitPower(student.pistol, 0, targetDef, armor) : 0
    const frames = pistol ? 100 : reloadFrames[model]
    // The final round also incurs a full fire interval before automatic reload.
    const cycle = fireTime + (raise + frames / 30 / reload) / animationSpeed
    return {
      label,
      hit,
      burst: (hit * rpm) / 60,
      sustained: (hit * capacity + extra) / cycle,
      cycle,
    }
  }
  return battle
    ? [row('01 进攻', 0, true), row('02 持盾'), row('02 瞄准', bonus / 100)]
    : [row('站姿'), row(student.laserRadius ? '架枪' : '蹲姿', bonus / 100)]
}

export function skillConfig(model, config) {
  const student = { ...config, model, ex: [] }
  if (student.model === 'Saori')
    student.ex = Array.from({ length: 7 }, (_, i) => [
      student['time' + (i + 1)],
      i < 3 ? 'fire_01' : 'fire_02',
    ])
  if (student.model === 'Azusa') {
    student.ex = [[student.time1, 'fire_01']]
    student.piercing = { until: student.until, minDot: Math.cos((student.angle * Math.PI) / 180) }
  }
  const dual = student.model === 'Neru (School Uniform)'
  const battle = student.model === 'Hoshino (Battle)'
  const barrage = model === 'Hina'
  // 30 fps. Use the first frame of each recoil, before the barrel kicks up.
  const events = (frames, start, gun) =>
    frames.map((frame) => [start + (frame - frames[0]) / 30, gun])
  if (model === 'Aru') student.ex = [[student.time1, 'fire_01']]
  const summon = model === 'Rio (Battle)'
  if (model === 'Mika')
    student.ex = events([31, 35, 39, 43, 54, 58, 63, 67, 72, 76], student.time1, 'fire_01')
  if (battle)
    student.ex = [
      ...events([26, 32, 38], student.time1, 'fire_01'),
      ...events([65, 69, 73, 78, 82], student.pistolStart, 'pistol'),
    ]
  if (dual) {
    // Exs02 points Weapon_L forward first. Mirror only this clip to lead with the right hand.
    const right = 'second_fire_01',
      left = 'fire_01'
    for (const [start, count, guns] of [
      [student.time1, 12, [right]],
      [student.leftStart, 12, [left]],
      [student.pairStart, 20, [right, left]],
    ])
      for (let i = 0; i < count; i++)
        for (const gun of guns) student.ex.push([start + i * student.exInterval, gun])
  }
  if (summon) student.exInterval = student.sweepDuration / (student.exCount - 1)
  if (barrage || summon)
    student.ex = Array.from({ length: student.exCount }, (_, i) => [
      student.time1 + i * student.exInterval,
      summon ? 'SM033201' : 'fire_01',
    ])
  const canKneel = !battle && model !== 'Arisu (Battle)'
  return Object.assign(student, { dual, battle, barrage, summon, canKneel })
}
export function gunMap(scene, ch) {
  const guns = new Map()
  for (const name of new Set([
    'fire_01',
    ...(ch.dual ? ['second_fire_01'] : []),
    ...(ch.summon ? [] : ch.ex.map(([, n]) => n)),
  ])) {
    const gun =
      name === 'pistol'
        ? scene
            .getObjectByName('bone_Pistol_00')
            ?.getObjectsByProperty('isObject3D', true)
            .find((o) => o.name.startsWith('fire_02'))
        : scene.getObjectByName(name)
    if (!gun) throw Error('Missing muzzle: ' + name)
    guns.set(name, gun)
  }
  return guns
}
export function applyPartVisibility(root, clip) {
  // Alternate bodies and hands can be multi-material groups; hide each tagged root with its outlines.
  const hidden = clip?.userData?.hide ?? []
  for (const part of root.children) {
    const key = Object.keys(part.userData).find((k) => /^switch\d+$/.test(k) && part.userData[k])
    if (key) part.visible = !hidden.includes(key)
  }
}

export function motionVariants(T, student, gltf, name, mode) {
  const { dual, battle } = student
  let source = student.model === 'Hina' ? name.replace('Kneel', 'Stand') : name
  if (dual && name === 'Exs') source = 'Exs02'
  if (student.summon && name === 'Exs') source = 'Public01'
  if (student.model === 'Arisu (Battle)') {
    if (name === 'Exs') source = 'Exs02_01'
    if (name === 'Move_End_Normal') source = 'Move_end_Normal'
  }
  if (battle) {
    // The formation clip starts in the numbered form and ends in the opposite pose.
    if (name === 'Switch')
      source = mode === '01' ? 'Formation_FormChange_Attacker' : 'Formation_FormChange_Tanker'
    if (mode === '01' && name === 'Normal_Reload') source = 'Public01'
    source = mode + '_' + source
  }
  const clip = T.AnimationClip.findByName(gltf.animations, source)
  if (!clip) throw Error('Missing animation: ' + source)
  const alternate = T.AnimationClip.findByName(gltf.animations, source + '_Random')
  const variants = alternate ? [clip, alternate] : [clip]
  // The standalone r152 loader keeps animation extras only in the source glTF.
  for (const motion of variants) {
    if (motion.userData) continue
    const index = gltf.animations.indexOf(motion)
    motion.userData = gltf.parser?.json.animations[index].extras ?? {}
  }
  return variants
}

// Aru's two 30 fps clips have 25 frames of aim before a single kick.
// Sample the kick from the weapon clock, never free-run it between shots.
export const aruRecovery = 0.18
export function poseAruShot(action, age) {
  action.paused = true
  action.time = (26 + 16 * Math.min(1, age / aruRecovery)) / 30
}

// Keep the logical action name stable for gameplay timing, including during crossfades.
export function combatActions(T, mixer, gltf, student, rules, mode, names) {
  const actions = {}
  const all = []
  const variants = new Map()
  const raiseDuration = student.battle ? Math.min(rules.raise, 0.05) : rules.raise
  for (const name of names) {
    const choices = motionVariants(T, student, gltf, name, mode).map((clip) => {
      if (clip.name === '01_Public01') clip = smoothPistolReturn(T, clip)
      // 01 contains a whole volley. The barrel settles after the first kick on frame 8.
      if (clip.name === '01_Normal_Attack_Ing') {
        clip = clip.clone()
        clip.duration = 8 / 30
      }
      const action = mixer.clipAction(clip)
      // The rest of this clip lowers and raises the weapon between volleys.
      if (clip.name === '01_Normal_Attack_Delay') action.timeScale = 0
      if (name.endsWith('_Attack_Start')) action.setDuration(raiseDuration)
      if (name.endsWith('_Attack_End'))
        action.setDuration(student.model === 'Aru' ? Math.min(rules.lower, 0.16) : rules.lower)
      if (name.startsWith('Move_End')) action.setDuration(rules.stop)
      if (name === 'Switch') action.timeScale = student.switchSpeed
      if (name.endsWith('_Reload')) action.timeScale = student.reload
      if (
        name === 'Switch' ||
        name === 'Exs' ||
        name.startsWith('Move_End') ||
        name.endsWith('_Reload') ||
        (student.battle && name === 'Normal_Attack_Ing') ||
        name.endsWith('_Attack_Start') ||
        name.endsWith('_Attack_End')
      ) {
        action.setLoop(T.LoopOnce, 1)
        action.clampWhenFinished = true
      }
      return action
    })
    all.push(...choices)
    actions[name] = choices[0]
    if (choices.length > 1) variants.set(name, choices)
  }
  const hasReloadVariant = [...variants.keys()].some((name) => name.endsWith('_Reload'))
  let alternateReload = false
  function select(name, previous) {
    // Switching between standing and kneeling continues the same reload.
    const reload = name.endsWith('_Reload')
    if (reload && hasReloadVariant && !previous?.endsWith('_Reload'))
      alternateReload = Math.random() < 0.5
    const choices = variants.get(name)
    if (choices) {
      const alternate = reload ? alternateReload : Math.random() < 0.5
      actions[name] = choices[alternate ? 1 : 0]
    }
    return actions[name]
  }
  function recoiling(active) {
    return (
      active === 'Normal_Attack_Ing' && actions[active].time < actions[active].getClip().duration
    )
  }
  function aimShotgun(active, delay, change) {
    if (active === 'Normal_Attack_Start') {
      if (actions[active].time < actions[active].getClip().duration) return
    } else if (active === 'Normal_Attack_Ing') {
      if (delay && recoiling(active)) return
    } else if (active !== 'Normal_Attack_Delay') {
      change('Normal_Attack_Start', Math.min(0.05, raiseDuration / 2))
      return
    }
    change('Normal_Attack_Delay', 0.05)
  }
  function kickShotgun(change) {
    // Skip the lead-in so the kick follows the actual shot, even with aim assist.
    change('Normal_Attack_Ing', 0.05)
    actions.Normal_Attack_Ing.time = (mode === '01' ? 3 : 5) / 30
  }
  return { actions, all, select, recoiling, aimShotgun, kickShotgun }
}

// Shot deadlines use elapsed time scaled only by the global animation setting.
// Keep Azusa's barrel check on the actual clip, including at low frame rates.
export function advanceEx(action, config, dash, elapsed, dt) {
  const next = elapsed + dt * (dash ? config.dashAnimSpeed : 1)
  const rate = dash ? config.dashAnimSpeed : config.exAnimSpeed
  action.timeScale = rate
  if (config.piercing && action.time < config.until && dt > 0) {
    const sample = action.time + dt * config.exFireRate
    const middle = (config.time1 + config.until) / 2
    action.timeScale =
      action.time < config.time1 && sample > config.until
        ? (middle - action.time) / dt
        : config.exFireRate
  }
  return next
}
// First recovery frame in the native 30 fps clips. Shot timing is independent
// of the pose, so reaching the frame alone is never enough to cancel a volley.
const recoveryFrames = {
  Saori: 86, // pistol leaves the aim line
  Azusa: 43, // rifle swings aside after recoil
  Mika: 88, // starts pulling the weapon back
  'Hoshino (Battle)': 83, // 01 retracts the pistol
  'Neru (School Uniform)': 186, // Exs02 lifts both barrels
  Miyako: 23, // lowers her hands after the command
  Aru: 40, // rifle swings away after the shot
  'Arisu (Battle)': 105, // lands after hovering
  Hina: 158, // starts lowering the machine gun
}
export function exFinished(action, config, dash, step, interrupt = false) {
  if (config.summon) return step > 0
  if (config.laserRadius)
    return (
      interrupt || step > 0 || action.time >= action.getClip().duration - (config.exEndMargin ?? 0.08)
    )
  if (dash) {
    if (action.time < config.dashDuration) return false
  } else if (step < config.ex.length && !(config.piercing && action.time > config.until)) {
    return false
  }
  const end = action.getClip().duration - (config.exEndMargin ?? 0.08)
  // 02 finishes its roll and braces behind the shield on frame 27.
  const recovery = (dash ? 27 : recoveryFrames[config.model]) / 30
  return action.time >= end || (interrupt && action.time >= recovery)
}
export function shotDue(action, config, elapsed, step) {
  if (step >= config.ex.length) return false
  const clock = config.piercing ? action.time : elapsed * config.exFireRate
  return clock >= config.ex[step][0] && (!config.piercing || clock <= config.until)
}

export function scatter(ch) {
  const tangent = (angle) => Math.tan(((Math.random() - 0.5) * angle * Math.PI) / 180)
  return [tangent(ch.sweepAngle), tangent(ch.verticalAngle)]
}
