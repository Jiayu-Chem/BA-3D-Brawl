import { applySpread } from './shots.js'
import { createNavigation } from './navigation.js'
import { createShieldBubble } from './shield.js'
import * as T from 'three'
import { playDeath, victoryActor } from './victory.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  protect,
  createPlayer,
  gunMap,
  skillConfig,
  advanceEx,
  exFinished,
  shotDue,
  combatActions,
  applyPartVisibility,
  poseAruShot,
  scatter,
  EX_TRACK_MAX_ANGLE_DEG,
  EX_TRACK_SPEED,
} from './combat.js'
import { models, settings as defaultSettings } from './settings.mjs'

import { modelLabel } from './labels.js'
export const AI_OPPONENTS = models
export const AI_NAMES = Object.fromEntries(
  models.map((model) => [model, modelLabel(model).split(' / ').at(-1).split('（')[0] + ' (AI)']),
)

// Default v1 AI tuning comes straight from settings.mjs so the console stays the single source of truth.
export const AI_TUNING = defaultSettings().ai

const MAP_SPAWNS = {
  factory: [
    [0, 0, 0],
    [-6, 0, -2],
    [7, 0, -5],
  ],
  ice: [
    [0, 0, -1],
    [-7, 0, 0],
    [6, 0, -4],
  ],
  tunnel: [
    [0, 0, 0],
    [-4, 0, -3],
    [4, 0, -6],
  ],
  roof: [
    [0, 0, -5.5],
    [-1.5, 0, -5],
    [1.5, 0, -5],
  ],
  coast: [
    [4.0, 0, -3.5],
    [2.5, 0, -3.5],
    [5.0, 0, -2.5],
  ],
  school: [
    [0, 0, 1.5],
    [-2, 0, 1.5],
    [2, 0, 1.5],
  ],
  market: [
    [0, 0, 1.5],
    [-2, 0, 0],
    [2, 0, 0],
  ],
  desert: [
    [0, 0, 1.5],
    [-2, 0, 1.5],
    [2, 0, 1.5],
  ],
}

const CLIP_NAMES = [
  'Exs',
  'Normal_Reload',
  'Kneel_Reload',
  'Normal_Attack_Start',
  'Kneel_Attack_Start',
  'Normal_Attack_Ing',
  'Kneel_Attack_Ing',
  'Normal_Attack_Delay',
  'Kneel_Attack_Delay',
  'Normal_Attack_End',
  'Kneel_Attack_End',
  'Normal_Idle',
  'Kneel_Idle',
  'Move_Ing',
  'Move_End_Normal',
  'Move_End_Kneel',
]

function randRange(min, max) {
  return min + Math.random() * (max - min)
}

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1))
}

function canStandAt(x, z, arena, obstacles) {
  if (arena) return arena.walkable(x, z)
  if (Math.abs(x) > 9.55 || Math.abs(z) > 9.55) return false
  return !obstacles.some(
    ([ox, oz, w, d]) => Math.abs(x - ox) < w / 2 + 0.24 && Math.abs(z - oz) < d / 2 + 0.24,
  )
}

export function pickSpawn(mapId, arena, obstacles, occupied, spacing, anchor, preferred) {
  const available = (x, z) =>
    canStandAt(x, z, arena, obstacles) &&
    occupied.every((p) => Math.hypot(x - p.x, z - p.z) >= spacing)
  const defaults = MAP_SPAWNS[mapId] ?? MAP_SPAWNS.roof
  const candidates = preferred ? [...preferred, ...defaults] : defaults
  const candidatesLocal = anchor ? [] : [...candidates]
  const [cx, , cz] = anchor?.toArray() ?? candidates[0]
  if (anchor) {
    spacing = Math.min(2, spacing)
    candidatesLocal.push([cx + 2, 0, cz], [cx - 2, 0, cz])
  }
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8
    for (const r of anchor ? [2, 3, 4, 6] : [6, 4, 8, 2, 10])
      candidatesLocal.push([cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r])
  }
  if (anchor) candidatesLocal.push(...candidates)
  if (preferred) {
    // Invalid or overlapping custom points must not strand a later spawn.
    const extent = arena ? 26 : 9
    for (let x = -extent; x <= extent; x += 2)
      for (let z = -extent; z <= extent; z += 2) candidatesLocal.push([x, 0, z])
  }
  for (; spacing >= 0.5; spacing *= 0.7) {
    for (const [x, , z] of candidatesLocal)
      if (available(x, z)) return [x, arena ? arena.groundHeight(x, z) : 0, z]
  }
  throw Error('无可用出生点')
}

function createNameplate(friendly) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 72
  const ctx = canvas.getContext('2d')
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  const material = new T.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
  })
  const sprite = new T.Sprite(material)
  sprite.scale.set(1.48, 0.42, 1)
  sprite.position.y = 1.52
  sprite.renderOrder = 10

  let lastKey = ''
  function draw(name, hp, maxHp, statusText, warning, armorPoints = 0, armorMax = 0) {
    const shieldValue = Math.ceil(armorPoints)
    const shieldCap = Math.max(armorMax, shieldValue)
    const key =
      name +
      '|' +
      Math.ceil(hp) +
      '|' +
      maxHp +
      '|' +
      statusText +
      '|' +
      warning +
      '|' +
      shieldValue +
      '|' +
      shieldCap
    if (key === lastKey) return
    lastKey = key
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = warning ? 'rgba(165, 24, 52, 0.96)' : 'rgba(19, 43, 67, 0.9)'
    ctx.beginPath()
    ctx.roundRect(8, 6, 240, 60, 10)
    ctx.fill()
    ctx.strokeStyle = warning ? '#ff5470' : friendly ? '#75f6ca' : '#ff8c75'
    ctx.lineWidth = 4
    ctx.stroke()

    const hasShield = shieldValue > 0
    ctx.font = 'bold 24px "Microsoft YaHei", sans-serif'
    ctx.fillStyle = warning ? '#ffe2e6' : '#ffffff'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(name, 22, hasShield ? 30 : 33)

    if (statusText) {
      ctx.font = 'bold 20px "Microsoft YaHei", sans-serif'
      ctx.fillStyle = warning ? '#ff8b9c' : '#ffe196'
      ctx.textAlign = 'right'
      ctx.fillText(statusText, 234, hasShield ? 29 : 32)
    }

    const barX = 22
    const barY = hasShield ? 45 : 42
    const barW = 212
    const barH = hasShield ? 13 : 14
    if (hasShield) {
      const shieldY = 36
      const shieldH = 6
      ctx.fillStyle = 'rgba(14, 34, 54, 0.75)'
      ctx.fillRect(barX, shieldY, barW, shieldH)
      const shieldRatio = shieldCap > 0 ? Math.max(0, Math.min(1, armorPoints / shieldCap)) : 0
      ctx.fillStyle = '#56cfff'
      ctx.fillRect(barX, shieldY, barW * shieldRatio, shieldH)
    }
    ctx.fillStyle = 'rgba(255,255,255,0.2)'
    ctx.fillRect(barX, barY, barW, barH)
    const ratio = maxHp > 0 ? Math.max(0, Math.min(1, hp / maxHp)) : 0
    ctx.fillStyle = friendly ? '#75f6ca' : warning ? '#ff3860' : '#ff6a55'
    ctx.fillRect(barX, barY, barW * ratio, barH)
    texture.needsUpdate = true
  }

  return { sprite, draw }
}

const grids = new WeakMap()
export async function createOpponent({
  model,
  config,
  aiSettings = AI_TUNING,
  rules,
  scene,
  shade,
  outline,
  obstacles,
  arena,
  mapId,
  occupied = [],
  initialPosition = null,
  anchor = null,
  friendly = false,
  side = '',
  seat = '',
}) {
  const tuning = { ...AI_TUNING, ...aiSettings }
  const map = arena ?? obstacles
  if (!grids.has(map))
    grids.set(
      map,
      createNavigation(
        (x, z) => canStandAt(x, z, arena, obstacles),
        (x, z) => arena?.groundHeight(x, z) ?? 0,
        arena ? 27 : 10,
      ),
    )
  const nav = grids.get(map)
  const aiConfig = skillConfig(model, config)
  const { dual, battle, barrage, mob } = aiConfig
  let form = '02',
    switching = false,
    formTimer = 0,
    buffTime = 0,
    guard = false,
    exElapsed = 0,
    dashLength = 0,
    leftGun = false
  const shield = () => battle && form === '02'

  const names = await (await fetch('/list')).json()
  const modelIndex = names.indexOf(model)
  if (modelIndex < 0) throw Error('缺少 AI 模型 ' + model + '.glb')
  const gltf = await new GLTFLoader().loadAsync('/models/' + modelIndex)
  const edges = []
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return
    o.frustumCulled = false
    if (!o.material.alphaTest && !/eye|mouth|halo/i.test(o.material.name)) edges.push(o)
    o.material = shade(o.material)
  })
  edges.forEach(outline)

  const group = new T.Group()
  group.name = 'Opponent_' + model
  group.add(gltf.scene)

  // Distinct coral ground marker so mirror matches remain immediately readable.
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.35, 40),
    new T.MeshBasicMaterial({
      color: 0x3b1720,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.scale.y = 0.65
  shadow.position.y = 0.008
  group.add(shadow)

  const ringColor = friendly ? 0x75f6ca : 0xff6a55
  const ring = new T.Mesh(
    new T.RingGeometry(0.36, 0.43, 40),
    new T.MeshBasicMaterial({
      color: ringColor,
      transparent: true,
      opacity: 0.85,
      side: T.DoubleSide,
      depthWrite: false,
    }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.012
  group.add(ring)

  const nameplate = createNameplate(friendly)
  group.add(nameplate.sprite)
  const shieldBubble = createShieldBubble()
  group.add(shieldBubble.mesh)

  scene.add(group)

  const guns = gunMap(gltf.scene, aiConfig)
  const mixer = new T.AnimationMixer(gltf.scene)
  mixer.timeScale = rules.animationSpeed
  const sets = {}
  if (mob) {
    const clips = new Set(gltf.animations.map((clip) => clip.name))
    aiConfig.canKneel = CLIP_NAMES.filter((n) => n.includes('Kneel')).every((n) => clips.has(n))
  }
  const { canKneel } = aiConfig
  const namesForForm = CLIP_NAMES.filter(
    (n) => (canKneel || !n.includes('Kneel')) && (!mob || n !== 'Exs'),
  )
  if (battle) namesForForm.push('Switch')
  for (const mode of battle ? ['01', '02'] : ['02']) {
    sets[mode] = combatActions(T, mixer, gltf, aiConfig, rules, mode, namesForForm)
  }
  let actions = sets[form].actions
  const maxHp = seat ? aiConfig.hp : Math.max(1, Math.round(aiConfig.hp * tuning.hpScale))
  const fighter = createPlayer({ ...aiConfig, hp: maxHp }, rules)
  const spawn =
    initialPosition?.toArray() ??
    pickSpawn(mapId, arena, obstacles, occupied, tuning.spawnSpacing, anchor)
  const displayName = aiConfig.label ?? AI_NAMES[model] ?? model
  const hitbox = new T.Box3()
  const bounds = new T.Sphere(new T.Vector3(), 2.5)
  const weights = new Map()
  const aimPoint = new T.Vector3()
  const exTargetPoint = new T.Vector3()
  let exStartYaw = 0
  const losFrom = new T.Vector3()
  const losTo = new T.Vector3()
  const moveVec = new T.Vector3()
  const up = new T.Vector3(0, 1, 0)

  let active = null
  let blendDuration = 0
  let blendElapsed = 0
  let ammo = aiConfig.capacity
  let reloading = false
  let skill = false
  let step = 0
  let delay = 0
  let exCooldown = tuning.exInitialCooldown
  let kneel = false
  let burstLeft = 0
  let burstRest = 0.5
  let reactionTimer = tuning.reactionMin
  let canSee = false
  let losTimer = 0
  let strafeDir = 1
  let strafeTimer = 1.8
  let hitFlash = 0
  let state = '待机'
  let aimInitialized = false
  let plan = null
  let route = [],
    routeTimer = 0,
    stalled = 0,
    safetyTimer = 0
  let protectedAction = false,
    relocated = false,
    blocked = false
  const routeTarget = new T.Vector3(),
    desired = new T.Vector3(),
    right = new T.Vector3()
  let holdTime = 0
  let healFlash = 0
  let sprinting = false
  const laserDecisions = new Map()
  const escapeAngles = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180].map(
    (d) => (d * Math.PI) / 180,
  )

  function change(name, fade = rules.blendFade ?? 0.13) {
    if (active === name) return
    weights.clear()
    for (const set of Object.values(sets))
      for (const a of set.all) if (a.isScheduled()) weights.set(a, a.weight)
    const next = sets[form].select(name, active)
    applyPartVisibility(gltf.scene, next.getClip())
    blendDuration = fade
    blendElapsed = 0
    next
      .reset()
      .setEffectiveWeight(fade ? weights.get(next) || 0 : 1)
      .play()
    if (!weights.has(next)) weights.set(next, 0)
    if (dual) gltf.scene.scale.x = name === 'Exs' ? -1 : 1
    active = name
  }

  function stepPosition(dx, dz) {
    const pos = group.position
    let moved = false
    for (const [axis, delta] of [
      ['x', dx],
      ['z', dz],
    ]) {
      const old = pos[axis]
      pos[axis] += delta
      if (!canStandAt(pos.x, pos.z, arena, obstacles)) pos[axis] = old
      else if (Math.abs(pos[axis] - old) > 1e-5) moved = true
    }
    if (arena) pos.y = arena.groundHeight(pos.x, pos.z)
    return moved
  }

  function turnToward(targetX, targetZ, dt, maxRate = rules.turn * 0.78) {
    const dx = targetX - group.position.x
    const dz = targetZ - group.position.z
    if (dx * dx + dz * dz < 1e-5) return
    const wanted = Math.atan2(dx, dz)
    const diff = wanted - group.rotation.y
    group.rotation.y += T.MathUtils.clamp(
      Math.atan2(Math.sin(diff), Math.cos(diff)),
      -dt * maxRate,
      dt * maxRate,
    )
  }

  function refreshNameplate() {
    const warning = skill
    const badge =
      fighter.hp <= 0
        ? '已击败'
        : fighter.weakenTime
          ? '减防'
          : fighter.armorPoints
            ? '盾' + fighter.armorPoints
            : skill
              ? 'EX!'
              : reloading
                ? '换弹'
                : battle
                  ? form
                  : ''
    nameplate.draw(
      seat ? seat + ' · ' + displayName.split(' ')[0] : side ? side + ' · ' + displayName.split(' ')[0] : displayName,
      fighter.hp,
      fighter.maxHp,
      (fighter.healing || healFlash) && fighter.hp && !skill ? '治疗' : badge,
      warning,
      fighter.armorPoints,
      fighter.armorMax,
    )
  }

  function reset() {
    form = '02'
    actions = sets[form].actions
    switching = guard = leftGun = false
    formTimer = buffTime = exElapsed = 0
    fighter.reset()
    plan = null
    route = []
    routeTimer = stalled = safetyTimer = 0
    blocked = protectedAction = relocated = false
    holdTime = healFlash = 0
    sprinting = false
    laserDecisions.clear()
    group.position.set(spawn[0], spawn[1], spawn[2])
    group.rotation.y = 0
    group.visible = true
    gltf.scene.visible = true
    ring.material.color.setHex(ringColor)
    ring.material.opacity = 0.85
    ammo = aiConfig.capacity
    reloading = false
    skill = false
    step = 0
    delay = 0
    exCooldown = tuning.exInitialCooldown
    kneel = false
    burstLeft = randInt(tuning.burstMin, tuning.burstMax)
    burstRest = randRange(0.45, 0.8)
    reactionTimer = randRange(tuning.reactionMin, tuning.reactionMax)
    canSee = false
    losTimer = 0
    strafeDir = Math.random() < 0.5 ? -1 : 1
    strafeTimer = randRange(tuning.strafeSwitchMin, tuning.strafeSwitchMax)
    hitFlash = 0
    state = '待机'
    aimInitialized = false
    mixer.stopAllAction()
    active = null
    change('Normal_Idle', 0)
    mixer.update(0)
    refreshNameplate()
    shieldBubble.update(fighter, 0, kneel)
  }

  function getHitbox() {
    const p = group.position
    const r = seat ? rules.playerHitboxRadius ?? 0.3 : rules.opponentHitboxRadius ?? 0.34
    const h = seat ? (kneel ? rules.playerHeightKneel ?? 1 : rules.playerHeightStand ?? 1.4)
      : kneel ? (rules.opponentHeightKneel ?? 1.05) : (rules.opponentHeightStand ?? 1.45)
    hitbox.min.set(p.x - r, p.y, p.z - r)
    hitbox.max.set(p.x + r, p.y + h, p.z + r)
    return hitbox
  }

  const enemyEye = new T.Vector3()
  const sample = new T.Vector3()
  function covered(p, low, bullets) {
    sample.copy(p).y += low ? 0.56 : 1.05
    return bullets.hasCover
      ? bullets.hasCover(enemyEye, sample)
      : !bullets.hasLineOfSight(enemyEye, sample)
  }

  function clearShot(p, bullets) {
    sample.copy(p).y += 1.05
    const distance = Math.hypot(p.x - losTo.x, p.z - losTo.z)
    return (
      distance >= tuning.exRangeMin &&
      distance <= tuning.exRangeMax &&
      bullets.hasLineOfSight(sample, losTo)
    )
  }

  const sideEye = new T.Vector3()
  function findCover(kind, bullets, budget, targetUnit) {
    if (budget && !budget.cover) return { kind, pending: true, path: [] }
    if (budget) budget.cover--
    const origin = group.position
    const casting = kind === 'ex'
    const healing = kind === 'heal'
    let side = null,
      nearest = Infinity
    for (const f of budget?.alive ?? []) {
      if (
        f.unit === fighter ||
        f.unit === targetUnit ||
        (fighter.team && f.unit.team === fighter.team)
      )
        continue
      const distance = origin.distanceToSquared(f.group.position)
      if (distance < nearest) {
        nearest = distance
        side = f
      }
    }
    if (side) sideEye.copy(side.group.position).y += side.kneel ? 0.72 : 1.05
    const dx = enemyEye.x - origin.x,
      dz = enemyEye.z - origin.z
    const distance = Math.hypot(dx, dz) || 1
    const radius = (rules.opponentHitboxRadius ?? 0.34) * 0.85
    const ox = (dz / distance) * radius,
      oz = (-dx / distance) * radius
    let best = -Infinity,
      low = false,
      precise = 0
    function rank(p, cost, parent) {
      const standing = covered(p, false, bullets)
      if (!standing && (!canKneel || !covered(p, true, bullets))) return -Infinity
      let stepBack = false
      let value = 100 - cost * (healing ? 4 : 7)
      if (casting) {
        if (cost > 3 || !parent) return -Infinity
        stepBack = standing
        if (!clearShot(standing ? parent : p, bullets)) return -Infinity
      } else {
        if (precise++ >= 6) return -Infinity
        const y = p.y + (standing ? 1.05 : 0.56)
        const hidden = (eye, x, h, z) => bullets.hasCover(eye, sample.set(x, h, z))
        if (bullets.hasCover) {
          if (!hidden(enemyEye, p.x, p.y + (standing ? 1.38 : 0.98), p.z)) value -= healing ? 16 : 8
          if (!hidden(enemyEye, p.x + ox, y, p.z + oz)) value -= 10
          if (!hidden(enemyEye, p.x - ox, y, p.z - oz)) value -= 10
          if (side && !hidden(sideEye, p.x, y, p.z)) value -= healing ? 32 : 20
          if (cost > 1 && !hidden(enemyEye, parent.x, parent.y + 1.05, parent.z)) value -= 5
        }
        value -= Math.max(0, distance - Math.hypot(enemyEye.x - p.x, enemyEye.z - p.z)) * 3
      }
      if (value > best) {
        best = value
        low = !standing
        rank.peek = stepBack
      }
      return value
    }
    const here = casting ? -Infinity : rank(origin, 0, null)
    const path = here >= 95 ? [] : nav.cover(origin, rank)
    if (here === best) path.length = 0
    return { kind, path, low, exposed: best === -Infinity }
  }

  function pickLaserEscapeDir(pos, targetLaser, lasers, enemyPos) {
    let bx = pos.x - targetLaser.center.x
    let bz = pos.z - targetLaser.center.z
    const dist = Math.hypot(bx, bz)
    if (dist > 0.05) {
      bx /= dist
      bz /= dist
    } else {
      const ex = enemyPos.x - pos.x
      const ez = enemyPos.z - pos.z
      const ed = Math.hypot(ex, ez)
      if (ed > 0.05) {
        bx = -ez / ed
        bz = ex / ed
      } else {
        bx = 1
        bz = 0
      }
    }
    const safeRadius = targetLaser.radius + 0.3
    const maxMarch = targetLaser.radius + 1.4
    let bestScore = -Infinity
    let bestX = bx
    let bestZ = bz
    for (const angle of escapeAngles) {
      const c = Math.cos(angle)
      const s = Math.sin(angle)
      const ux = bx * c - bz * s
      const uz = bx * s + bz * c
      let reach = 0
      let clearedTarget = false
      let clearedAll = false
      let lastDist = dist
      for (let stepDist = 0.25; stepDist <= maxMarch; stepDist += 0.25) {
        const tx = pos.x + ux * stepDist
        const tz = pos.z + uz * stepDist
        if (!canStandAt(tx, tz, arena, obstacles)) break
        reach = stepDist
        lastDist = Math.hypot(tx - targetLaser.center.x, tz - targetLaser.center.z)
        if (lastDist >= safeRadius) {
          clearedTarget = true
          const hitOther = lasers.some(
            (other) =>
              other !== targetLaser &&
              Math.hypot(tx - other.center.x, tz - other.center.z) < other.radius + 0.25,
          )
          if (!hitOther) {
            clearedAll = true
            break
          }
        }
      }
      const score =
        (clearedAll
          ? 1000 - reach * 10
          : clearedTarget
            ? 500 - reach * 10
            : lastDist * 10) -
        Math.abs(angle) * 0.25
      if (score > bestScore) {
        bestScore = score
        bestX = ux
        bestZ = uz
      }
    }
    return { x: bestX, z: bestZ }
  }

  function ensureLaserDecision(laser) {
    let decision = laserDecisions.get(laser)
    if (!decision || decision.castId !== laser.castId) {
      const baseChance = Math.max(0, Math.min(100, tuning.laserDodgeChance ?? 65)) / 100
      // Hoshino (shield form) stands her ground and presses forward rather than dodging.
      const chance = shield() ? baseChance * 0.25 : baseChance
      decision = {
        castId: laser.castId,
        willDodge: Math.random() < chance,
        reactTimer: randRange(tuning.reactionMin * 0.4, tuning.reactionMax * 0.8),
      }
      laserDecisions.set(laser, decision)
    }
    return decision
  }

  function updateLaserDodge(dt, bullets, enemyPos) {
    const lasers = bullets.activeLasers?.(fighter)
    if (!lasers?.length) {
      if (laserDecisions.size) laserDecisions.clear()
      return null
    }
    for (const [laser, decision] of laserDecisions) {
      if (!lasers.includes(laser) || decision.castId !== laser.castId) {
        laserDecisions.delete(laser)
      }
    }
    const pos = group.position
    let urgent = null
    let urgentPriority = Infinity
    for (const laser of lasers) {
      const dist = Math.hypot(pos.x - laser.center.x, pos.z - laser.center.z)
      if (dist > laser.radius + 0.35) continue
      const decision = ensureLaserDecision(laser)
      if (!decision.willDodge) continue
      decision.reactTimer = Math.max(0, decision.reactTimer - dt)
      if (decision.reactTimer > 0) continue
      // Prefer lasers closer to impact (or deepest inside if already burning).
      const priority = laser.windup > 0 ? laser.windup : -Math.max(0, laser.radius - dist)
      if (priority < urgentPriority) {
        urgentPriority = priority
        urgent = laser
      }
    }
    return urgent ? pickLaserEscapeDir(pos, urgent, lasers, enemyPos) : null
  }

  function wouldEnterLaser(nx, nz, px, pz, bullets) {
    const lasers = bullets.activeLasers?.(fighter)
    if (!lasers?.length) return false
    for (const laser of lasers) {
      const guardRadius = laser.radius + 0.25
      const prevDist = Math.hypot(px - laser.center.x, pz - laser.center.z)
      const nextDist = Math.hypot(nx - laser.center.x, nz - laser.center.z)
      if (prevDist >= guardRadius && nextDist < guardRadius) {
        const decision = ensureLaserDecision(laser)
        if (decision.willDodge) return true
      }
    }
    return false
  }

  function follow(path, dt) {
    const pos = group.position,
      goal = path[0]
    const remaining = moveVec.subVectors(goal, pos).setY(0).length()
    const travel = Math.min(remaining, rules.sprint * tuning.moveSpeedScale * dt)
    turnToward(goal.x, goal.z, dt)
    moveVec.normalize().multiplyScalar(travel)
    stepPosition(moveVec.x, moveVec.z)
    const after = Math.hypot(goal.x - pos.x, goal.z - pos.z)
    if (after < 0.001) path.shift()
    else if (travel > 0 && after >= remaining - 1e-5) path.length = 0
  }

  function onHit() {
    hitFlash = 0.16
    refreshNameplate()
    shieldBubble.update(fighter, 0, kneel)
  }

  function update(
    dt,
    playerPos,
    playerKneel,
    bullets,
    exDt = dt,
    threat = false,
    targetUnit = null,
    budget = null,
  ) {
    healFlash = Math.max(0, healFlash - dt)
    if (fighter.update(dt)) healFlash = 0.8
    const wantsHeal =
      aiConfig.heal > 0 &&
      !fighter.medkitCooldown &&
      fighter.maxHp - fighter.hp >= Math.min(aiConfig.heal, fighter.maxHp * 0.45)
    let startedEx = false

    if (hitFlash > 0) {
      hitFlash = Math.max(0, hitFlash - dt)
      ring.material.color.setHex(hitFlash > 0 ? 0xffffff : ringColor)
    }

    if (!fighter.hp) return { state, defeated: true, startedEx: false }

    const pos = group.position
    const targetY = playerPos.y + (playerKneel ? 0.56 : 0.85)
    if (!aimInitialized) {
      aimPoint.set(playerPos.x, targetY, playerPos.z)
      aimInitialized = true
    } else {
      const lag = 1 - Math.exp(-tuning.aimLagRate * dt)
      aimPoint.x += (playerPos.x - aimPoint.x) * lag
      aimPoint.y += (targetY - aimPoint.y) * lag
      aimPoint.z += (playerPos.z - aimPoint.z) * lag
    }

    const dx = playerPos.x - pos.x
    const dz = playerPos.z - pos.z
    const dist = Math.hypot(dx, dz)
    const idealMin = shield() ? Math.min(tuning.idealDistMin, 1.8) : tuning.idealDistMin
    const idealMax = shield() ? Math.min(tuning.idealDistMax, 3.8) : tuning.idealDistMax
    const advance = dist > Math.min(idealMax, aiConfig.shotRange * 0.9)
    enemyEye.copy(playerPos).y += playerKneel ? 0.72 : 1.05
    losTo.set(playerPos.x, targetY, playerPos.z)

    losTimer -= dt
    if (losTimer <= 0) {
      losTimer = 0.12
      losFrom.set(pos.x, pos.y + (kneel ? 0.72 : 1.05), pos.z)
      const prevSee = canSee
      const range = Math.max(rules.range, aiConfig.shotRange)
      canSee = bullets.hasLineOfSight(losFrom, losTo, range)
      // A low wall can block the feet without blocking the line of fire.
      blocked =
        (!canSee && losFrom.distanceToSquared(losTo) <= range * range) ||
        ((advance || !canSee) && !nav.clear(pos, playerPos, 2))
      if (canSee && !prevSee && !skill) {
        reactionTimer = randRange(tuning.reactionMin, tuning.reactionMax)
      }
    }

    delay = Math.max(0, delay - dt)
    if (battle && delay < 1e-8) delay = 0
    exCooldown = Math.max(0, exCooldown - dt)
    burstRest = Math.max(0, burstRest - dt)
    reactionTimer = Math.max(0, reactionTimer - dt)
    strafeTimer -= dt
    if (strafeTimer <= 0) {
      strafeDir = -strafeDir
      strafeTimer = randRange(tuning.strafeSwitchMin, tuning.strafeSwitchMax)
    }

    holdTime = Math.max(0, holdTime - dt)
    // The retreat order can interrupt recovery just like player movement.
    if (skill && exFinished(actions.Exs, aiConfig, shield(), step, true)) {
      const wasDash = shield()
      skill = false
      // Hoshino keeps pressuring right in front of the target after a shield dash.
      plan = wasDash ? null : { kind: 'retreat', pending: true, path: [] }
      burstRest = wasDash ? randRange(0.1, 0.25) : randRange(0.9, 1.4)
      burstLeft = randInt(tuning.burstMin, tuning.burstMax)
    }

    if (reloading && actions[active].time >= actions[active].getClip().duration) {
      ammo = aiConfig.capacity
      reloading = false
      burstLeft = randInt(tuning.burstMin, tuning.burstMax)
      burstRest = shield() ? randRange(0.15, 0.35) : randRange(0.35, 0.7)
    }

    buffTime = Math.max(0, buffTime - dt)
    formTimer = Math.max(0, formTimer - dt)
    if (switching && actions.Switch.time >= actions.Switch.getClip().duration) {
      switching = false
      form = form === '02' ? '01' : '02'
      actions = sets[form].actions
      formTimer = tuning.switchInterval
      change('Normal_Idle')
    }

    // Only abandon a protected action once, and never cancel its final moments.
    safetyTimer -= dt
    if (
      (fighter.healing || (reloading && !shield())) &&
      protectedAction &&
      !relocated &&
      safetyTimer <= 0
    ) {
      safetyTimer = 0.25
      const left =
        fighter.healing ||
        (actions[active].getClip().duration - actions[active].time) / aiConfig.reload
      if (left > 0.9 && !covered(pos, kneel, bullets)) {
        plan = { kind: fighter.healing ? 'heal' : 'reload', pending: true, path: [] }
        fighter.healing = 0
        reloading = false
        relocated = true
      }
    }
    const dodge = updateLaserDodge(dt, bullets, playerPos)
    const canDodge = Boolean(dodge && !skill && !switching)
    if (canDodge) {
      fighter.healing = 0
      reloading = false
      plan = null
      protectedAction = false
      holdTime = 0
      kneel = false
      route.length = 0
    }
    const ready = !canDodge && !fighter.healing && !skill && !reloading && !switching && !delay
    if (ready && !plan && !holdTime) {
      relocated = false
      let kind
      if (wantsHeal) kind = 'heal'
      else if (!ammo) kind = 'reload'
      else if (
        !canSee &&
        ammo <= aiConfig.capacity * 0.2 &&
        blocked &&
        covered(pos, kneel, bullets)
      )
        kind = 'reload'
      else if (
        !mob &&
        !exCooldown &&
        canSee &&
        (!burstRest || (shield() && dist > 2.5)) &&
        clearShot(pos, bullets)
      )
        kind = 'ex'
      // Hoshino always stays in shield form (02) and never switches, rushing directly on reload/EX.
      if (kind)
        plan = {
          kind,
          path: [],
          pending: !(shield() && (kind === 'ex' || kind === 'reload')),
          exposed: shield() && kind === 'reload',
        }
    }

    let canCastEx = false
    if (plan) {
      route.length = 0
      routeTimer = 0
      if (plan.pending) {
        const retried = plan.retried
        plan = findCover(plan.kind, bullets, budget, targetUnit)
        plan.retried = retried
      }
      if (!plan.pending && !plan.path.length) {
        if (plan.kind !== 'ex' && !plan.exposed && !covered(pos, plan.low, bullets)) {
          if (!plan.retried) {
            plan.pending = true
            plan.retried = true
          } else plan.exposed = true
        }
        if (!plan.pending) {
          kneel = canKneel && !!plan.low
          protectedAction = !plan.exposed
          safetyTimer = 0.25
          if (plan.kind === 'switch') {
            switching = true
            change('Switch')
          } else if (plan.kind === 'reload') reloading = true
          else if (plan.kind === 'heal') fighter.useMedkit()
          else if (plan.kind === 'ex') canCastEx = clearShot(pos, bullets)
          else if (!plan.exposed) holdTime = 0.45
          plan = null
          losTimer = 0
        }
      }
    }
    if (canCastEx) {
      skill = true
      startedEx = true
      if (aiConfig.shieldPoints !== undefined)
        protect(fighter, targetUnit, aiConfig, tuning.exArmorScale)
      step = 0
      exElapsed = 0
      if (shield()) {
        buffTime = aiConfig.dashBuffTime
        dashLength = Math.min(aiConfig.dashDistance, Math.max(0, dist - tuning.dashStop))
      }
      exCooldown = Math.max(
        tuning.exCooldownMin,
        (shield() ? aiConfig.dashCooldown : aiConfig.cooldown) * tuning.exCooldownScale,
      )
      exTargetPoint.set(playerPos.x, targetY, playerPos.z)
      fighter.laser?.place(playerPos)
      // Face the locked point immediately so the barrel sweeps cleanly into alignment.
      exStartYaw = Math.atan2(exTargetPoint.x - pos.x, exTargetPoint.z - pos.z)
      group.rotation.y = exStartYaw
      fighter.support?.start(pos, exStartYaw, bullets.hasCover)
      change('Exs', 0.1)
    }

    const wantsFire =
      !canDodge &&
      !fighter.healing &&
      !plan &&
      !holdTime &&
      !switching &&
      !skill &&
      !reloading &&
      ammo > 0 &&
      canSee &&
      dist <= aiConfig.shotRange &&
      reactionTimer <= 0 &&
      burstRest <= 0 &&
      burstLeft > 0
    const firing = !canDodge && (wantsFire || (!skill && !reloading && delay > 0))

    const beforeX = pos.x
    const beforeZ = pos.z
    const aiStepDt = skill ? exDt : dt
    const prev = exElapsed
    if (skill)
      exElapsed = advanceEx(
        actions.Exs,
        aiConfig,
        shield(),
        exElapsed,
        aiStepDt * rules.animationSpeed,
      )
    if (switching || fighter.healing || (skill && fighter.laser)) {
      // Hold the current pose. A ground strike cannot track a moving target.
    } else if (skill && shield()) {
      const travel =
        dashLength *
        (Math.min(1, exElapsed / aiConfig.dashDuration) - Math.min(1, prev / aiConfig.dashDuration))
      const count = Math.ceil(travel / 0.08)
      for (let i = 0; i < count; i++) {
        const dx = (Math.sin(exStartYaw) * travel) / count,
          dz = (Math.cos(exStartYaw) * travel) / count
        if (!canStandAt(pos.x + dx, pos.z + dz, arena, obstacles)) break
        stepPosition(dx, dz)
      }
    } else if (skill) {
      // Limited real-time tracking within a cone centered on the cast direction.
      const rawWantedYaw = Math.atan2(playerPos.x - pos.x, playerPos.z - pos.z)
      const maxOffset = T.MathUtils.degToRad(EX_TRACK_MAX_ANGLE_DEG)
      const diffFromStart = Math.atan2(
        Math.sin(rawWantedYaw - exStartYaw),
        Math.cos(rawWantedYaw - exStartYaw),
      )
      const clampedYaw = exStartYaw + T.MathUtils.clamp(diffFromStart, -maxOffset, maxOffset)
      const horizDist = Math.max(0.5, dist)
      const goalX = pos.x + Math.sin(clampedYaw) * horizDist
      const goalZ = pos.z + Math.cos(clampedYaw) * horizDist
      const trackLag = 1 - Math.exp(-tuning.aimLagRate * 0.7 * aiStepDt)
      exTargetPoint.x += (goalX - exTargetPoint.x) * trackLag
      exTargetPoint.y += (targetY - exTargetPoint.y) * trackLag
      exTargetPoint.z += (goalZ - exTargetPoint.z) * trackLag
      turnToward(exTargetPoint.x, exTargetPoint.z, aiStepDt, Math.min(rules.turn, EX_TRACK_SPEED))
    } else if (firing) {
      turnToward(aimPoint.x, aimPoint.z, dt, rules.turn * 0.8)
    } else if (canDodge) {
      sprinting = true
      kneel = false
      const speed = rules.sprint * tuning.moveSpeedScale
      const moved = stepPosition(dodge.x * speed * dt, dodge.z * speed * dt)
      if (!moved) strafeDir = -strafeDir
      turnToward(pos.x + dodge.x, pos.z + dodge.z, dt, rules.turn * 0.85)
    } else if (plan) {
      sprinting = true
      kneel = false
      if (plan.path.length) follow(plan.path, dt)
    } else if (!reloading && !holdTime && dist > 0.1) {
      // Strafe gently and drift toward the comfortable mid-range duel band.
      const toPlayer = moveVec.set(dx / dist, 0, dz / dist)
      right.crossVectors(up, toPlayer).normalize()
      desired.set(0, 0, 0)
      routeTimer -= dt
      if (canSee && !blocked && stalled < 0.45) route.length = 0
      if (
        (blocked || stalled >= 0.45 || route.length) &&
        routeTimer <= 0 &&
        (!route.length || routeTarget.distanceToSquared(playerPos) > 2.25 || stalled >= 0.45) &&
        (!budget || budget.route)
      ) {
        if (budget) budget.route--
        route = nav.approach(pos, playerPos)
        routeTarget.copy(playerPos)
        routeTimer = 0.6
        stalled = 0
      }
      if (route.length) {
        sprinting = true
        kneel = false
        follow(route, dt)
      } else {
        if (!canSee) {
          desired.addScaledVector(toPlayer, 0.85)
          desired.addScaledVector(right, strafeDir * 0.55)
        } else if (shield()) {
          // Hoshino aggressively closes into shotgun range and avoids backing off.
          if (advance) {
            desired.addScaledVector(toPlayer, 1.25)
            desired.addScaledVector(right, strafeDir * 0.25)
          } else {
            desired.addScaledVector(toPlayer, dist > idealMin ? 0.5 : 0.0)
            desired.addScaledVector(right, strafeDir * 0.55)
          }
        } else {
          if (advance) desired.addScaledVector(toPlayer, 0.8)
          else if (dist < Math.min(idealMin, aiConfig.shotRange * 0.7))
            desired.addScaledVector(toPlayer, -0.7)
          desired.addScaledVector(right, strafeDir * 0.78)
        }
        if (desired.lengthSq() > 0.01) {
          desired.normalize()
          sprinting =
            !canSee ||
            dist > idealMax ||
            (!shield() && dist < idealMin) ||
            threat ||
            (sprinting && (dist > idealMax - 1 || (!shield() && dist < idealMin + 1)))
          const speed = (sprinting ? rules.sprint : rules.walk) * tuning.moveSpeedScale
          const stepX = desired.x * speed * dt
          const stepZ = desired.z * speed * dt
          let moved = false
          if (wouldEnterLaser(pos.x + stepX, pos.z + stepZ, pos.x, pos.z, bullets)) {
            strafeDir = -strafeDir
          } else {
            moved = stepPosition(stepX, stepZ)
            if (!moved) strafeDir = -strafeDir
          }
          const progress = (pos.x - beforeX) * desired.x + (pos.z - beforeZ) * desired.z
          stalled = progress < speed * dt * 0.35 ? stalled + dt : 0
          turnToward(pos.x + desired.x, pos.z + desired.z, dt, rules.turn * 0.65)
        }
      }
    }
    const moving = Math.hypot(pos.x - beforeX, pos.z - beforeZ) > 0.0001
    guard = shield() && !moving && !switching
    if (fighter.healing) {
      state = '治疗中'
      change(kneel ? 'Kneel_Idle' : 'Normal_Idle')
    } else if (switching) state = '切换形态'
    else if (skill) {
      state = 'EX 蓄力'
      change('Exs', 0.1)
    } else if (reloading) {
      state = guard ? '持盾换弹' : '换弹'
      const reload = kneel ? 'Kneel_Reload' : 'Normal_Reload'
      if (active !== reload) {
        const progress = active.endsWith('_Reload')
          ? actions[active].time / actions[active].getClip().duration
          : 0
        change(reload)
        actions[reload].time = progress * actions[reload].getClip().duration
      }
    } else if (firing && battle) {
      state = '射击'
      sets[form].aimShotgun(active, delay, change)
    } else if (firing) {
      state = kneel ? '蹲射' : '射击'
      const prefix = kneel ? 'Kneel_Attack_' : 'Normal_Attack_'
      const startClip = prefix + 'Start'
      const loopClip = prefix + 'Ing'
      if (active !== loopClip) {
        if (active !== startClip) change(startClip, Math.min(0.05, rules.raise / 2))
        else if (actions[startClip].time >= actions[startClip].getClip().duration)
          change(loopClip, model === 'Aru' ? 0.015 : 0.05)
      }
    } else if (moving) {
      state = canDodge
        ? '躲避激光'
        : plan
          ? plan.kind === 'ex'
            ? 'EX 就位'
            : '寻找掩体'
          : sprinting
            ? '疾跑'
            : '移动'
      change('Move_Ing')
      actions.Move_Ing.timeScale =
        ((sprinting ? rules.sprint : rules.walk) * tuning.moveSpeedScale) /
        (rules.moveAnimBase ?? 2.5)
    } else if (active.endsWith('_Attack_Ing') || active.endsWith('_Attack_Delay')) {
      state = '待机'
      change(kneel ? 'Kneel_Attack_End' : 'Normal_Attack_End', 0.08)
    } else if (active.endsWith('_Attack_End')) {
      state = '待机'
      if (
        active.startsWith('Kneel') !== kneel ||
        actions[active].time >= actions[active].getClip().duration
      ) {
        change(kneel ? 'Kneel_Idle' : 'Normal_Idle', 0.1)
      }
    } else {
      state = '待机'
      change(kneel ? 'Kneel_Idle' : 'Normal_Idle', 0.18)
    }

    blendElapsed += aiStepDt * rules.animationSpeed
    const t = blendDuration ? Math.min(1, blendElapsed / blendDuration) : 1
    for (const [a, start] of weights) {
      const end = a === actions[active] ? 1 : 0
      a.setEffectiveWeight(T.MathUtils.lerp(start, end, t))
      if (!end && t === 1) a.stop()
    }
    if (t === 1) weights.clear()
    if (model === 'Aru' && active.endsWith('_Attack_Ing'))
      poseAruShot(actions[active], delay ? 60 / (aiConfig.rpm * tuning.rpmScale) - delay : 0)
    mixer.update(aiStepDt)

    if (fighter.support)
      step = fighter.support.update(
        exDt * rules.animationSpeed,
        () => exTargetPoint,
        (gun) => {
          const start = gun.getWorldPosition(new T.Vector3())
          const dir = gun.getWorldDirection(new T.Vector3())
          bullets.fireEnemy(start, dir, {
            ex: true,
            shooter: fighter,
            model,
            power: Math.round(aiConfig.exPower * tuning.exDamageScale),
            speed: aiConfig.exSpeed,
          })
        },
      )
    if (fighter.laser?.placed) step = fighter.laser.step(aiStepDt * rules.animationSpeed)
    if (skill && !aiConfig.summon && !fighter.laser) {
      while (!shield() && shotDue(actions.Exs, aiConfig, exElapsed, step)) {
        const weapon = aiConfig.ex[step][1]
        const gun = guns.get(weapon)
        const start = gun.getWorldPosition(new T.Vector3())
        const rawDir = exTargetPoint.clone().sub(start).normalize()
        if (barrage) {
          const [x, y] = scatter(aiConfig)
          const right = new T.Vector3().crossVectors(rawDir, up).normalize()
          const vertical = new T.Vector3().crossVectors(right, rawDir)
          rawDir.addScaledVector(right, x).addScaledVector(vertical, y).normalize()
        }
        const spread = aiConfig.piercing ? tuning.azusaExSpreadDeg : tuning.exSpreadDeg
        const dir = barrage ? rawDir : applySpread(rawDir, spread)
        const muzzleDir = aiConfig.piercing ? gun.getWorldDirection(new T.Vector3()) : null
        const fired = bullets.fireEnemy(start, dir, {
          ex: true,
          pellets: weapon === 'fire_01' ? aiConfig.pellets : undefined,
          pelletAngle: aiConfig.exPelletAngle,
          shooter: fighter,
          model,
          blast:
            aiConfig.blastRadius && step === aiConfig.ex.length - 1
              ? { ...aiConfig, blastPower: Math.round(aiConfig.blastPower * tuning.exDamageScale) }
              : null,
          piercing: aiConfig.piercing || null,
          power: Math.round(
            (weapon === 'pistol' ? aiConfig.exPistolPower : aiConfig.exPower) *
              tuning.exDamageScale,
          ),
          speed: aiConfig.exSpeed,
          penetration: aiConfig.piercing ? aiConfig.penetration / 100 : 0,
          muzzleDir,
        })
        if (!fired) break
        step++
      }
    } else if (
      firing &&
      (battle ? active === 'Normal_Attack_Delay' : active.endsWith('_Attack_Ing')) &&
      ammo > 0 &&
      delay === 0
    ) {
      const gun = guns.get(leftGun ? 'second_fire_01' : 'fire_01')
      if (dual) leftGun = !leftGun
      const start = gun.getWorldPosition(new T.Vector3())
      const rawDir = aimPoint.clone().sub(start).normalize()
      const dir = applySpread(rawDir, tuning.spreadDeg)
      bullets.fireEnemy(start, dir, {
        ex: false,
        pellets: aiConfig.pellets,
        pelletAngle: aiConfig.pelletAngle,
        shooter: fighter,
        power: Math.round(
          aiConfig.power * tuning.damageScale * (mob && kneel ? 1 + aiConfig.bonus / 100 : 1),
        ),
        maxRange: aiConfig.shotRange,
        speed: aiConfig.speed * tuning.bulletSpeedScale,
      })
      if (battle) sets[form].kickShotgun(change)
      ammo--
      burstLeft--
      delay = 60 / (aiConfig.rpm * tuning.rpmScale)
      if (burstLeft <= 0 && ammo > 0) {
        burstRest = shield()
          ? randRange(tuning.burstRestMin * 0.35, tuning.burstRestMax * 0.45)
          : randRange(tuning.burstRestMin, tuning.burstRestMax)
        burstLeft = randInt(tuning.burstMin, tuning.burstMax)
        kneel = canKneel && Math.random() < tuning.kneelChance / 100
      }
    }

    refreshNameplate()
    shieldBubble.update(fighter, dt, kneel)
    return { state, defeated: false, startedEx }
  }

  reset()

  let remoteShield, destination
  return {
    isOpponent: true,
    // Replicas use the same rig and hitboxes, without running AI decisions.
    pose() {
      return [active, actions[active]?.time ?? 0, form, kneel, skill, guard, remoteShield ?? aiConfig.shieldReduction]
    },
    follow(position, yaw, pose, snap) {
      const [motion, time, style, low, casting, blocking, reduction] = pose
      const nextForm = battle && style === '01' ? '01' : '02'
      if (!Object.hasOwn(sets[nextForm].actions, motion)) return
      if (nextForm !== form || active !== motion) {
        form = nextForm
        actions = sets[form].actions
        mixer.stopAllAction()
        active = null
        change(motion, 0)
      }
      kneel = !!low
      skill = !!casting
      guard = !!blocking && shield()
      remoteShield = reduction === aiConfig.shiftShieldReduction ? reduction : aiConfig.shieldReduction
      reloading = motion.endsWith('_Reload')
      const action = actions[motion]
      action.paused = false
      action.time = time
      destination = new T.Vector3(...position)
      if (snap || group.position.distanceToSquared(destination) > 4) group.position.copy(destination)
      group.rotation.y = yaw
      refreshNameplate()
      mixer.update(0)
    },
    interpolate(dt) {
      if (destination) group.position.lerp(destination, 1 - Math.exp(-32 * dt))
      mixer.update(dt)
      shieldBubble.update(fighter, dt, kneel)
    },
    death() {
      skill = guard = false
      state = '已击败'
      active = 'Vital_Death'
      ring.material.opacity = 0.25
      refreshNameplate()
      shieldBubble.mesh.visible = false
      return playDeath(mixer, gltf, aiConfig, form)
    },
    victory: victoryActor(mixer, gltf, aiConfig, () => form),
    cullModel(frustum) {
      // Cull the whole skinned model together, leaving combat and bones running.
      bounds.center.copy(group.position).y += 0.8
      gltf.scene.visible = frustum.intersectsSphere(bounds)
    },
    get form() {
      return battle ? form : null
    },
    get kneel() {
      return kneel
    },
    get defenseBonus() {
      return (seat ? fighter.buffTime : buffTime) > 0 ? aiConfig.dashDefense / 100 : 0
    },
    get shieldYaw() {
      return guard ? group.rotation.y : null
    },
    get shieldReduction() {
      return (seat ? fighter.buffTime : buffTime) > 0 ? aiConfig.dashShieldReduction : remoteShield ?? aiConfig.shieldReduction
    },
    rest(dt) {
      if (skill || plan || switching || reloading || state !== '待机') {
        plan = null
        skill = guard = switching = reloading = false
        route.length = 0
        laserDecisions.clear()
        state = '待机'
        mixer.stopAllAction()
        active = null
        change(kneel ? 'Kneel_Idle' : 'Normal_Idle', 0)
      }
      exCooldown = Math.max(0, exCooldown - dt)
      delay = Math.max(0, delay - dt)
      buffTime = Math.max(0, buffTime - dt)
      fighter.update(dt)
      mixer.update(dt)
      refreshNameplate()
      shieldBubble.update(fighter, dt, kneel)
    },
    retarget() {
      route.length = 0
      routeTimer = stalled = 0
      blocked = false
      aimInitialized = canSee = false
      losTimer = 0
    },
    model,
    name: displayName,
    config: aiConfig,
    exDamageScale: seat ? 1 : tuning.exDamageScale,
    group,
    unit: fighter,
    get state() {
      return state
    },
    getActive: () => active,
    isCastingEx: () => skill,
    getAmmo: () => ammo,
    getExCooldown: () => exCooldown,
    getHitbox,
    onHit,
    reset,
    update,
  }
}
