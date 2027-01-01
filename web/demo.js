import {
  createPlayer,
  combatStep,
  medkitDuration,
  skillConfig,
  advanceEx,
  exFinished,
  shotDue,
  combatActions,
  aruRecovery,
  poseAruShot,
  motionVariants,
  applyPartVisibility,
  scatter,
  gunMap,
  protect,
  pistolFrames,
  pistolAim,
  EX_TIME_SCALE,
  EX_TRACK_MAX_ANGLE_DEG,
  EX_TRACK_SPEED,
} from './combat.js'
import { setupEffects } from './vfx.js'
import { range } from './shots.js'
import { loadHimari, createCoverage } from './himari.js'
import { createShieldBubble } from './shield.js'
import { createDashMarker } from './laser.js'
import { createVictoryStage, defeatSeconds, playDeath, victoryActor } from './victory.js'
import { mobs, dungeonAI, mobConfig, createDungeon, advanceDungeon } from './dungeon.mjs'
import { createOpponent, AI_NAMES, pickSpawn } from './ai.js'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createRenderer, createToon } from './toon.js'
import { buildRoof } from './roof.js'
import { drawRound, maps, modes } from './match.mjs'

import { models, settings, dungeonPlan } from './settings.mjs'
const online = document.body.classList.contains('online')
const room = online ? (await import('./lan.js')).room : null
const multiplayer = online && await import('./battle-net.js')
let net
const replica = room && !room.host
async function readSettings() {
  const response = await fetch('/settings')
  const data = await response.json()
  if (!response.ok) {
    document.querySelector('#msg').textContent = '读取训练配置失败 · ' + data.error
    throw Error(data.error)
  }
  return settings(data)
}
const effect = setupEffects()
const config = room?.config ?? await readSettings()
// T changes this session only. Keep the saved config intact for the focus check.
const rules = { ...config.global }
if (room) rules.slow = 100
function updateAssistHint() {
  document.querySelector('#assistHint').textContent = rules.aimAssist ? '辅助开' : '辅助关'
  document.querySelector('#exAssistHint').textContent = rules.aimAssist ? '锁定释放' : '释放'
}
updateAssistHint()
const roster = models.map((model) => skillConfig(model, config[model]))
const url = new URL(location.href)
if (room) {
  url.searchParams.set('student', room.seats[room.index].model)
  url.searchParams.set('mode', room.mode)
  url.searchParams.set('party', 'squad')
}
export const plan = dungeonPlan(config.dungeon)
const { waves, spawnLanes } = plan
let { mapId, botModels } = drawRound(url.searchParams, {}, plan)
const remoteSeats = room && multiplayer.formation(room, waves)
if (room) {
  mapId = room.map
  botModels = remoteSeats.map((s) => s.model)
}
let opponentModel = botModels[0] ?? ''
const student = roster.find((s) => s.model === url.searchParams.get('student')) ?? roster[0]
const { dual, battle, barrage } = student
const dash = () => battle && form === '02'

let exElapsed = 0
let dashTarget = null,
  dashLength = 0,
  dashDirX = 0,
  dashDirZ = 0,
  dashMarker = null
let form = '02',
  switching = false,
  pistolRig,
  leavingPistol = false,
  pistolStep = 0
const formActions = {}
if (battle)
  document.querySelector('#stanceHint').innerHTML =
    '<kbd>F</kbd> 切换形态　<kbd>Shift</kbd> 盾牌朝向准星 · 正面减伤 ' +
    student.shieldReduction +
    '%（EX 后 ' +
    student.dashShieldReduction +
    '% · ' +
    student.dashBuffTime +
    's）'
if (student.laserRadius)
  document.querySelector('#stanceHint').innerHTML = '按住 <kbd>Shift</kbd> 架枪'
const hasEx = student.ex.length > 0 || student.shieldPoints !== undefined || !!student.laserRadius
document.querySelector('#skillHint').hidden = !hasEx
const editor = document.querySelector('#console')
if (editor) editor.href = '/console.html?student=' + encodeURIComponent(student.model)
async function refreshSettings() {
  const saved = await readSettings()
  if (JSON.stringify(saved) !== JSON.stringify(config)) location.reload()
}
if (room) {
  editor.hidden = true
  document.querySelector('#pauseHint').innerHTML = '<kbd>ESC</kbd>全员暂停'
} else if (editor) {
  window.addEventListener('focus', refreshSettings)
  new BroadcastChannel('training').onmessage = refreshSettings
}
const mode = Object.hasOwn(modes, url.searchParams.get('mode'))
  ? url.searchParams.get('mode')
  : 'duel'
const watch = mode === 'watch',
  ffa = mode === 'ffa',
  dungeon = mode === 'dungeon',
  squad = dungeon && url.searchParams.get('party') === 'squad',
  teamSize = dungeon ? (squad ? 3 : 1) : mode === '2v2' ? 2 : mode === '3v3' ? 3 : 0,
  multi = watch || ffa || !!teamSize
document.body.classList.toggle('multi', multi)
const standings = document.querySelector('#standings')
standings.hidden = !multi
const duelHud = document.querySelector('#duelHud')
const aiNameText = document.querySelector('#aiName')
const aiStateText = document.querySelector('#aiState')
const aiHpBar = document.querySelector('#aiHpBar')
const aiHpText = document.querySelector('#aiHp')
const duelScoreText = document.querySelector('#duelScore')
function updateTitle() {
  const mapName = maps[mapId]
  document.querySelector('#mapName').textContent = mapName
  document.querySelector('header small').textContent =
    (mapId === 'roof' ? 'ROOFTOP' : mapId.toUpperCase()) +
    '　/　0' +
    (Object.keys(maps).indexOf(mapId) + 1)
  if (opponentModel) {
    duelHud.hidden = multi
    aiNameText.textContent = AI_NAMES[opponentModel]
  }
  document.querySelector('header b').textContent = (
    watch ? opponentModel : student.model
  ).toUpperCase()
  document.title =
    (multi
      ? modes[mode]
      : opponentModel
        ? student.model + ' vs ' + AI_NAMES[opponentModel]
        : student.model) +
    ' · ' +
    mapName
}

const renderer = createRenderer({ antialias: true })
const canvas = renderer.domElement
document.body.append(canvas)
canvas.addEventListener('contextmenu', (e) => e.preventDefault())
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(rules.fov, 1, 0.025, 165)
const pixel = { value: new T.Vector2() }
const { outline, shade } = createToon({ value: 1 }, pixel)
let qualityStep = 0,
  slowWindows = 0,
  fastWindows = 0
function adjustResolution(rate) {
  if (!(ffa || teamSize) || duelResult) return
  // Ignore isolated hitches. Only scale the 3D buffer, never the DOM or simulation.
  slowWindows = rate < 58.5 ? slowWindows + 1 : 0
  fastWindows = rate >= 59.5 && qualityStep ? fastWindows + 1 : 0
  if (slowWindows >= 2 && qualityStep < 3) qualityStep++
  else if (fastWindows >= 20) qualityStep--
  else return
  slowWindows = fastWindows = 0
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5) * (1 - qualityStep * 0.1))
}
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5) * (1 - qualityStep * 0.1))
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  pixel.value.set(2 / innerWidth, 2 / innerHeight)
}
window.addEventListener('resize', () => {
  resize()
  if (document.body.classList.contains('finished')) drawFrame()
  else renderer.render(scene, camera)
})
resize()
const msg = document.querySelector('#msg'),
  hud = document.querySelector('aside')
msg.textContent = '正在加载 ' + student.model + '…'
async function loadArena() {
  if (mapId === 'roof') return null
  if (mapId === 'coast') return (await import('./coast-map.js')).buildCoast(scene, renderer)
  return (await import('./arenas.js')).buildArena(scene, renderer, mapId)
}
let arena, obstacles, spawn, bullets, victory
let loading = true
async function prepareMap() {
  updateTitle()
  renderer.shadowMap.enabled = false
  arena = await loadArena().catch((error) => {
    msg.textContent = maps[mapId] + '加载失败，请检查场景贴图和本地服务'
    throw error
  })
  camera.far = arena ? 64 : 165
  camera.updateProjectionMatrix()
  renderer.shadowMap.needsUpdate = true
  obstacles = arena ? [] : buildRoof(scene)
  spawn = arena?.spawn ?? [0, 0, 3]
  victory = opponentModel ? createVictoryStage(scene, spawn, camera.far) : null
}
await prepareMap()
const player = createPlayer(student, rules)
if (teamSize) player.team = '我方'
let opponent = null
const opponents = []
const fighters = []
let run
const waveBots = []
if (dungeon) {
  document.querySelector('#result p').textContent = '点击再来一次　·　L 返回主界面'
  if (editor) editor.href = '/console.html?page=dungeon'
}
let casters = []
let coverage
const deaths = new Map()
let pendingResult = null
const showingResult = () => duelResult && !pendingResult
let roundTime = 0
const observing = () => watch || ((ffa || teamSize) && !player.hp)
const anyCast = () => skill || opponents.some((bot) => bot.unit.hp && bot.isCastingEx())

let duelResult = null,
  playerWins = 0,
  aiWins = 0
let cooldown = 0
const hpBar = document.querySelector('#hpBar')
const hpText = document.querySelector('#hp')
const exText = document.querySelector('#ex')
const feedback = document.querySelector('#feedback')
let lastHp = 0
let sprintTime = 0,
  leftGun = false
let cameraHeight = 0
let locked = false,
  rightHeld = false,
  aimProgress = 0,
  tapSpread = 0,
  assistHeld = false,
  assistLock = null,
  exLock = null,
  held = false,
  tap = false,
  sprint = true,
  skill = false,
  step = 0,
  delay = 0,
  burstCount = 0,
  burstWait = 0,
  guns
const exCamera = new T.PerspectiveCamera()
const exTarget = new T.Vector3()
let exStartYaw = 0,
  exStartPitch = 0,
  exAimYaw = 0,
  exAimPitch = 0,
  exClamped = false
const ammoText = document.querySelector('#ammo'),
  speedText = document.querySelector('#speed'),
  statusText = document.querySelector('#status')
let ammo,
  reloadRequested = false,
  reloading = false,
  aiming = false,
  goalYaw,
  goalPitch,
  goalDistance
const medkit = document.querySelector('#medkit')
const magazine = document.querySelector('#magazine')
const heroHealth = document.querySelector('#heroHealth')
const heroShield = document.querySelector('#heroShield')
const exLight = document.querySelector('#exLight')
const kitLight = document.querySelector('#kitLight')
const ammoAnchor = new T.Vector3()
const assistPoint = new T.Vector3()
const shoulder = new T.Vector3(rules.shoulderOffset ?? 0.55, rules.cameraHeightOffset ?? 1, 0)
const sight = shoulder.clone()
const nextSight = new T.Vector3()
const sightPoses = {}
const raisedSight = new T.Vector3()
const aimReticle = document.querySelector('#aim')
const firstPerson = () => aimProgress >= 0.55
// Sample the raised pose once. Following the live recoil or alternating hands would shake the view.
function sampleSight(action) {
  action.reset().play()
  mixer.update(0)
  const muzzle = guns.get('fire_01').getWorldPosition(new T.Vector3())
  if (dual) muzzle.lerp(guns.get('second_fire_01').getWorldPosition(new T.Vector3()), 0.5)
  hero.worldToLocal(muzzle)
  action.stop()
  // The model faces +Z and the camera looks down -Z. Keep the flash just below the reticle.
  return new T.Vector3(-muzzle.x, muzzle.y + 0.045, -muzzle.z)
}
function anglesTo(point, pivot) {
  const dx = point.x - hero.position.x
  const dz = point.z - hero.position.z
  const depth = Math.sqrt(Math.max(0, dx * dx + dz * dz - pivot.x * pivot.x))
  const height = cameraHeight + pivot.y - point.y
  return {
    yaw: Math.atan2(-dx, -dz) + Math.atan2(pivot.x, depth),
    pitch: T.MathUtils.clamp(Math.atan2(height, depth + pivot.z), rules.minPitch, rules.maxPitch),
  }
}
function moveSight(pivot) {
  if (sight.equals(pivot)) return
  // Compensate for parallax while changing shoulders, even with tracking disabled.
  const focus = bullets.aimPoint(camera)
  if (focus.distanceToSquared(hero.position) > 1) {
    const old = anglesTo(focus, sight)
    const next = anglesTo(focus, pivot)
    const turn = angleDelta(old.yaw, next.yaw)
    const tilt = next.pitch - old.pitch
    yaw += turn
    goalYaw += turn
    pitch = T.MathUtils.clamp(pitch + tilt, rules.minPitch, rules.maxPitch)
    goalPitch = T.MathUtils.clamp(goalPitch + tilt, rules.minPitch, rules.maxPitch)
    if (rightHeld && canAimWeapon()) hero.rotation.y = yaw + Math.PI
  }
  sight.copy(pivot)
}
function canUseWeapon() {
  return !switching && !skill && !aiming && !reloading && !reloadRequested
}
function canAimWeapon() {
  return canUseWeapon() && ammo > 0 && !movementHeld()
}
function shotSpread() {
  return rightHeld && canAimWeapon() && student.aimZoom > 1 ? 0 : student.hipSpread
}
function setAimProgress(progress) {
  if (aimProgress === progress) return
  aimProgress = progress
  camera.zoom = T.MathUtils.lerp(1, student.aimZoom, T.MathUtils.smoothstep(progress, 0, 1))
  camera.updateProjectionMatrix()
  mixer.getRoot().visible = !firstPerson()
  aimReticle.classList.toggle('scoped', firstPerson())
  if (!progress) moveSight(shoulder)
  if (progress < 1) aimReticle.classList.remove('obstructed')
}
function updateAimView(canAim, dt) {
  const entering = !aimProgress
  if (!canAim) {
    setAimProgress(0)
  } else if (rightHeld) {
    // Let the raise play in view, even at a custom animation speed.
    const limit = active.endsWith('_Attack_Start')
      ? (0.65 * actions[active].time) / actions[active].getClip().duration
      : 1
    setAimProgress(Math.max(aimProgress, Math.min(limit, aimProgress + dt / 0.2)))
  } else setAimProgress(Math.max(0, aimProgress - dt / 0.14))
  if (aimProgress) {
    const pose = sightPoses[form][active.startsWith('Kneel') ? 'kneel' : 'stand']
    const blend = T.MathUtils.smoothstep(aimProgress, 0, 1)
    if (entering || raisedSight.distanceToSquared(pose) < 1e-6) raisedSight.copy(pose)
    else raisedSight.lerp(pose, 1 - Math.exp(-24 * dt))
    moveSight(nextSight.lerpVectors(shoulder, raisedSight, blend))
  }
}
function setAim(on, easeOut = false) {
  rightHeld = on
  if (!on && !easeOut && aimProgress) {
    setAimProgress(0)
    renderView()
  }
  assistHeld = on && !!rules.aimAssist
  if (assistHeld) return
  if (assistLock) {
    goalYaw = yaw
    goalPitch = pitch
  }
  assistLock = null
  document.body.classList.remove('assisting')
}
function trackAssist(previous, retarget = true, maxRange) {
  const lock = bullets.assistTarget(camera, previous, assistPoint, retarget, maxRange)
  if (!lock) {
    if (previous) {
      goalYaw = yaw
      goalPitch = pitch
    }
    return null
  }
  const angles = anglesTo(assistPoint, sight)
  goalYaw = yaw + angleDelta(yaw, angles.yaw)
  goalPitch = angles.pitch
  return lock
}
function laserPoint(maxDist = rules.range) {
  const point = bullets.aimPoint(camera)
  // When the crosshair is above the horizon, stop at the last usable ground on this line.
  const start = hero.position
  const length = Math.hypot(point.x - start.x, point.z - start.z)
  if (!length) return start.clone().setY(arena?.groundHeight(start.x, start.z) ?? 0)
  const dx = (point.x - start.x) / length
  const dz = (point.z - start.z) / length
  for (let d = Math.min(length, maxDist); d > 0; d -= 0.2) {
    point.set(start.x + d * dx, 0, start.z + d * dz)
    if (walkable(point.x, point.z)) {
      point.y = arena?.groundHeight(point.x, point.z) ?? 0
      return point
    }
  }
  return start.clone().setY(arena?.groundHeight(start.x, start.z) ?? 0)
}
function updateHud(blocked = false) {
  const seconds = Math.ceil(player.medkitCooldown)
  kitLight.classList.toggle('ready', !seconds && student.heal > 0)
  kitLight.classList.toggle('using', !!player.healing)
  const kitLabel = player.healing
    ? '保持静止 ' + player.healing.toFixed(1) + 's'
    : seconds
      ? 'E 治疗包 ' + seconds + 's'
      : 'E 治疗包'
  if (player.healing)
    medkit.style.setProperty('--progress', (1 - player.healing / medkitDuration) * 100 + '%')
  medkit.classList.toggle('using', !!player.healing)
  if (medkit.textContent !== kitLabel) medkit.textContent = kitLabel
  const fraction = ammo / student.capacity
  magazine.firstElementChild.style.transform = 'scaleX(' + fraction + ')'
  magazine.classList.toggle('low', fraction <= 0.25)
  magazine.classList.toggle('empty', ammo === 0)
  exLight.classList.toggle(
    'ready',
    hasEx && !cooldown && !switching && (!skill || canInterruptEx()),
  )
  const hasShield = player.armorPoints > 0
  const shieldRatio = hasShield
    ? Math.min(1, player.armorPoints / Math.max(player.armorMax || 0, player.armorPoints))
    : 0
  heroShield.hidden = !hasShield
  heroShield.style.setProperty('--shield', shieldRatio)
  heroShieldBubble.update(player, 0, human.kneel)
  if (lastHp !== player.hp || blocked) {
    hpBar.value = player.hp / player.maxHp
    heroHealth.style.setProperty('--health', hpBar.value)
    hpText.textContent = Math.ceil(player.hp) + ' / ' + player.maxHp
    if ((blocked || player.hp < lastHp) && !duelResult && !observing()) {
      const prefix = blocked ? '盾牌减伤 ' + player.shieldReduction + '% · ' : ''
      feedback.textContent =
        prefix +
        (opponent ? '受到伤害 −' : '受到反击 −') +
        Math.max(0, Math.round(lastHp - player.hp))
      feedback.animate([{ opacity: 1 }, { opacity: 0 }], 1000)
    }
    lastHp = player.hp
  }
  const stance = battle ? (switching ? '切换中' : form === '01' ? '01 进攻' : '02 持盾') : ''
  const ready = !hasEx
    ? 'EX　未开放'
    : cooldown
      ? 'EX　' + (Math.ceil(cooldown * 10) / 10).toFixed(1) + 's'
      : 'EX　就绪'
  const ex = [
    stance,
    ready,
    player.armorPoints
      ? '护甲 ' + player.armorPoints + ' · ' + Math.ceil(player.armorTime) + 's'
      : '',
    player.weakenTime
      ? '防御 −' + Math.round(player.weaken * 100) + '% · ' + Math.ceil(player.weakenTime) + 's'
      : '',
    player.buffTime > 0
      ? '减伤 ' +
        student.dashShieldReduction +
        '% · 防御 +' +
        student.dashDefense +
        '% ' +
        player.buffTime.toFixed(1) +
        's'
      : '',
  ]
    .filter(Boolean)
    .join(' · ')
  if (exText.textContent !== ex) exText.textContent = ex
  const speed = sprint ? '疾跑' : '常速'
  if (speedText.textContent !== speed) speedText.textContent = speed
  const count = ammo + ' / ' + student.capacity
  const anyEx = anyCast()
  const exPct = Math.round((rules.exTimeScale ?? EX_TIME_SCALE) * 100)
  const laserClock = player.laser?.placed ? player.laser.clock : -1
  const laserWindup = laserClock >= 0 ? (student.laserDelay - laserClock) / rules.animationSpeed : 0
  const laserActive =
    laserClock >= student.laserDelay
      ? (student.laserDelay + (student.laserDuration ?? 2) - laserClock) / rules.animationSpeed
      : 0
  const status = canInterruptEx()
    ? student.piercing && !step
      ? '枪口未对准 · 未发射 · 可打断'
      : 'EX 收招 · 可打断'
    : aiming
      ? (student.laserRadius || dash() ? 'EX · 地面选区 · ' : 'EX · ') +
        rules.slow +
        '% 速度 · ' +
        (rules.aimAssist ? '左键释放 / 右键锁定释放' : '左键或右键释放')
      : skill && student.piercing
        ? step
          ? 'EX · 破甲弹 · ' + exPct + '% 速度'
          : actions.Exs.time > student.piercing.until
            ? '枪口未对准 · 未发射'
            : 'EX · 正在瞄准 · ' + exPct + '% 速度' + (exClamped ? ' · 已达追踪上限' : '')
        : skill
          ? 'EX · ' + exPct + '% 速度' + (exClamped ? ' · 已达追踪上限' : '')
          : reloading
            ? (battle ? (form === '01' ? '换弹 · 左键手枪 ' : '持盾换弹 ') : '换弹中 ') +
              Math.ceil((100 * actions[active].time) / actions[active].getClip().duration) +
              '%'
            : !ammo && !skill
              ? '空弹匣 · 停下换弹'
              : burstWait > 0 && ammo > 0
                ? '连射停顿 ' + (Math.ceil(burstWait * 10) / 10).toFixed(1) + 's'
                : anyEx && (!room || exPct < 100)
                  ? 'EX 慢放 · ' + exPct + '% 速度'
                  : ''
  if (ammoText.textContent !== count) ammoText.textContent = count
  const message =
    (laserWindup > 0 && '落点已锁定 · ' + laserWindup.toFixed(1) + ' 秒后落炮') ||
    (laserActive > 0 && '激光持续 · ' + laserActive.toFixed(1) + ' 秒') ||
    status ||
    (assistHeld
      ? assistLock
        ? '辅助瞄准 · 已锁定'
        : '辅助瞄准 · 搜索中'
      : rightHeld && aimProgress === 1
        ? '瞄准 · ' + student.aimZoom + '×'
        : '')
  if (statusText.textContent !== message) statusText.textContent = message
  document.body.classList.toggle('assisting', !!(assistLock || exLock))
  if (multi) updateStandings()
  else if (opponent) {
    const ratio = opponent.unit.maxHp > 0 ? opponent.unit.hp / opponent.unit.maxHp : 0
    aiHpBar.value = ratio
    const hpLabel = Math.ceil(opponent.unit.hp) + ' / ' + opponent.unit.maxHp
    if (aiHpText.textContent !== hpLabel) aiHpText.textContent = hpLabel
    const info = [opponent.form, opponent.state, Math.ceil(roundTime) + 's']
      .filter(Boolean)
      .join(' · ')
    if (aiStateText.textContent !== info) aiStateText.textContent = info
    const scoreLabel = playerWins + ' : ' + aiWins
    if (duelScoreText.textContent !== scoreLabel) duelScoreText.textContent = scoreLabel
    duelHud.classList.toggle('warning', opponent.state === 'EX 蓄力')
  }
  document.body.classList.toggle('aiming', aiming)
  if (barrage) updateBand()
  if (player.laser) {
    document.body.classList.toggle('groundAim', aiming)
    if (aiming && !player.laser.placed) player.laser.preview(laserPoint())
    else if (!player.laser.placed) player.laser.clear()
  }
  if (dashMarker) {
    const showDashAim = aiming && dash() && !duelResult && !observing()
    document.body.classList.toggle('groundAim', showDashAim)
    if (showDashAim) dashMarker.place(laserPoint(student.dashDistance))
    else if (!(skill && dash() && exElapsed < student.dashDuration)) dashMarker.clear()
  }
  if (coverage) {
    const show = (aiming || (skill && !step)) && !duelResult && player.hp > 0
    document.body.classList.toggle('groundAim', show)
    coverage.mesh.visible = show
    if (show) {
      const point = bullets.aimPoint(skill ? exCamera : camera)
      const start = player.support.previewMuzzle(
        hero.position,
        yaw + Math.PI,
        bullets.hasCover,
        point,
        skill,
      )
      coverage.project(start, point, bullets)
    }
  }
  if (battle) {
    const aim = document.querySelector('#aim')
    const ex = aiming || skill
    const show =
      !switching &&
      !reloading &&
      (!ex || (!dash() && (aiming || student.ex[step]?.[1] === 'fire_01')))
    aim.classList.toggle('shotgun', show)
    if (show) {
      const angle = ex ? student.exPelletAngle : student.pelletAngle
      const diameter =
        innerHeight * camera.projectionMatrix.elements[5] * Math.tan(T.MathUtils.degToRad(angle))
      aim.style.setProperty('--cone', Math.round(diameter) + 'px')
    }
  }
}
const hero = new T.Group()
const heroShieldBubble = createShieldBubble()
hero.add(heroShieldBubble.mesh)
const human = {
  index: room?.index,
  peer: room?.self,
  config: student,
  pose: () => [active, actions[active]?.time ?? 0, form, human.kneel, skill, human.guard, player.shieldReduction],
  unit: player,
  group: hero,
  name: '玩家',
  isCastingEx: () => skill,
  kneel: false,
  wins: 0,
}
scene.add(hero)
const keys = new Set()
const weights = new Map()
let blendDuration = 0,
  elapsed = 0
let yaw, pitch, distance, active, mixer, actions
const labels = {
  Exs:
    {
      Azusa: 'EX 破甲弹',
      Mika: 'EX 连射爆破',
      Aru: 'EX 延时爆破',
      'Rio (Battle)': 'EX 日鞠支援散射',
      'Arisu (Battle)': 'EX 蓝色激光炮',
      'Hoshino (Battle)': 'EX 霰弹与手枪连射',
      'Neru (School Uniform)': 'EX 高速连射',
      Miyako: 'EX 护甲与减防',
      Hina: 'EX 散射弹幕',
    }[student.model] ?? 'EX 连射',
  Normal_Reload: battle ? '持盾换弹' : '站姿换弹',
  Kneel_Reload: '跪姿换弹',
  Normal_Attack_Start: '站姿举枪',
  Kneel_Attack_Start: '跪姿举枪',
  Normal_Attack_Ing: '站姿射击',
  Kneel_Attack_Ing: '跪姿射击',
  Normal_Attack_Delay: '站姿瞄准待机',
  Kneel_Attack_Delay: '跪姿瞄准待机',
  Normal_Attack_End: '站姿收枪',
  Kneel_Attack_End: '跪姿收枪',
  Normal_Idle: '站立待机',
  Kneel_Idle: '跪姿待机',
  Move_Ing: '移动',
  Move_End_Normal: '站姿急停',
  Move_End_Kneel: '跪姿急停',
}
if (!hasEx) delete labels.Exs

if (!student.canKneel)
  for (const key of Object.keys(labels)) if (key.includes('Kneel')) delete labels[key]
if (battle) {
  labels.Switch = '切换形态'
  labels.Normal_Attack_Ing = '霰弹枪射击'
}
function change(name, fade = rules.blendFade ?? 0.13) {
  if (active === name) return
  leavingPistol = battle && form === '01' && active === 'Normal_Reload' && ammo === student.capacity
  if (leavingPistol) {
    fade = name === 'Normal_Attack_Start' ? Math.min(rules.raise, 0.16) : Math.max(fade, 0.22)
  }
  // Snapshot current weights so a second transition can interrupt the first.
  weights.clear()
  for (const set of Object.values(formActions))
    for (const a of set.all) if (a.isScheduled()) weights.set(a, a.weight)
  const next = formActions[form].select(name, active)
  applyPartVisibility(mixer.getRoot(), next.getClip())
  blendDuration = fade
  elapsed = 0
  next
    .reset()
    .setEffectiveWeight(fade ? weights.get(next) || 0 : 1)
    .play()
  if (!weights.has(next)) weights.set(next, 0)
  if (dual) mixer.getRoot().scale.x = name === 'Exs' ? -1 : 1
  active = name
  const caption =
    battle && form === '01' && name === 'Normal_Reload' ? '手枪掩护换弹' : labels[name]
  const title = name === 'Exs' && dash() ? 'EX 持盾冲刺' : caption
  hud.innerHTML = title + '<span>' + next.getClip().name + '</span>'
}
function canInterruptEx() {
  return skill && exFinished(actions.Exs, student, dash(), step, true)
}
function endEx() {
  exLock = null
  skill = exClamped = false
  dashTarget = null
  dashLength = 0
  dashMarker?.clear()
}
let entrance, entranceMotions
const entryPanel = document.querySelector('#entrance')
function startEntrance() {
  const pick = (list) => list[Math.floor(Math.random() * list.length)]
  const clip = pick(pick(entranceMotions))
  applyPartVisibility(mixer.getRoot(), clip)
  const action = mixer.clipAction(clip)
  // Sample the clip by hand so gameplay reload speed and ammo stay untouched.
  action.reset().setEffectiveWeight(1).play()
  action.paused = true
  actions.Normal_Idle.setEffectiveWeight(0)
  mixer.update(0)
  // Some reloads open in profile. Face the lens, then turn back into the idle stance.
  const head = hero.getObjectByName('Bip001_Head')
  const facing = new T.Vector3(0, 0, -1)
  if (head) facing.set(0, 1, 0).applyQuaternion(head.getWorldQuaternion(new T.Quaternion()))
  const turn = Math.atan2(facing.x, -facing.z)
  entrance = { action, time: 0, turn, kneel: clip.name.startsWith('Kneel') }
  document.body.classList.add('entering')
  updateEntrance(0)
}
function finishEntrance() {
  entrance.action.stop()
  entrance = null
  hero.rotation.y = Math.PI
  actions.Normal_Idle.setEffectiveWeight(1)
  applyPartVisibility(mixer.getRoot(), actions.Normal_Idle.getClip())
  mixer.update(0)
  document.body.classList.remove('entering')
  renderView()
}
function updateEntrance(dt) {
  entrance.time += dt
  const { action, time, kneel } = entrance
  const smooth = T.MathUtils.smoothstep
  const duration = action.getClip().duration
  const end = Math.max(2.05, duration)
  const settle = smooth(time, end - 0.08, end + (kneel ? 0.65 : 0.32))
  action.time = duration * Math.min(1, time / end)
  action.setEffectiveWeight(1 - settle)
  actions.Normal_Idle.setEffectiveWeight(settle)
  hero.rotation.y = Math.PI + entrance.turn * (1 - smooth(time, end * 0.45, end + 0.4))
  mixer.update(dt)

  // Half turn from the front into the gameplay shoulder view.
  const t = Math.min(1, time / 3.35)
  const handoff = smooth(t, 0.62, 1)
  const angle = Math.PI * (1 - smooth(t, 0.08, 1))
  const height = 0.66 - (kneel ? 0.18 * (1 - settle) : 0)
  const radius =
    (0.96 + 0.18 * Math.sin(Math.PI * t)) / Math.tan(T.MathUtils.degToRad(camera.fov / 2))
  const orbit = T.MathUtils.lerp(radius, Math.cos(pitch) * distance, handoff)
  const rise = T.MathUtils.lerp(
    -0.14 + 0.74 * Math.sin(Math.PI * t),
    Math.sin(pitch) * distance,
    handoff,
  )
  target.copy(hero.position)
  target.x += (rules.shoulderOffset ?? 0.55) * handoff
  target.y += T.MathUtils.lerp(height, rules.cameraHeightOffset ?? 1, handoff)
  camera.position.set(Math.sin(angle) * orbit, rise, Math.cos(angle) * orbit).add(target)
  arena?.fitCamera?.(target, camera.position)
  camera.lookAt(target)
  entryPanel.style.opacity = 1 - handoff
  if (time >= 3.5) finishEntrance()
}
function reset(playEntrance = false) {
  if (room) playEntrance = false
  if (qualityStep) {
    qualityStep = 0
    resize()
  }
  slowWindows = fastWindows = 0
  setAim(false)
  pistolRig?.restore()
  deaths.clear()
  for (const [unit] of casters) unit.support.clear()
  pendingResult = null
  document.body.classList.remove('knockdown')
  if (entrance) finishEntrance()
  keys.clear()
  switching = false
  pistolStep = 0
  form = '02'
  actions = watch ? null : formActions[form].actions
  goalYaw = yaw = 0
  goalPitch = pitch = 0.04
  goalDistance = distance = rules.distance
  ammo = student.capacity
  aiming = reloading = reloadRequested = false
  sprintTime = 0
  leftGun = false
  cooldown = 0
  if (duelResult) victory.clear()
  duelResult = null
  for (const animation of feedback.getAnimations()) animation.cancel()
  feedback.textContent = ''
  player.reset()
  human.guard = human.kneel = false
  if (watch) player.hp = 0
  roundTime = dungeon ? Infinity : config.ai.roundLimit
  for (const bot of opponents) {
    bot.reset()
    if (room && bot.peer != null && bot.unit.team === '我方') bot.group.rotation.y = Math.PI
    if (room && bot.peer != null && !room.peers.has(bot.peer)) {
      bot.unit.hp = 0
      bot.group.visible = false
    }
    bot.target = null
    bot.nextChoice = 0
  }
  if (dungeon) {
    run = createDungeon()
    hero.position.set(...spawn)
    for (const wave of waveBots)
      for (const enemy of wave) {
        enemy.unit.hp = 0
        enemy.group.visible = false
      }
    enterWave()
  }
  hero.visible = !watch
  document.body.classList.toggle('watching', watch)
  endEx()
  held = tap = false
  sprint = true
  delay = step = burstCount = burstWait = 0
  updateHud()
  bullets.clear()
  cameraHeight = 0
  hero.position.set(...spawn)
  if (watch) {
    active = 'Spectator'
    renderView()
    return
  }
  hero.rotation.y = Math.PI
  mixer.stopAllAction()
  active = null
  change('Normal_Idle', 0)
  if (playEntrance && !matchMedia('(prefers-reduced-motion: reduce)').matches) startEntrance()
  else renderView()
}
async function loadPlayer() {
  const names = await (await fetch('/list')).json()
  const gltf = await new GLTFLoader().loadAsync('/models/' + names.indexOf(student.model))
  const edges = []
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return
    o.frustumCulled = false
    if (!o.material.alphaTest && !/eye|mouth|halo/i.test(o.material.name)) edges.push(o)
    o.material = shade(o.material)
  })
  edges.forEach(outline)
  hero.add(gltf.scene)
  guns = gunMap(gltf.scene, student)
  if (battle) pistolRig = pistolAim(T, gltf.scene, guns.get('pistol'))
  mixer = new T.AnimationMixer(gltf.scene)
  human.victory = victoryActor(mixer, gltf, student, () => form)
  human.death = () => {
    setAim(false)
    pistolRig?.restore()
    document.body.classList.add('knockdown')
    endEx()
    aiming = held = tap = reloading = false
    active = 'Vital_Death'
    hud.innerHTML = '已倒下<span>Vital_Death</span>'
    return playDeath(mixer, gltf, student, form)
  }
  mixer.timeScale = rules.animationSpeed
  const canKneel = gltf.animations.some((clip) => clip.name === 'Kneel_Reload')
  entranceMotions = ['Normal_Callsign', 'Normal_Reload', ...(canKneel ? ['Kneel_Reload'] : [])].map(
    (name) => motionVariants(T, student, gltf, name, '02'),
  )
  entryPanel.querySelector('b').textContent = student.model.toUpperCase()
  for (const mode of battle ? ['01', '02'] : ['02']) {
    formActions[mode] = combatActions(T, mixer, gltf, student, rules, mode, Object.keys(labels))
    const poses = formActions[mode].actions
    sightPoses[mode] = {
      stand: sampleSight(poses.Normal_Attack_Delay),
      kneel: student.canKneel && sampleSight(poses.Kneel_Attack_Delay),
    }
  }
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.34, 40),
    new T.MeshBasicMaterial({
      color: 0x182d50,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.scale.y = 0.65
  shadow.position.y = 0.008
  hero.add(shadow)
}
// All enemies are loaded once. Inactive units have zero HP so the
// projectile tracker ignores them even though it retains their body references.
function enterWave() {
  const enemies = waveBots[run.wave]
  const occupied = fighters
    .slice(0, teamSize)
    .filter((f) => f.unit.hp)
    .map((f) => f.group.position)
  const positions = enemies.map((_, index) => {
    if (replica) return new T.Vector3()
    const pos = new T.Vector3(
      ...pickSpawn(mapId, arena, obstacles, occupied, config.dungeon.spacing, null, [
        spawnLanes[run.wave][index],
      ]),
    )
    occupied.push(pos)
    return pos
  })
  fighters.splice(teamSize, Infinity, ...enemies)
  enemies.forEach((bot, i) => {
    bot.reset()
    bot.group.position.copy(positions[i])
  })
  standings.replaceChildren()
  buildStandings()
}

async function loadFighters(wins = []) {
  if (opponentModel) {
    const start = new T.Vector3(...spawn)
    const occupied = watch ? [] : [start]
    for (const model of botModels) {
      const seat = remoteSeats?.[opponents.length]
      const ally = opponents.length < teamSize - 1
      const mob = dungeon && mobs.includes(model)
      const team = ally ? '我方' : '敌方'
      msg.textContent =
        (seat?.id != null ? '加载队员 ' : '加载 AI ') +
        (opponents.length + 1) +
        ' / ' +
        botModels.length +
        ' · ' +
        (AI_NAMES[model] ?? model)
      const bot = await createOpponent({
        seat: seat?.id != null ? 'P' + (seat.i + 1) : '',
        model,
        config: mob ? mobConfig(model, config.dungeon) : config[model],
        aiSettings: dungeon ? dungeonAI(config.ai, config.dungeon, squad, ally, model) : config.ai,
        rules,
        scene,
        shade,
        outline,
        obstacles,
        arena,
        mapId,
        occupied,
        initialPosition: replica || (dungeon && !ally) || (watch && !opponents.length) ? start : null,
        anchor: ally
          ? start
          : teamSize && opponents.length >= teamSize
            ? opponents[teamSize - 1].group.position
            : null,
        friendly: ally,
        side: teamSize ? team : watch ? (opponents.length ? '乙' : '甲') : '',
      })
      if (teamSize) bot.unit.team = team
      if (seat) {
        bot.index = seat.i
        bot.peer = seat.id
      }
      occupied.push(bot.group.position.clone())
      bot.wins = wins[opponents.length] ?? 0
      opponents.push(bot)
    }
    if (!watch) fighters.push(human)
    fighters.push(...opponents)
    opponent = opponents[0]
    if (dungeon) {
      let offset = teamSize - 1
      for (const wave of waves) {
        waveBots.push(opponents.slice(offset, offset + wave.length))
        offset += wave.length
      }
    } else if (multi) buildStandings()
  }
  casters = opponents.filter((bot) => bot.config.summon).map((bot) => [bot.unit, bot.config])
  if (!watch && student.summon) casters.push([player, student])
  await loadHimari(scene, casters, shade, outline)
  coverage = !watch && student.summon ? createCoverage(scene, arena, student) : null
  dashMarker = !watch && battle ? createDashMarker(scene, arena) : null
  bullets = range(scene, obstacles, student, arena, player, rules, {
    firstPerson,
    duel: !!opponentModel,
    opponents,
    exDamageScale: config.ai.exDamageScale,
    replica,
    onLaunch: room ? (...args) => net.launch(...args) : null,
    effect,
  })
  reset(true)
  loading = false
  if (room) connectBattle()
}

function checkDeaths() {
  for (const f of fighters) if (!f.unit.hp && f.group.visible && !deaths.has(f)) knockDown(f)
}

function connectBattle() {
  const actors = [human, ...opponents].sort((a, b) => a.index - b.index)
  const notice = (text) => {
    feedback.textContent = text
    feedback.animate([{ opacity: 1 }, { opacity: 0 }], 1800)
  }
  net = multiplayer.networkBattle(room, {
    human, actors, fighters, bullets, rules, deaths: checkDeaths,
    walkable: ([x, , z]) => walkable(x, z),
    moving: () => movementHeld() || (skill && dash() && exElapsed < student.dashDuration),
    face(angle) {
      goalYaw = yaw = angle - Math.PI
      renderView()
    },
    hit(amount) {
      const counter = document.querySelector('#hits')
      counter.textContent = Number(counter.textContent) + 1
      notice('命中 · ' + amount + ' 伤害')
    },
    left(f) {
      f.unit.hp = 0
      notice('P' + (f.index + 1) + ' 离开了对局')
      if (room.peers.size < 2) room.fail('队友已离开，请重新组队。')
    },
    wait(count) {
      if (!locked) return
      last = performance.now()
      msg.textContent = count == null ? '' :
        '等待全员点击继续 · ' + count + ' / ' + room.peers.size
      if (showingResult()) document.querySelector('#result p').textContent =
        '等待全员再战　' + count + ' / ' + room.peers.size + '　·　L 离开房间'
      if (count != null) {
        keys.clear()
        held = tap = aiming = false
        setAim(false)
      }
    },
    reset() {
      reset()
      renderView()
      drawFrame()
    },
    clock(data) {
      if (!data) return { roundTime, run }
      roundTime = data.roundTime ?? Infinity
      if (!dungeon) return
      const changed = run.wave !== data.run.wave
      if (changed || (!run.remaining && data.run.remaining)) {
        assistLock = null
        endEx()
        bullets.clear()
        for (const [unit] of casters) unit.support.clear()
      }
      if (changed) {
        for (const enemy of waveBots[run.wave]) {
          enemy.unit.hp = 0
          enemy.group.visible = false
          deaths.delete(enemy)
        }
      }
      run = data.run
      if (changed) enterWave()
    },
    finish({ winners, title, result }) {
      const won = winners.includes(room.index)
      duelResult = dungeon || result === 'draw' ? result : won ? 'win' : 'lose'
      finishRound(winners.map((i) => actors[i]),
        dungeon || result === 'draw' ? title : won ? '胜利！' : '战败')
    },
  })
}
function releaseRound() {
  victory.clear()
  victory.dispose()
  bullets.clear()
  hero.removeFromParent()
  const resources = new Set()
  scene.traverse((o) => {
    if (o.isInstancedMesh) resources.add(o)
    if (o.geometry) resources.add(o.geometry)
    if (o.skeleton) resources.add(o.skeleton)
    if (o.shadow) resources.add(o.shadow)
    for (const material of [o.material].flat()) {
      if (!material) continue
      resources.add(material)
      for (const v of Object.values(material)) if (v?.isTexture) resources.add(v)
      for (const u of Object.values(material.uniforms ?? {}))
        if (u.value?.isTexture) resources.add(u.value)
    }
  })
  for (const resource of resources) resource.dispose()
  scene.clear()
  scene.add(hero)
  fighters.length = opponents.length = 0
  opponent = null
  duelResult = null
  standings.replaceChildren()
}

async function nextRound() {
  if (dungeon) return reset(true)
  const next = drawRound(url.searchParams, { mapId, botModels })
  if (next.mapId === mapId && next.botModels.every((m, i) => m === botModels[i])) return reset(true)
  loading = true
  const wins = opponents.map((bot) => bot.wins)
  releaseRound()
  mapId = next.mapId
  botModels = next.botModels
  opponentModel = botModels[0] ?? ''
  msg.textContent = '正在加载 ' + maps[mapId] + '…'
  await prepareMap()
  await loadFighters(wins)
  last = performance.now()
  msg.textContent = locked ? '' : '已暂停 · 点击继续'
  drawFrame()
}

async function start() {
  if (!watch) await loadPlayer()
  await loadFighters()
  msg.textContent = dungeon
    ? '点击出击 · ' +
      (squad ? '三人小队' : '单人挑战') +
      ' · 共 ' +
      waves.length +
      ' 波 · BOSS ' +
      AI_NAMES[plan.boss].split(' ')[0]
    : teamSize
      ? '点击开始 ' + mode + ' · 绿色为队友，红色为敌人'
      : watch
        ? '点击观战 · ' + opponents.map((bot) => bot.name).join(' vs ')
        : ffa
          ? '点击开始自由混战 · 玩家 + ' + opponents.length + ' 名 AI'
          : opponent
            ? '点击开始对战（' + student.model + ' vs ' + opponent.name + '）· 鼠标控制视角'
            : '点击进入训练场 · 鼠标控制视角'
  const restartDungeon = document.querySelector('#restartDungeon')
  if (room) {
    msg.textContent = '点击准备出击 · 等待全员就绪'
    document.querySelector('#result p').textContent = '全员点击再来一局　·　L 离开房间'
  } else if (dungeon) {
    restartDungeon.onclick = () => {
      if (locked || loading || showingResult()) return
      reset()
      drawFrame()
      msg.textContent = '已回到第一波 · 点击开始'
    }
  }
  function pause() {
    if (showingResult()) {
      if (net && locked) {
        locked = false
        net.focus(false)
        document.querySelector('#roster').hidden = false
        document.querySelector('#result p').textContent = '全员点击再来一局　·　L 离开房间'
        if (document.pointerLockElement === canvas) document.exitPointerLock()
      }
      return
    }
    if (locked) document.body.classList.add('paused')
    restartDungeon.hidden = !!room || !dungeon || !document.body.classList.contains('paused')
    if (locked && !duelResult) net?.focus(false)
    setAim(false)
    locked = held = tap = aiming = false
    fps.hidden = true
    fpsFrames = fpsTime = 0
    goalYaw = yaw
    goalPitch = pitch
    goalDistance = distance
    document.querySelector('#roster').hidden = false
    updateHud()
    keys.clear()
    if (!loading) msg.textContent = room ? '全员暂停 · 点击继续' : '已暂停 · 点击继续'
    if (document.pointerLockElement === canvas) document.exitPointerLock()
  }
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== canvas) return pause()
    locked = true
    document.body.classList.remove('paused')
    restartDungeon.hidden = true
    document.querySelector('#roster').hidden = true
    msg.textContent = ''
    last = performance.now()
    if (net) return net.focus(true)
    // Wait for successful capture so a failed request leaves the result available.
    if (showingResult() && victory.ready) {
      nextRound().catch((e) => {
        msg.textContent = '下一盘加载失败，请返回主界面重新开始'
        document.exitPointerLock()
        console.error(e)
      })
    }
  })
  document.addEventListener('pointerlockerror', () => {
    msg.textContent = '鼠标锁定失败 · 请稍后点击重试'
  })
  canvas.addEventListener('click', async () => {
    if (loading || document.pointerLockElement === canvas || (showingResult() && !victory.ready))
      return
    try {
      await canvas.requestPointerLock({ unadjustedMovement: true })
    } catch (error) {
      if (error?.name === 'NotSupportedError' || error?.name === 'TypeError') {
        try {
          await canvas.requestPointerLock()
          return
        } catch {}
      }
      msg.textContent = '请稍后点击重试'
    }
  })
  window.addEventListener('keydown', (e) => {
    if (e.repeat || document.querySelector('#lobby').open) return
    if ((dungeon || room) && showingResult() && e.code === 'KeyL') {
      document.querySelector('#setup').click()
      return
    }
    if (!locked) return
    if (e.code === 'Escape') return pause()
    if (net && !net.running) return
    if (loading || duelResult || deaths.has(human)) return
    if (entrance) {
      if (e.code === 'Space') finishEntrance()
      return
    }
    if (e.code === 'KeyE' && !duelResult) {
      if (
        !movementHeld() &&
        !(skill && dash() && exElapsed < student.dashDuration) &&
        player.useMedkit()
      ) {
        net?.kit()
        updateHud()
      }
      return
    }
    if (observing() || duelResult) return
    if (e.code === 'KeyT') {
      rules.aimAssist = rules.aimAssist ? 0 : 1
      setAim(rightHeld)
      if (!rules.aimAssist) exLock = null
      updateAssistHint()
      feedback.textContent = rules.aimAssist ? '辅助瞄准已开启' : '辅助瞄准已关闭'
      feedback.animate([{ opacity: 1 }, { opacity: 0 }], 1200)
      updateHud()
      return
    }
    const available = !switching && (!skill || canInterruptEx())
    if (battle && e.code === 'KeyF' && available && !aiming) {
      if (skill) endEx()
      switching = true
      reloading = tap = false
      sprintTime = burstCount = burstWait = 0
      change('Switch')
      updateHud()
      return
    }
    if (e.code === 'KeyR' && available && !aiming && !reloading && ammo < student.capacity) {
      if (skill) endEx()
      reloadRequested = true
      tap = false
    }
    if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
      e.preventDefault()
      sprint = !sprint
    }
    if (e.code === 'KeyQ' && hasEx && available && !cooldown) {
      setAim(false)
      if (skill) {
        endEx()
        // A zero-cooldown recast may arrive before the next animation tick.
        change('Normal_Idle')
      }
      aiming = true
      held = tap = false
      updateHud()
    }
    if (movementKeys.includes(e.code)) {
      // Cancel a pending tap. A held trigger can resume after movement stops.
      tap = false
      if (player.healing) {
        player.healing = 0
        updateHud()
      }
    }
    keys.add(e.code)
  })
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code)
    if (e.code === 'KeyQ' && aiming) {
      aiming = false
      updateHud()
    }
  })
  window.addEventListener('blur', pause)
  document.addEventListener('mousedown', (e) => {
    if (
      !loading &&
      locked &&
      (!net || net.running) &&
      !entrance &&
      !observing() &&
      !duelResult &&
      player.hp &&
      (e.button === 0 || e.button === 2)
    ) {
      if (e.button === 2 && !aiming) {
        if (switching || (skill && !canInterruptEx())) return
        if (skill) endEx()
        setAim(true)
        return
      }
      if (aiming) {
        // Resolve the lock before instant effects and fixed-direction dashes.
        if (e.button === 2 && rules.aimAssist) {
          exLock = trackAssist(null)
          if (exLock) {
            yaw = goalYaw
            pitch = goalPitch
            renderView()
          }
        }
        aiming = reloading = false
        skill = true
        exElapsed = 0
        cooldown = dash() ? student.dashCooldown : student.cooldown
        if (dash()) {
          player.buffTime = student.dashBuffTime
          if (exLock) {
            const dx = assistPoint.x - hero.position.x
            const dz = assistPoint.z - hero.position.z
            const len = Math.hypot(dx, dz)
            const d = Math.min(len, student.dashDistance)
            const p = len
              ? new T.Vector3(hero.position.x + (dx / len) * d, 0, hero.position.z + (dz / len) * d)
              : hero.position.clone()
            if (walkable(p.x, p.z)) {
              p.y = arena?.groundHeight(p.x, p.z) ?? 0
              dashTarget = p
            } else dashTarget = laserPoint(student.dashDistance)
          } else dashTarget = laserPoint(student.dashDistance)
          const dx = dashTarget.x - hero.position.x
          const dz = dashTarget.z - hero.position.z
          dashLength = Math.hypot(dx, dz)
          if (dashLength > 1e-4) {
            dashDirX = dx / dashLength
            dashDirZ = dz / dashLength
            exStartYaw = exAimYaw = Math.atan2(-dx, -dz)
          } else {
            dashDirX = -Math.sin(exStartYaw)
            dashDirZ = -Math.cos(exStartYaw)
          }
          dashMarker?.place(dashTarget)
        }
        step = 0
        exStartYaw = exAimYaw = yaw
        exStartPitch = exAimPitch = pitch
        exClamped = false
        applyCameraView(exCamera, exTarget, exAimYaw, exAimPitch)
        if (player.laser) {
          player.laser.place(exLock ? assistPoint : laserPoint())
          exLock = null
        }
        player.support?.start(hero.position, exAimYaw + Math.PI, bullets.hasCover)
        const victim = student.shieldPoints !== undefined ? bullets.aimedUnit(exCamera) : null
        net?.cast(victim, player.laser?.center, dash(), exAimYaw + Math.PI)
        if (student.shieldPoints !== undefined) {
          if (!replica) protect(player, victim, student)
          feedback.textContent =
            '护甲 +' +
            (replica ? student.shieldPoints : player.armorPoints) +
            (victim ? ' · 目标防御 −' + student.defenseDown + '%' : ' · 未瞄准目标')
          feedback.animate([{ opacity: 1 }, { opacity: 0 }], 1600)
        }
        change('Exs')
        updateHud()
        return
      }
      if (canInterruptEx() && ammo > 0) endEx()
      if (skill || switching) return
      held = true
      tapSpread = shotSpread()
      tap =
        !movementHeld() &&
        !reloadRequested &&
        !reloading &&
        ammo > 0 &&
        burstWait === 0 &&
        (!battle || !delay)
      if (student.model === 'Aru' && delay > rules.raise / rules.animationSpeed) tap = false
    }
  })
  document.addEventListener('mouseup', (e) => {
    if (!e.button) held = false
    if (e.button === 2) setAim(false, true)
  })
  document.addEventListener('mousemove', (e) => {
    if (!locked || entrance) return
    // Bound pointer-lock spikes and accumulate input between display frames.
    const sensitivity = rules.sensitivity * (aiming ? rules.aimSensitivity / 100 : 1)
    goalYaw -= T.MathUtils.clamp(e.movementX, -240, 240) * 0.0028 * sensitivity
    goalPitch = T.MathUtils.clamp(
      goalPitch + T.MathUtils.clamp(e.movementY, -180, 180) * 0.0025 * sensitivity,
      rules.minPitch ?? -0.15,
      rules.maxPitch ?? 0.95,
    )
  })
  canvas.onwheel = (e) => {
    if (locked && !entrance)
      goalDistance = T.MathUtils.clamp(
        goalDistance + e.deltaY * 0.002 * rules.zoom,
        rules.minDistance ?? 2.5,
        rules.maxDistance ?? 5,
      )
  }
  mixer?.update(0)
  if (!entrance) renderView()
  renderer.render(scene, camera)
  renderer.setAnimationLoop(room ? (now) => {
    if (room.closed) return
    update(now)
    net.tick(now)
  } : update)
}
const movementKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD']
const movementHeld = () => movementKeys.some((k) => keys.has(k))
const down = (k) => Number(keys.has(k))
const move = new T.Vector3(),
  target = new T.Vector3(),
  up = new T.Vector3(0, 1, 0)
let last = 0
const fps = document.querySelector('#fps')
let fpsFrames = 0,
  fpsTime = 0
function updateFps(seconds) {
  if (seconds <= 0 || document.hidden) return
  fpsFrames++
  fpsTime += seconds
  if (fpsTime < 0.5) return
  fps.textContent = Math.round(fpsFrames / fpsTime) + ' FPS'
  adjustResolution(fpsFrames / fpsTime)
  fps.hidden = false
  fpsFrames = fpsTime = 0
}
function buildStandings() {
  standings.append(document.createElement('strong'))
  for (const [i, f] of fighters.entries()) {
    const row = document.createElement('div')
    row.innerHTML = '<span></span><progress max="1"></progress><span></span><span></span>'
    row.firstChild.textContent = (watch ? (i ? '乙 · ' : '甲 · ') : '') + f.name.split(' ')[0]
    if (teamSize)
      row.firstChild.textContent =
        (f.unit.team === player.team ? '友 · ' : '敌 · ') + row.firstChild.textContent
    if (f.peer != null) row.firstChild.textContent =
      'P' + (f.index + 1) + ' · ' + (f === human ? '我' : f.name.split(' ')[0])
    if (f === human || f.unit.team === '我方') row.children[1].style.accentColor = '#75f6ca'
    if (dungeon && f.unit.team !== player.team && !f.config.mob) {
      row.className = 'boss'
      row.firstChild.textContent = f.name.split(' ')[0]
    }
    f.shownHp = undefined
    f.row = row
    standings.append(row)
  }
}
function updateStandings() {
  if (!standings.firstChild) return
  let alive = 0
  for (const f of fighters) if (f.unit.hp) alive++
  const summary = dungeon
    ? '第 ' +
      (run.wave + 1) +
      ' / ' +
      waves.length +
      ' 波　' +
      (run.remaining
        ? (run.wave === waves.length - 2 ? 'BOSS 来袭 ' : '下一波 ') +
          Math.ceil(run.remaining) +
          's'
        : '剩余 ' + waveBots[run.wave].filter((b) => b.unit.hp).length + ' 名敌人') +
      '　' +
      (config.dungeon.timeLimit
        ? '剩 ' + Math.max(0, Math.ceil(config.dungeon.timeLimit - run.elapsed))
        : Math.floor(run.elapsed)) +
      's'
    : (teamSize ? mode : watch ? 'AI 对战' : '混战') +
      '　存活 ' +
      alive +
      '/' +
      fighters.length +
      '　' +
      Math.ceil(roundTime) +
      's　胜场'
  if (standings.firstChild.textContent !== summary) standings.firstChild.textContent = summary
  for (const f of fighters) {
    const { row, unit } = f
    const casting = f.isCastingEx()
    if (f.shownHp === unit.hp && f.shownCasting === casting && f.shownWins === f.wins) continue
    f.shownHp = unit.hp
    f.shownCasting = casting
    f.shownWins = f.wins
    row.classList.toggle('out', !unit.hp)
    row.children[1].value = unit.hp / unit.maxHp
    row.children[2].textContent = !unit.hp ? '出局' : casting ? 'EX!' : Math.ceil(unit.hp)
    row.children[3].textContent = dungeon
      ? f === human
        ? '玩家'
        : f.unit.team === player.team
          ? f.peer != null ? '真人' : 'AI'
          : f.config.mob
            ? ''
            : 'BOSS'
      : f.wins
  }
}
const targetFrom = new T.Vector3(),
  targetTo = new T.Vector3()
function chooseTarget(bot, alive, dt) {
  bot.nextChoice -= dt
  if (bot.target?.unit.hp && (bot.nextChoice > 0 || bot.isCastingEx())) return bot.target
  const tuning = config.ai
  let best = null,
    score = Infinity
  const from = targetFrom.copy(bot.group.position)
  from.y += 1
  for (const f of alive) {
    if (f === bot || (teamSize && f.unit.team === bot.unit.team)) continue
    const to = targetTo.copy(f.group.position)
    to.y += f.kneel ? 0.56 : 0.85
    let cost = from.distanceTo(to) - tuning.focusBias * (1 - f.unit.hp / f.unit.maxHp)
    if (f === human) cost -= tuning.playerBias
    // Occlusion only adds cost, so inferior candidates need no ray test.
    if (cost >= score) continue
    if (alive.length > 2 && !bullets.hasLineOfSight(from, to)) cost += 100
    if (cost < score) {
      score = cost
      best = f
    }
  }
  // Spread the first refresh across the interval instead of rescoring every bot at once.
  bot.nextChoice =
    tuning.retargetTime * (bot.target ? 1 : (opponents.indexOf(bot) + 1) / opponents.length)
  if (best !== bot.target) bot.retarget()
  bot.target = best
  return best
}
function knockDown(fighter) {
  fighter.unit.support?.clear()
  fighter.unit.laser?.clear()
  deaths.set(fighter, { time: 0, pose: fighter.death() })
}
function advanceDeaths(dt) {
  for (const [fighter, death] of deaths) {
    death.time += dt
    death.pose(death.time)
    if (death.time >= defeatSeconds) {
      fighter.group.visible = false
      deaths.delete(fighter)
      if (fighter === human && !duelResult && opponent) {
        document.body.classList.remove('knockdown')
        document.body.classList.add('watching')
        feedback.textContent = '已出局 · 继续观战'
        feedback.animate([{ opacity: 1 }, { opacity: 0 }], 1600)
      }
    }
  }
}
function finishRound(winners, title) {
  net?.end(winners, title, duelResult)
  for (const [unit] of casters) unit.support.clear()
  setAim(false)
  endEx()
  held = tap = aiming = false
  keys.clear()
  bullets.clear()
  document.body.classList.add('knockdown')
  if (!roundTime) feedback.textContent = '时间到'
  pendingResult = { winners, title, time: 0 }
}
function resultSlot(fighter, index) {
  if (fighter.peer != null) return 'P' + (fighter.index + 1) + (fighter === human ? ' 我' : '')
  if (fighter === human) return '玩家'
  if (watch) return index ? '乙' : '甲'
  if (dungeon) return '队友 ' + index
  if (teamSize) return fighter.unit.team + ((index % teamSize) + 1)
  return 'AI ' + index
}
function showResult() {
  const { winners, title } = pendingResult
  pendingResult = null
  document.body.classList.remove('knockdown')
  if (winners.length) for (const fighter of fighters) fighter.group.visible = false
  const results = (dungeon ? fighters.slice(0, teamSize) : fighters).map((f, i) => ({
    name: AI_NAMES[f === human ? student.model : f.model].split(' ')[0],
    slot: resultSlot(f, i),
    winner: winners.includes(f),
    wins: f.wins,
    ...f.unit.stats,
  }))
  victory.show(winners, (!roundTime ? '时间到 · ' : '') + title, config.ai.roundDelay, results)
  if (room) document.querySelector('#result p').textContent = '全员点击再来一局　·　L 离开房间'
  if (room && duelResult === 'lose') document.querySelector('#result b').textContent = 'DEFEAT'
  if (dungeon) {
    document.querySelector('#result b').textContent = duelResult === 'win' ? 'CLEAR' : 'FAILED'
    document.querySelector('#result strong').textContent =
      title + '　·　第 ' + (run.wave + 1) + ' 波　·　' + Math.ceil(run.elapsed) + ' 秒'
  }
  locked = false
  document.querySelector('#roster').hidden = false
  if (document.pointerLockElement === canvas) document.exitPointerLock()
}
const planning = { cover: 0, route: 0, alive: null }
function updateMatch(dt, exDt) {
  if (replica) return
  roundTime = Math.max(0, roundTime - dt)
  const alive = fighters.filter((f) => f.unit.hp)
  planning.alive = alive
  planning.cover = planning.route = 1
  checkDeaths()
  if (dungeon) {
    const allies = alive.filter((f) => f.unit.team === player.team)
    const event = advanceDungeon(
      run,
      dt,
      allies.length,
      alive.length - allies.length,
      config.dungeon,
    )
    if (run.result) {
      duelResult = run.result
      const won = duelResult === 'win'
      if (won) for (const f of fighters.slice(0, teamSize)) f.wins++
      finishRound(
        won ? allies : [],
        won
          ? '副本通关！'
          : config.dungeon.timeLimit && run.elapsed >= config.dungeon.timeLimit
            ? '挑战超时'
            : '挑战失败',
      )
      return
    }
    if (event === 'rest' || event === 'spawn') {
      assistLock = null
      endEx()
      for (const [unit] of casters) unit.support.clear()
      bullets.clear()
      for (const f of allies)
        if (f !== human) {
          f.target = null
          f.retarget()
        }
      if (event === 'spawn') {
        try {
          enterWave()
        } catch (error) {
          duelResult = 'lose'
          finishRound([], error.message + ' · 请重试')
          return
        }
      }
    }
    if (run.remaining || event === 'spawn') {
      for (const f of allies) if (f !== human && f.peer == null) f.rest(dt)
      return
    }
  }
  if (
    !dungeon &&
    teamSize &&
    (!roundTime ||
      !alive.some((f) => f.unit.team === '我方') ||
      !alive.some((f) => f.unit.team === '敌方'))
  ) {
    const score = (team) =>
      fighters.reduce((sum, f) => sum + (f.unit.team === team ? f.unit.hp / f.unit.maxHp : 0), 0)
    const diff = score('我方') - score('敌方')
    const winner = diff > 0 ? '我方' : diff < 0 ? '敌方' : null
    duelResult = !winner ? 'draw' : winner === player.team ? 'win' : 'lose'
    const winners = fighters.filter((f) => f.unit.team === winner)
    for (const f of winners) f.wins++
    finishRound(winners, winner ? winner + '胜利！' : '平局')
    return
  }
  if (!dungeon && (alive.length <= 1 || !roundTime)) {
    const ratio = (f) => f.unit.hp / f.unit.maxHp
    alive.sort((a, b) => ratio(b) - ratio(a))
    const winner = alive.length > 1 && ratio(alive[0]) === ratio(alive[1]) ? null : alive[0]
    duelResult = !winner ? 'draw' : winner === human ? 'win' : 'lose'
    if (winner) {
      winner.wins++
      if (winner === human) playerWins++
      else aiWins++
    }
    const title = !winner
      ? '平局'
      : winner === human
        ? '胜利！'
        : (watch ? (winner === opponents[0] ? '甲 · ' : '乙 · ') : '') + winner.name + ' 获胜'
    finishRound(winner ? [winner] : [], title)
    return
  }
  for (const bot of opponents) {
    if (!bot.unit.hp || bot.peer != null) continue
    const target = chooseTarget(bot, alive, dt)
    const tick = bot.update(
      dt,
      target.group.position,
      target.kneel,
      bullets,
      exDt,
      target.isCastingEx(),
      target.unit,
      planning,
    )
    if (tick.startedEx && target === human) {
      feedback.textContent = '警告：' + bot.name + ' 正在释放 EX！'
      feedback.animate([{ opacity: 1 }, { opacity: 0 }], 1400)
    }
  }
}
function walkable(x, z) {
  if (arena) return arena.walkable(x, z)
  return (
    Math.max(Math.abs(x), Math.abs(z)) <= 9.55 &&
    !obstacles.some(
      ([cx, cz, w, d]) => Math.abs(x - cx) < w / 2 + 0.24 && Math.abs(z - cz) < d / 2 + 0.24,
    )
  )
}
const viewFrustum = new T.Frustum()
const viewProjection = new T.Matrix4()
function drawFrame() {
  if (showingResult() && duelResult !== 'draw') return victory.render(renderer, camera.aspect)
  if (ffa || teamSize) {
    viewFrustum.setFromProjectionMatrix(
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    for (const bot of opponents) if (bot.unit.hp) bot.cullModel(viewFrustum)
  }
  renderer.render(scene, camera)
}
function update(now) {
  const elapsedSeconds = Math.max(0, (now - last) / 1000)
  const realDt = Math.min(elapsedSeconds, 0.05)
  last = now
  if (loading) return
  if (showingResult()) {
    victory.update(realDt)
    drawFrame()
    return
  }
  if (net && !net.running && !pendingResult) return
  if (!locked && !(net && pendingResult)) return
  updateFps(elapsedSeconds)
  if (entrance) {
    updateEntrance(realDt)
    drawFrame()
    return
  }
  if (!opponent && deaths.has(human)) {
    advanceDeaths(elapsedSeconds)
    if (!deaths.has(human)) reset()
    drawFrame()
    return
  }
  if (deaths.size) advanceDeaths(elapsedSeconds)
  if (pendingResult) {
    pendingResult.time += elapsedSeconds
    if (pendingResult.time >= defeatSeconds) showResult()
    drawFrame()
    return
  }
  const moveX = down('KeyD') - down('KeyA')
  const moveZ = down('KeyS') - down('KeyW')
  const wantsMove = !!(moveX || moveZ)
  if (skill && exFinished(actions.Exs, student, dash(), step, wantsMove)) endEx()
  const { dt, exDt } = combatStep(realDt, rules, aiming, anyCast())
  if (net) for (const f of opponents) {
    if (!f.unit.hp || (!replica && f.peer == null)) continue
    f.interpolate(dt)
    if (!replica) f.unit.update(dt)
    if (f.unit.laser?.placed) f.unit.laser.step(dt * rules.animationSpeed)
    f.unit.support?.update(exDt * rules.animationSpeed,
      () => f.group.position.clone().add(new T.Vector3(Math.sin(f.group.rotation.y), 0, Math.cos(f.group.rotation.y))),
      () => {})
  }
  const shift = keys.has('ShiftLeft') || keys.has('ShiftRight')
  const kneel = student.canKneel && shift
  if (switching && actions.Switch.time >= actions.Switch.getClip().duration) {
    switching = false
    form = form === '02' ? '01' : '02'
    actions = formActions[form].actions
    change('Normal_Idle')
  }
  goalYaw += (down('ArrowLeft') - down('ArrowRight')) * realDt * rules.arrows
  if (assistHeld)
    assistLock = trackAssist(
      assistLock,
      true,
      student.shotRange + camera.position.distanceTo(target),
    )
  if (exLock && !dash()) exLock = trackAssist(exLock, false)
  // Keep camera response independent of simulation speed. Limit queued rotation.
  const limit = rules.cameraLimit * realDt
  goalYaw = yaw + T.MathUtils.clamp(goalYaw - yaw, -Math.PI, Math.PI)
  const blend = 1 - Math.exp(-rules.smoothing * realDt)
  yaw += T.MathUtils.clamp((goalYaw - yaw) * blend, -limit, limit)
  pitch += T.MathUtils.clamp((goalPitch - pitch) * blend, -limit, limit)
  distance = T.MathUtils.damp(distance, goalDistance, 18, realDt)
  if (observing()) {
    if (arena) arena.time.value += dt
    bullets.update(dt, hero.position)
    updateMatch(dt, exDt)
    if (!deaths.has(human) && !pendingResult) renderView()
    updateHud()
    drawFrame()
    return
  }
  cooldown = Math.max(0, cooldown - dt)
  if (!replica) player.update(dt, wantsMove || (skill && dash() && exElapsed < student.dashDuration))
  delay = Math.max(0, delay - dt)
  // Rounding at the one-second boundary can hold the shotgun for an extra frame.
  if (battle && delay < 1e-8) delay = 0
  burstWait = Math.max(0, burstWait - dt)
  if (skill && !dash() && !student.laserRadius) {
    const maxOffset = T.MathUtils.degToRad(EX_TRACK_MAX_ANGLE_DEG)
    const rawYawDiff = angleDelta(exStartYaw, yaw)
    const rawPitchDiff = pitch - exStartPitch
    exClamped =
      Math.abs(rawYawDiff) > maxOffset + 0.005 || Math.abs(rawPitchDiff) > maxOffset + 0.005
    const wantedYaw = exStartYaw + T.MathUtils.clamp(rawYawDiff, -maxOffset, maxOffset)
    const wantedPitch = exStartPitch + T.MathUtils.clamp(rawPitchDiff, -maxOffset, maxOffset)
    const maxStep = EX_TRACK_SPEED * exDt
    exAimYaw += T.MathUtils.clamp(angleDelta(exAimYaw, wantedYaw), -maxStep, maxStep)
    exAimPitch += T.MathUtils.clamp(wantedPitch - exAimPitch, -maxStep, maxStep)
  }
  move.set(moveX, 0, moveZ).normalize().applyAxisAngle(up, yaw)
  if (switching) move.setScalar(0)
  if (reloading && actions[active].time >= actions[active].getClip().duration) {
    ammo = student.capacity
    reloading = false
    burstCount = burstWait = 0
  }
  if (switching || skill || wantsMove || ammo === student.capacity) reloadRequested = false
  reloading = !switching && !skill && (!ammo || reloadRequested) && !wantsMove && delay === 0
  const burstActive = student.burstSize > 0 && student.burstPause > 0
  const sniper = student.model === 'Aru'
  const shotAge = 60 / student.rpm - delay
  const wantsFire = ammo > 0 && (held || (tap && burstWait === 0))
  // Cooldown may finish an attack, but cannot restart it after a move.
  const followThrough =
    delay > 0 &&
    (active.endsWith('_Attack_Ing') || active.endsWith('_Attack_Delay')) &&
    (!sniper || shotAge < aruRecovery) &&
    (!battle || formActions[form].recoiling(active) || (!ammo && held))
  const firing = !wantsMove && canUseWeapon() && (wantsFire || followThrough)
  const canAim = canAimWeapon()
  const weaponUp = firing || (canAim && rightHeld)
  if (reloading || skill || switching || aiming || (!firing && burstWait === 0)) burstCount = 0
  const pos = hero.position
  const beforeX = pos.x,
    beforeZ = pos.z
  const previousTime = exElapsed
  if (skill)
    exElapsed = advanceEx(actions.Exs, student, dash(), exElapsed, exDt * rules.animationSpeed)
  const rushing = skill && dash() && previousTime < student.dashDuration
  if (rushing) {
    dashMarker?.tick(realDt)
    const travel =
      (dashLength * (Math.min(exElapsed, student.dashDuration) - previousTime)) /
      student.dashDuration
    const count = Math.ceil(travel / 0.08)
    for (let i = 0; i < count; i++) {
      const x = pos.x + (dashDirX * travel) / count
      const z = pos.z + (dashDirZ * travel) / count
      if (!walkable(x, z)) break
      pos.set(x, pos.y, z)
    }
  } else if (aiming && dash()) dashMarker?.tick(realDt)
  const guard = !rushing && battle && form === '02' && !switching && !move.lengthSq()
  const braced = shift && (guard || (student.laserRadius && !move.lengthSq()))
  if (battle)
    player.shieldReduction =
      player.buffTime > 0
        ? student.dashShieldReduction
        : braced
          ? student.shiftShieldReduction
          : student.shieldReduction
  const pistolReload = battle && form === '01' && reloading
  if (pistolReload) {
    const delta = angleDelta(hero.rotation.y, yaw + Math.PI)
    const turn = rules.turn * dt
    hero.rotation.y += T.MathUtils.clamp(delta, -turn, turn)
  } else if (skill || weaponUp || braced || (aiming && !reloading && !move.lengthSq())) {
    hero.rotation.y = (skill ? exAimYaw : yaw) + Math.PI
  } else if (move.lengthSq()) {
    const delta = Math.atan2(move.x, move.z) - hero.rotation.y
    hero.rotation.y += T.MathUtils.clamp(
      Math.atan2(Math.sin(delta), Math.cos(delta)),
      -dt * rules.turn,
      dt * rules.turn,
    )
    for (const axis of ['x', 'z']) {
      const old = pos[axis]
      pos[axis] += move[axis] * dt * (sprint ? rules.sprint : rules.walk)
      if (!arena) pos[axis] = T.MathUtils.clamp(pos[axis], -9.55, 9.55)
      if (!walkable(pos.x, pos.z)) pos[axis] = old
    }
  }
  if (arena) {
    arena.time.value += dt
    pos.y = arena.groundHeight(pos.x, pos.z)
    cameraHeight = T.MathUtils.damp(cameraHeight, pos.y, 16, realDt)
  }
  const moving = Math.hypot(pos.x - beforeX, pos.z - beforeZ) > 0.00001
  const brake = active === 'Move_Ing' && sprintTime > rules.brake + 1e-6
  sprintTime = moving && sprint ? sprintTime + dt : 0
  if (switching) {
    change('Switch')
  } else if (skill) {
    change('Exs')
  } else if (reloading) {
    const reload = kneel ? 'Kneel_Reload' : 'Normal_Reload'
    if (active !== reload) {
      const progress = active.endsWith('_Reload')
        ? actions[active].time / actions[active].getClip().duration
        : 0
      pistolStep = 0
      change(reload)
      actions[reload].time = progress * actions[reload].getClip().duration
    }
  } else if (weaponUp && battle) {
    formActions[form].aimShotgun(active, delay, change)
  } else if (weaponUp) {
    const prefix = kneel ? 'Kneel_Attack_' : 'Normal_Attack_'
    const start = prefix + 'Start',
      loop = prefix + 'Ing',
      wait = prefix + 'Delay'
    const holding = !firing || (burstWait > 0 && delay === 0)
    if (holding && (active === loop || active === wait)) {
      change(wait, 0.08)
    } else if (active !== loop) {
      if (active === wait) {
        if (!holding) change(loop, 0.05)
      } else if (active !== start) change(start, Math.min(0.05, rules.raise / 2))
      else if (actions[start].time >= actions[start].getClip().duration)
        change(holding ? wait : loop, sniper ? 0.015 : 0.05)
    }
  } else if (moving) {
    change('Move_Ing')
    actions.Move_Ing.timeScale = (sprint ? rules.sprint : rules.walk) / (rules.moveAnimBase ?? 2.5)
  } else if (brake) {
    change(kneel ? 'Move_End_Kneel' : 'Move_End_Normal', 0.09)
  } else if ((active.endsWith('_Attack_Ing') || active.endsWith('_Attack_Delay')) && !aiming) {
    change(kneel ? 'Kneel_Attack_End' : 'Normal_Attack_End', 0.08)
  } else if (active.endsWith('_Attack_End')) {
    if (
      aiming ||
      active.startsWith('Kneel') !== kneel ||
      actions[active].time >= actions[active].getClip().duration
    )
      change(kneel ? 'Kneel_Idle' : 'Normal_Idle', 0.1)
  } else if (
    !active.startsWith('Move_End') ||
    actions[active].time >= actions[active].getClip().duration ||
    active.endsWith('Kneel') !== kneel
  ) {
    change(kneel ? 'Kneel_Idle' : 'Normal_Idle', 0.18)
  }
  const playerStepDt = skill ? exDt : dt
  elapsed += playerStepDt * rules.animationSpeed
  const fraction = blendDuration ? Math.min(1, elapsed / blendDuration) : 1
  const t = leavingPistol ? T.MathUtils.smoothstep(fraction, 0, 1) : fraction
  for (const [a, start] of weights) {
    const end = a === actions[active] ? 1 : 0
    a.setEffectiveWeight(T.MathUtils.lerp(start, end, t))
    if (!end && t === 1) a.stop()
  }
  if (t === 1) weights.clear()
  pistolRig?.restore()
  if (sniper && active.endsWith('_Attack_Ing')) poseAruShot(actions[active], delay ? shotAge : 0)
  mixer.update(playerStepDt)
  updateAimView(canAim, realDt)
  renderView()
  if (skill) applyCameraView(exCamera, exTarget, exAimYaw, exAimPitch)
  const playerHeight = kneel ? (rules.playerHeightKneel ?? 1.0) : (rules.playerHeightStand ?? 1.4)
  human.kneel = kneel
  human.guard = guard
  heroShieldBubble.update(player, dt, kneel)
  const blocked = bullets.update(dt, pos, guard ? hero.rotation.y : null, playerHeight, skill)
  if (opponent) {
    updateMatch(dt, exDt)
  } else if (!player.hp) {
    knockDown(human)
    updateHud()
    feedback.textContent = '已倒下 · 3 秒后返回出生点'
    feedback.animate([{ opacity: 1 }, { opacity: 0 }], 3000)
    renderer.render(scene, camera)
    return
  }
  const primaryGun = guns.get(leftGun ? 'second_fire_01' : 'fire_01')
  if (aimProgress === 1)
    aimReticle.classList.toggle(
      'obstructed',
      rightHeld && bullets.muzzleBlocked(camera, primaryGun),
    )
  if (player.support && !duelResult && !observing())
    step = player.support.update(
      exDt * rules.animationSpeed,
      () => bullets.aimPoint(exCamera),
      (gun) => bullets.shoot(exCamera, gun, true),
    )
  if (player.laser?.placed && !duelResult && !observing())
    step = player.laser.step((skill ? exDt : dt) * rules.animationSpeed)
  if (duelResult || observing()) {
    // No more shots after elimination or round end.
  } else if (pistolReload) {
    // Sample after bot movement so the wrist and shot see the same hitboxes.
    const frame = actions.Normal_Reload.time * 30
    const weight =
      T.MathUtils.smoothstep(frame, 16, 20) * (1 - T.MathUtils.smoothstep(frame, 68, 74))
    if (weight > 0) pistolRig.apply(bullets.aimPoint(camera), weight)
    // The pistol kicks eight times in 01_Public01 at 30 fps.
    while (
      pistolStep < pistolFrames.length &&
      actions.Normal_Reload.time >= pistolFrames[pistolStep] / 30
    ) {
      if (held)
        bullets.shoot(
          camera,
          guns.get('pistol'),
          false,
          0,
          student.pistol,
          student.pistolSpeed ?? student.speed,
          0,
          0,
          false,
          shotSpread(),
        )
      pistolStep++
    }
  } else if (skill && !player.laser) {
    while (!student.summon && !dash() && shotDue(actions.Exs, student, exElapsed, step)) {
      const gun = student.ex[step][1]
      const [x, y] = barrage ? scatter(student) : [0, 0]
      if (
        !bullets.shoot(
          exCamera,
          guns.get(gun),
          true,
          0,
          gun === 'pistol' ? student.exPistolPower : student.exPower,
          null,
          x,
          y,
          step === student.ex.length - 1,
        )
      )
        break
      step++
    }
  } else if (
    firing &&
    (battle ? active === 'Normal_Attack_Delay' : active.endsWith('_Attack_Ing')) &&
    ammo > 0 &&
    delay === 0 &&
    burstWait === 0 &&
    (tap || held)
  ) {
    bullets.shoot(
      camera,
      primaryGun,
      false,
      kneel || braced ? student.bonus / 100 : 0,
      student.power,
      null,
      0,
      0,
      false,
      held ? shotSpread() : tapSpread,
    )
    if (battle) formActions[form].kickShotgun(change)
    if (dual) leftGun = !leftGun
    ammo--
    tap = false
    const interval = 60 / student.rpm
    delay = interval
    if (burstActive) {
      burstCount++
      if (burstCount >= student.burstSize) {
        burstCount = 0
        if (ammo > 0 && student.burstPause > interval) burstWait = student.burstPause
      }
    }
  }
  updateHud(blocked)
  drawFrame()
}
// Camera-local offsets keep the projected spread level at any pitch.
function updateBand() {
  const aim = document.querySelector('#aim')
  const show = aiming || skill
  if (aim.classList.contains('band') !== show) {
    aim.classList.toggle('band', show)
    aim.textContent = show ? '' : '＋'
    if (!show) aim.removeAttribute('style')
  }
  if (!show) return
  const view = skill ? exCamera : camera
  const inverse = camera.quaternion.clone().invert()
  const project = (x) =>
    new T.Vector3(x, 0, -1)
      .applyQuaternion(view.quaternion)
      .applyQuaternion(inverse)
      .applyMatrix4(camera.projectionMatrix)
  const half = Math.tan(T.MathUtils.degToRad(student.sweepAngle / 2))
  const a = project(-half),
    b = project(half)
  aim.style.height =
    Math.max(
      8,
      innerHeight *
        camera.projectionMatrix.elements[5] *
        Math.tan(T.MathUtils.degToRad((student.verticalAngle ?? 0) / 2)),
    ) + 'px'
  const dx = ((b.x - a.x) * innerWidth) / 2,
    dy = ((a.y - b.y) * innerHeight) / 2
  aim.style.width = Math.hypot(dx, dy) + 'px'
  aim.style.left = 50 + (a.x + b.x) * 25 + '%'
  aim.style.top = 50 - (a.y + b.y) * 25 + '%'
  aim.style.transform = 'translate(-50%,-50%) rotate(' + Math.atan2(dy, dx) + 'rad)'
}
function angleDelta(from, to) {
  const diff = to - from
  return Math.atan2(Math.sin(diff), Math.cos(diff))
}
function applyCameraView(cam, lookTarget, viewYaw, viewPitch) {
  const pivot = cam === camera ? sight : shoulder
  // High magnification needs more room for recoil to stay inside the view.
  const closeRange = Math.min(distance, Math.max(0.85, 0.4 * student.aimZoom))
  const range = T.MathUtils.lerp(
    distance,
    closeRange,
    cam === camera ? T.MathUtils.smoothstep(aimProgress, 0, 1) : 0,
  )
  lookTarget.copy(pivot).applyAxisAngle(up, viewYaw).add(hero.position)
  lookTarget.y = pivot.y + cameraHeight
  cam.position
    .set(0, Math.sin(viewPitch) * range, Math.cos(viewPitch) * range)
    .applyAxisAngle(up, viewYaw)
    .add(lookTarget)
  arena?.fitCamera?.(lookTarget, cam.position)
  cam.lookAt(lookTarget)
  if (cam !== camera) {
    cam.fov = camera.fov
    cam.aspect = camera.aspect
    cam.near = camera.near
    cam.far = camera.far
    cam.updateProjectionMatrix()
  }
}
function renderView() {
  if (observing()) {
    const alive = opponents.filter((b) => b.unit.hp)
    const bounds = new T.Box3()
    for (const b of alive.length ? alive : opponents) bounds.expandByPoint(b.group.position)
    bounds.getCenter(target)
    target.y += 0.8
    const radius = bounds.getSize(move).length() / 2 + 1.4
    const zoom = distance / rules.distance
    const angle = T.MathUtils.clamp(pitch + 0.5, 0.22, 1.4)
    const range =
      zoom *
      Math.max(
        5,
        radius / Math.sin(T.MathUtils.degToRad(camera.fov / 2)) / Math.min(1, camera.aspect),
      )
    camera.position
      .set(0, Math.sin(angle) * range, Math.cos(angle) * range)
      .applyAxisAngle(up, yaw)
      .add(target)
    camera.lookAt(target)
  } else applyCameraView(camera, target, yaw, pitch)
  camera.updateMatrixWorld()
  if (observing()) return
  if (aimProgress > 0) {
    magazine.hidden = false
    magazine.style.transform = 'translate(30px, calc(100vh - 110px))'
    return
  }
  ammoAnchor.copy(hero.position)
  ammoAnchor.y += 0.65
  ammoAnchor.project(camera)
  const x = ((1 + ammoAnchor.x) * innerWidth) / 2
  const y = ((1 - ammoAnchor.y) * innerHeight) / 2
  const offset =
    (0.22 * innerHeight * camera.projectionMatrix.elements[5]) /
    camera.position.distanceTo(hero.position)
  magazine.hidden = Math.abs(ammoAnchor.z) > 1
  const left = x > offset + 66 ? x - offset - 58 : x + offset
  magazine.style.transform = `translate(${left}px, ${y}px)`
}
start().catch((e) => {
  room?.fail('加载失败 · ' + e.message)
  msg.textContent = dungeon
    ? '副本加载失败 · ' + e.message + ' · 请检查本地素材后刷新重试'
    : '加载失败，请检查 ' + student.model + '.glb 和本地服务'
  console.error(e)
})
