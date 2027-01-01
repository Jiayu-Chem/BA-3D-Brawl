import { preview } from './preview.js'
import { maps, modes, maxFfaBots, faces } from './match.mjs'
import { models, settings, dungeonPlan } from './settings.mjs'
import { modelLabel } from './labels.js'

const $ = (id) => document.getElementById(id)
const localModes = { ...modes }
if (window.trainingAsset) delete localModes.dungeon
const asset = window.trainingAsset ?? ((path) => path)
const hints = {
  duel: '靶场练习或挑战一名 AI',
  watch: '选择两名 AI 进行观战',
  ffa: '玩家与 2 至 ' + maxFfaBots + ' 名 AI 各自作战',
  '2v2': '携一名队友对抗两名敌人',
  '3v3': '携两名队友对抗三名敌人',
  dungeon: '分波挑战',
}
const tags = {
  dungeon: 'PVE',
  duel: '1v1',
  watch: 'AI',
  ffa: 'FFA',
  '2v2': '2v2',
  '3v3': '3v3',
}
const name = (m) =>
  m === 'random' ? '随机角色' : !m ? '靶场训练' : modelLabel(m).split(' / ').at(-1).split('（')[0]
const lobby = $('lobby'),
  choices = $('choices'),
  panel = $('panel')
const params = new URLSearchParams(location.search)
const direct = ['map', 'mode', 'student', 'ai', 'play'].some((key) => params.has(key))
let map =
  params.get('map') === 'random' || Object.hasOwn(maps, params.get('map'))
    ? params.get('map')
    : 'roof'
let mode = Object.hasOwn(localModes, params.get('mode')) ? params.get('mode') : 'duel'
let squad = params.get('party') === 'squad'
let casting = false
const slots = new Map()
const bots = params
  .getAll('bot')
  .filter((m, i, all) => m === 'random' || (models.includes(m) && all.indexOf(m) === i))
  .slice(0, maxFfaBots)
bots.forEach((model, i) => slots.set('bot' + i, model))
let botCount = Math.max(2, bots.length || 3)
let plan = dungeonPlan(settings().dungeon)
function configureDungeon(value) {
  plan = value
  hints.dungeon = maps[plan.mapId] + ' · ' + plan.waves.length + ' 波 · ' + name(plan.boss)
  if (mode === 'dungeon') map = plan.mapId
}
const mapName = () => maps[map] ?? '随机场景'
function lineup() {
  const list = []
  function add(key, label, fallback = 'random', fixed = false) {
    const chosen = params.get(key)
    if (fixed) slots.set(key, fallback)
    else if (!slots.has(key))
      slots.set(
        key,
        models.includes(chosen) || (key !== 'student' && chosen === 'random') ? chosen : fallback,
      )
    list.push({ key, label, value: slots.get(key), fixed })
  }
  if (mode === 'watch') {
    add(
      'watchA',
      'AI 甲',
      models.includes(params.get('student')) ? params.get('student') : 'random',
    )
    add('watchB', 'AI 乙', models.includes(params.get('ai')) ? params.get('ai') : 'random')
  } else {
    add('student', '玩家', models[0])
    if (mode === 'duel') add('ai', '对手', '')
    if (mode === 'dungeon' && squad) {
      add('ally1', '队友 1')
      add('ally2', '队友 2')
    }
    if (mode === 'dungeon') add('boss', 'BOSS', plan.boss, true)
    if (mode === 'ffa') {
      for (let i = 0; i < botCount; i++) add('bot' + i, 'AI ' + (i + 1))
    }
    if (mode === '2v2' || mode === '3v3') {
      const n = Number(mode[0])
      for (let i = 1; i < n; i++) add('ally' + i, '队友 ' + i)
      for (let i = 1; i <= n; i++) add('enemy' + i, '敌人 ' + i)
    }
  }
  return list
}

function button(container, label, selected, action) {
  const el = document.createElement('button')
  el.type = 'button'
  if (container === choices) el.setAttribute('aria-label', label)
  el.setAttribute('aria-pressed', String(selected))
  el.textContent = label
  el.onclick = action
  container.append(el)
  return el
}
function art(el, id) {
  if (!id) {
    el.classList.add('shuffle')
    return
  }
  const img = new Image()
  img.alt = ''
  img.src = asset('/thumbs/' + id + '.webp')
  el.prepend(img)
}
function select(container, el) {
  container.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
  el.setAttribute('aria-pressed', 'true')
  summary()
}
function summary() {
  $('dungeonConsole').hidden = mode !== 'dungeon' || !!window.trainingAsset
  $('selection').textContent = mapName() + '　/　' + modes[mode]
  const scene = asset('/thumbs/' + (map === 'random' ? 'coast' : map) + '.webp')
  lobby.style.setProperty('--scene', 'url(' + scene + ')')
}
function scenes() {
  for (const [id, title] of Object.entries({ ...maps, random: '随机场景' })) {
    const el = button(choices, title, id === map, () => {
      map = id
      select(choices, el)
    })
    el.dataset.map = id
    el.disabled = mode === 'dungeon' && id !== plan.mapId
    art(el, id === 'random' ? null : id)
  }
  for (const [id, title] of Object.entries(localModes)) {
    const el = button(panel, title, id === mode, () => {
      mode = id
      if (mode === 'dungeon') map = plan.mapId
      for (const b of choices.children) {
        b.disabled = mode === 'dungeon' && b.dataset.map !== plan.mapId
        b.setAttribute('aria-pressed', String(b.dataset.map === map))
      }
      select(panel, el)
    })
    el.dataset.tag = tags[id]
    const hint = document.createElement('em')
    hint.textContent = hints[id]
    el.append(hint)
  }
}
const expressions = new Map()
const positions = [0, 0]
const stages = []
function portrait(model, code = '01') {
  const img = new Image()
  img.alt = ''
  const [base, variants] = faces[model]
  img.src = asset(
    variants ? '/pics/' + base + '_spr_' + code + '.png' : '/thumbs/' + base + '.webp',
  )
  return img
}
function expression(slot, confirmed = false) {
  const options = faces[slot.value][confirmed ? 2 : 1]?.split('/')
  const state = { confirmed, code: options?.[Math.floor(Math.random() * options.length)] }
  expressions.set(slot.key, state)
  return state
}
function makeStage(side) {
  const el = document.createElement('div')
  el.className = 'stage ' + (side ? 'red' : 'blue')
  el.innerHTML =
    '<div class="platform"></div><div class="actor"><canvas></canvas></div><div class="placeholder"></div><div class="caption"><small></small><strong></strong></div><div class="pickActions"></div>'
  $('stages').append(el)
  return { el, actor: preview(el.querySelector('canvas'), side) }
}
function characters() {
  const list = lineup()
  const split = mode === 'dungeon' && squad ? 3 : mode === '2v2' ? 2 : mode === '3v3' ? 3 : 1
  $('choicesTitle').textContent = '我方'
  $('panelTitle').textContent = '敌方'
  $('rivals').replaceChildren()
  if (mode === 'ffa') {
    const picker = document.createElement('select')
    picker.setAttribute('aria-label', 'AI 数量')
    for (let n = 2; n <= maxFfaBots; n++) picker.add(new Option(n + ' 名 AI', n))
    picker.value = botCount
    picker.onchange = () => {
      botCount = Number(picker.value)
      render()
    }
    $('panelTitle').append(picker)
  }
  if (mode === 'dungeon') {
    const party = document.createElement('select')
    party.setAttribute('aria-label', '副本编成')
    party.add(new Option('单人出击', 'solo'))
    party.add(new Option('带两名 AI 队友', 'squad'))
    party.value = squad ? 'squad' : 'solo'
    party.onchange = () => {
      squad = party.value === 'squad'
      positions.fill(0)
      render()
    }
    $('panelTitle').textContent = name(plan.boss) + ' BOSS '
    $('choicesTitle').append(party)
  } else {
    button($('panelTitle'), '全部 AI 随机', false, () => {
      for (const s of list)
        if (s.key !== 'student') {
          slots.set(s.key, 'random')
          expressions.delete(s.key)
        }
      render()
    })
  }
  for (const [side, team] of [list.slice(0, split), list.slice(split)].entries()) {
    positions[side] = Math.min(positions[side], team.length - 1)
    const slot = team[positions[side]]
    const model = faces[slot.value] ? slot.value : null
    const state = model ? (expressions.get(slot.key) ?? expression(slot, slot.fixed)) : null
    const seats = document.createElement('div')
    seats.className = side ? 'red' : 'blue'
    panel.append(seats)
    for (const [i, s] of team.entries()) {
      const face = expressions.get(s.key)
      const label = s.label + ' · ' + name(s.value)
      const tab = button(seats, '', s === slot, () => {
        positions[side] = i
        render()
      })
      tab.setAttribute('aria-label', label)
      tab.disabled = s.fixed
      if (faces[s.value]) tab.append(portrait(s.value, face?.code))
      else tab.dataset.placeholder = s.value ? '?' : '◎'
      const role = document.createElement('small')
      role.textContent = (face?.confirmed ? '✓ ' : '') + s.label
      const student = document.createElement('strong')
      student.textContent = name(s.value)
      tab.append(role, student)
    }
    function assign(m) {
      if (slot.fixed) return
      if (m === model) actor.reselect()
      if (mode === 'ffa' && side && faces[m]) {
        for (const [key, value] of slots) {
          if (key.startsWith('bot') && key !== slot.key && value === m) {
            slots.set(key, slot.value)
            expressions.delete(key)
          }
        }
      }
      slots.set(slot.key, m)
      expressions.delete(slot.key)
      render()
    }
    const rail = side ? $('rivals') : choices
    for (const m of Object.keys(faces)) {
      const selected = m === model
      const tile = button(rail, name(m), selected, () => assign(m))
      tile.disabled = slot.fixed
      tile.setAttribute('aria-label', (side ? '敌方 · ' : '') + name(m))
      tile.classList.toggle('confirmed', selected && state.confirmed)
      tile.prepend(portrait(m, selected ? state.code : '01'))
    }
    const { el, actor } = (stages[side] ??= makeStage(side))
    actor.show(model, slot.key, state?.confirmed)
    el.querySelector('.placeholder').textContent = model ? '' : slot.value ? '?' : '◎'
    el.querySelector('small').textContent = model
      ? model.toUpperCase()
      : slot.value
        ? 'RANDOM'
        : 'TRAINING'
    el.querySelector('strong').textContent = name(slot.value)
    const actions = el.querySelector('.pickActions')
    actions.replaceChildren()
    if (slot.key !== 'student' && !slot.fixed) {
      button(actions, '随机角色', slot.value === 'random', () => assign('random')).setAttribute(
        'aria-label',
        side && (team.length > 1 || mode === 'watch') ? '敌方随机角色' : '随机角色',
      )
    }
    if (slot.key === 'ai') button(actions, '靶场训练', !slot.value, () => assign(''))
    if (model) {
      const confirm = button(
        actions,
        state.confirmed ? '✓ 已确认' : '确认角色',
        state.confirmed,
        () => {
          expression(slot, true)
          actor.confirm()
          render()
        },
      )
      confirm.className = 'confirm'
      confirm.disabled = state.confirmed
      confirm.setAttribute('aria-label', (side ? '敌方' : '我方') + '确认角色')
    }
  }
}
function render() {
  lobby.classList.toggle('casting', casting)
  $('lobbyTitle').textContent = casting ? '角色编成' : '作战准备'
  $('steps').textContent = casting
    ? '01　场景与模式　›　【02　角色编成】'
    : '【01　场景与模式】　›　02　角色编成'
  $('choicesTitle').textContent = '选择场景'
  $('panelTitle').textContent = casting ? '点击位置更换角色' : '选择模式'
  $('previous').hidden = !casting && !direct
  $('lanOpen').hidden = casting || !!window.trainingAsset
  $('previous').textContent = casting ? '‹　上一步' : '取消'
  $('proceed').textContent = casting ? '开始作战　›' : '确认并选择角色　›'
  choices.replaceChildren()
  panel.replaceChildren()
  if (casting) characters()
  else {
    for (const stage of stages) stage.actor.show(null)
    scenes()
  }
  summary()
}
function openLobby() {
  casting = false
  positions.fill(0)
  render()
  lobby.showModal()
}
function deploy() {
  const url = new URL(location.href)
  const out = url.searchParams
  for (const key of [...out.keys()])
    if (/^(student|ai|bot|ally\d+|enemy\d+|play)$/.test(key)) out.delete(key)
  if (mode === 'dungeon') out.set('party', squad ? 'squad' : 'solo')
  else out.delete('party')
  out.set('map', map)
  out.set('mode', mode)
  const list = lineup()
  for (const s of list) {
    if (s.fixed || !s.value) continue
    const key =
      s.key === 'watchA'
        ? 'student'
        : s.key === 'watchB'
          ? 'ai'
          : s.key.startsWith('bot')
            ? 'bot'
            : s.key
    out.append(key, s.value)
  }
  location.assign(url)
}
$('previous').onclick = () => {
  if (!casting) return lobby.close()
  casting = false
  render()
}
$('proceed').onclick = () => {
  if (casting) return deploy()
  positions.fill(0)
  casting = true
  render()
}
lobby.oncancel = (e) => {
  if (casting || !direct) {
    e.preventDefault()
    casting = false
    render()
  }
}
$('setup').onclick = openLobby
$('lanOpen').onclick = async () => {
  if (direct) return location.assign('/demo.html?lan=1')
  try {
    const { openRoom } = await import('./lan.js')
    openRoom(slots.get('student'))
  } catch {
    $('selection').textContent = '联机模块不可用，请重新运行新版 demo.cmd'
  }
}
if (direct) configureDungeon((await import('./demo.js')).plan)
else {
  if (!window.trainingAsset) {
    async function refreshDungeon() {
      const response = await fetch('/settings')
      if (!response.ok) return
      const next = dungeonPlan(settings(await response.json()).dungeon)
      if ($('lan').open || (lobby.open && JSON.stringify(next) === JSON.stringify(plan))) return
      configureDungeon(next)
      if (lobby.open) render()
    }
    await refreshDungeon()
    new BroadcastChannel('training').onmessage = refreshDungeon
    window.addEventListener('focus', refreshDungeon)
  }
  document.title = '作战准备'
  openLobby()
  if (params.has('lan') && !window.trainingAsset) {
    history.replaceState(null, '', '/demo.html')
    $('lanOpen').click()
  }
}
