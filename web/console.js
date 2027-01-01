import { estimateDps, skillConfig, hitPower } from './combat.js'
import {
  settings,
  fields,
  groups,
  aiGroups,
  models,
  dungeonGroups,
  dungeonPlan,
  maps,
} from './settings.mjs'
import { modelLabel } from './labels.js'

import { mobs, mobLabels } from './dungeon.mjs'
const $ = (s) => document.querySelector(s)
const form = $('#editor'),
  apply = $('#apply'),
  message = $('#message'),
  searchInput = $('#search'),
  searchCount = $('#searchCount'),
  pageBadge = $('#pageBadge')
const buttons = new Map()
const ids = Object.keys(fields)
const defaults = settings()
const title = (id) =>
  id === 'dungeon'
    ? '副本挑战'
    : id === 'global'
      ? '全局参数'
      : id === 'ai'
        ? '人机对战 AI'
        : modelLabel(id).split(' / ').at(-1)

const urlParams = new URL(location.href).searchParams
const requested = urlParams.get('page') ?? urlParams.get('student')
let id = ids.includes(requested) ? requested : 'global'
let saved, draft

const AI_PRESETS = {
  easy: {
    hpScale: 0.7,
    damageScale: 0.4,
    exDamageScale: 0.35,
    rpmScale: 0.58,
    bulletSpeedScale: 0.75,
    spreadDeg: 7.5,
    exSpreadDeg: 5.5,
    azusaExSpreadDeg: 3.5,
    aimLagRate: 2.5,
    reactionMin: 0.85,
    reactionMax: 1.2,
    burstMin: 2,
    burstMax: 4,
    burstRestMin: 1.4,
    burstRestMax: 2.1,
    exInitialCooldown: 11,
    exCooldownScale: 2.8,
    exCooldownMin: 14,
    moveSpeedScale: 0.6,
    kneelChance: 20,
    laserDodgeChance: 30,
  },
  default: defaults.ai,
  standard: {
    hpScale: 1.0,
    damageScale: 0.75,
    exDamageScale: 0.7,
    rpmScale: 0.85,
    bulletSpeedScale: 0.95,
    spreadDeg: 3.6,
    exSpreadDeg: 2.8,
    azusaExSpreadDeg: 1.4,
    aimLagRate: 5.0,
    reactionMin: 0.35,
    reactionMax: 0.55,
    burstMin: 4,
    burstMax: 6,
    burstRestMin: 0.75,
    burstRestMax: 1.25,
    exInitialCooldown: 5.5,
    exCooldownScale: 1.7,
    exCooldownMin: 8,
    moveSpeedScale: 0.84,
    kneelChance: 30,
    laserDodgeChance: 65,
  },
  challenge: {
    hpScale: 1.2,
    damageScale: 0.95,
    exDamageScale: 0.9,
    rpmScale: 1.0,
    bulletSpeedScale: 1.1,
    spreadDeg: 2.0,
    exSpreadDeg: 1.6,
    azusaExSpreadDeg: 0.8,
    aimLagRate: 7.5,
    reactionMin: 0.2,
    reactionMax: 0.35,
    burstMin: 5,
    burstMax: 8,
    burstRestMin: 0.45,
    burstRestMax: 0.85,
    exInitialCooldown: 4.0,
    exCooldownScale: 1.25,
    exCooldownMin: 6,
    moveSpeedScale: 0.96,
    kneelChance: 35,
    laserDodgeChance: 85,
  },
}

const CHAR_WEAPON_KEYS = ['capacity', 'rpm', 'power', 'speed', 'hp', 'defense', 'bonus', 'reload']
const CHAR_AIM_KEYS = ['hipSpread', 'aimZoom', 'shotRange', 'pellets', 'pelletAngle']
const CHAR_BURST_KEYS = ['burstSize', 'burstPause']
const CHAR_KIT_KEYS = ['heal', 'healCooldown']

function pick(source, keys) {
  const out = {}
  for (const k of keys) if (source[k] !== undefined) out[k] = source[k]
  return out
}

function status(text, error = false) {
  message.textContent = text
  message.classList.toggle('error', error)
}

function changedCountFor(model) {
  return Object.keys(fields[model]).filter((k) => draft[model][k] !== saved[model][k]).length
}

// Both console pages edit the same saved ai.roundLimit.
function sharedChanges(page) {
  return Number(page === 'global' && draft.ai.roundLimit !== saved.ai.roundLimit)
}

function count() {
  let total = 0
  for (const model of ids) {
    const n = changedCountFor(model)
    total += n
    const button = buttons.get(model)
    button.setAttribute('aria-current', model === id)
    button.querySelector('em').textContent =
      (n || sharedChanges(model) ? '●  ' : '') +
      (!models.includes(model)
        ? ''
        : Number.isFinite(draft[model].capacity)
          ? draft[model].capacity
          : '—')
  }
  const pageChanged = changedCountFor(id) + sharedChanges(id)
  const totalFields = Object.keys(fields[id]).length + Number(id === 'global')
  pageBadge.textContent = pageChanged
    ? totalFields + ' 项 · ' + pageChanged + ' 项未保存'
    : totalFields + ' 项参数'
  pageBadge.classList.toggle('changed', pageChanged > 0)
  $('#revert').disabled = total === 0
  return total
}

function showDps() {
  const panel = $('#dps')
  panel.hidden = !models.includes(id)
  if (panel.hidden) return
  const body = panel.querySelector('tbody')
  const note = panel.querySelector('p')
  body.replaceChildren()
  try {
    settings({ global: draft.global, [id]: draft[id] })
  } catch (error) {
    note.textContent = error.message
    return
  }
  for (const row of estimateDps(id, draft[id], draft.global)) {
    const tr = body.insertRow()
    for (const value of [
      row.label,
      row.hit,
      row.burst.toFixed(1),
      row.cycle.toFixed(2),
      row.sustained.toFixed(1),
    ])
      tr.insertCell().textContent = value
  }
  const burstActive = draft[id].burstSize > 0 && draft[id].burstPause > 60 / draft[id].rpm
  const pauses = burstActive
    ? Math.max(0, Math.ceil(draft[id].capacity / draft[id].burstSize) - 1)
    : 0
  note.textContent =
    '目标防御 ' +
    draft.global.targetDef +
    ' · 假设全部命中且目标生命无限。持续 DPS 计入举枪与换弹' +
    (pauses
      ? '及连射停顿（每 ' +
        draft[id].burstSize +
        ' 发停 ' +
        draft[id].burstPause +
        ' 秒，每匣 ' +
        pauses +
        ' 次）'
      : '') +
    '，不含 EX。' +
    (id === 'Hoshino (Battle)'
      ? '霰弹按整发均分伤害，每颗单独取整。01 形态计入换弹时的 8 发手枪弹。'
      : '')
}

function showAiPreview() {
  const panel = $('#aiPreview')
  panel.hidden = id !== 'ai'
  if (panel.hidden) return
  const body = panel.querySelector('tbody')
  const note = panel.querySelector('p')
  body.replaceChildren()
  try {
    settings(draft)
  } catch (error) {
    note.textContent = error.message
    return
  }
  const ai = draft.ai
  const armor = draft.global.armor
  const refDef = draft.Saori.defense
  const refHp = draft.Saori.hp
  for (const model of models) {
    const label = title(model) + ' (AI)'
    const ch = draft[model]
    const maxHp = Math.max(1, Math.round(ch.hp * ai.hpScale))
    const rawHit = Math.round(ch.power * ai.damageScale)
    const hit = hitPower(rawHit, 0, refDef, armor, ch.pellets)
    const rawEx = Math.round((ch.exPower ?? 0) * ai.exDamageScale)
    const pen = model === 'Azusa' ? ch.penetration / 100 : 0
    const exHit = hitPower(rawEx, 0, refDef * (1 - pen), armor, ch.pellets)
    const effRpm = ch.rpm * ai.rpmScale
    const exCd = Math.max(ai.exCooldownMin, ch.cooldown * ai.exCooldownScale)
    const burstDps = (hit * effRpm) / 60
    const tr = body.insertRow()
    for (const val of [
      label,
      maxHp,
      hit,
      Math.round(effRpm) + ' RPM',
      ch.shieldPoints !== undefined
        ? '护甲 ' +
          Math.round(ch.shieldPoints * ai.exArmorScale) +
          ' / 减防 ' +
          ch.defenseDown +
          '%'
        : ch.blastRadius
          ? exHit +
            ' + ' +
            Math.round((Math.round(ch.blastPower * ai.exDamageScale) * armor) / (armor + refDef))
          : ch.dashDuration
            ? '01 · ' + exHit
            : exHit,
      exCd.toFixed(1) +
        's' +
        (ch.dashDuration
          ? ' / ' +
            Math.max(ai.exCooldownMin, ch.dashCooldown * ai.exCooldownScale).toFixed(1) +
            's'
          : ''),
      burstDps.toFixed(1),
    ])
      tr.insertCell().textContent = val
  }
  note.textContent =
    '按参考玩家（生命 ' +
    refHp +
    ' · 防御 ' +
    refDef +
    '）计算理论单发伤害与爆发 DPS（未计散布未命中与点射停顿，实际压制力更低）。未花显示直击与爆炸，星野冷却按 01 / 02 排列。各角色页可调整 EX 基础参数。'
}

function getPanels(pageId) {
  if (pageId === 'global') return { 对局规则: { roundLimit: fields.ai.roundLimit }, ...groups }
  if (pageId === 'ai') return aiGroups
  if (pageId === 'dungeon') return dungeonGroups
  const defs = fields[pageId]
  const used = new Set([
    ...CHAR_WEAPON_KEYS,
    ...CHAR_AIM_KEYS,
    ...CHAR_BURST_KEYS,
    ...CHAR_KIT_KEYS,
  ])
  const forms = [
    'pistol',
    'pistolSpeed',
    'arc',
    'shieldReduction',
    'shiftShieldReduction',
    'switchSpeed',
  ]
  const battle = pageId === 'Hoshino (Battle)'
  if (battle) forms.forEach((key) => used.add(key))
  const extra = Object.fromEntries(Object.entries(defs).filter(([k]) => !used.has(k)))
  return {
    武器与属性: pick(defs, CHAR_WEAPON_KEYS),
    腰射与瞄准: pick(defs, CHAR_AIM_KEYS),
    治疗包: pick(defs, CHAR_KIT_KEYS),
    连射节奏: pick(defs, CHAR_BURST_KEYS),
    ...(battle ? { 双形态: pick(defs, forms) } : {}),
    'EX 技能': extra,
  }
}

function render() {
  showDps()
  showAiPreview()
  $('h2').textContent = title(id)
  $('#fields').replaceChildren()
  const query = searchInput.value.trim().toLowerCase()
  const panels = getPanels(id)
  const previewPanel = $('#dungeonPreview')
  previewPanel.hidden = id !== 'dungeon'
  const previews = []
  if (id === 'dungeon') {
    const update = () => {
      const summary = $('#dungeonSummary')
      const list = $('#waveList')
      list.replaceChildren()
      try {
        const d = settings({ dungeon: draft.dungeon }).dungeon
        const plan = dungeonPlan(d)
        summary.textContent = [
          maps[plan.mapId],
          plan.waves.length + ' 波',
          d.timeLimit ? d.timeLimit + ' 秒' : '不限时',
          '休整 ' + d.restSeconds + ' 秒',
        ].join('　·　')
        for (const [i, wave] of plan.waves.entries()) {
          const row = document.createElement('div')
          const label = document.createElement('b')
          label.textContent = i === d.waveCount ? 'BOSS' : '第 ' + (i + 1) + ' 波'
          const names = wave.map((m) =>
            mobs.includes(m) ? mobLabels[mobs.indexOf(m)].replace(' · ', ' ') : title(m),
          )
          row.append(label, names.join('　/　'))
          list.append(row)
        }
      } catch (e) {
        summary.textContent = e.message
      }
    }
    previews.push(update)
    update()
  }
  let shownFields = 0
  let totalFields = 0

  for (const [heading, defs] of Object.entries(panels)) {
    const entries = Object.entries(defs)
    totalFields += entries.length
    const matched = query
      ? entries.filter(
          ([key, [label]]) =>
            label.toLowerCase().includes(query) ||
            key.toLowerCase().includes(query) ||
            heading.toLowerCase().includes(query) ||
            (key === 'roundLimit' && '对战时限 对局时长 回合时间'.includes(query)),
        )
      : entries
    if (query && !matched.length) continue
    shownFields += matched.length

    const section = document.createElement('section')
    if (id === 'dungeon') section.id = 'group-' + Object.keys(dungeonGroups).indexOf(heading)
    section.innerHTML = '<h3><span></span><small></small></h3><div class="grid"></div>'
    section.querySelector('h3 span').textContent = heading
    section.querySelector('h3 small').textContent = matched.length + ' 项'
    const grid = section.querySelector('.grid')

    function preview() {
      if (defs.exAnimSpeed) {
        const ch = draft[id]
        if (ch.shieldPoints !== undefined) {
          note.textContent = 'Exs · 释放时获得护甲，准星命中的目标降低防御，无弹药消耗。'
          return
        }
        if (ch.laserRadius !== undefined) {
          const delay = (ch.laserDelay / draft.global.animationSpeed).toFixed(2)
          const duration = (ch.laserDuration / draft.global.animationSpeed).toFixed(2)
          const interval = (ch.laserInterval / draft.global.animationSpeed).toFixed(2)
          note.textContent =
            'Exs02_01 · 确认时锁定地面，' +
            delay +
            ' 秒后对半径 ' +
            ch.laserRadius +
            ' 米内的敌人每 ' +
            interval +
            ' 秒造成一次激光伤害，持续 ' +
            duration +
            ' 秒，期间可自由移动。'
          return
        }
        const rate = ch.exFireRate * draft.global.animationSpeed
        if (!(rate > 0 && ch.exAnimSpeed > 0)) {
          note.textContent = '请填写有效的 EX 倍率'
          return
        }
        const clip = ch.dashDuration
          ? '01_Exs / 02_Exs'
          : id === 'Neru (School Uniform)'
            ? 'Exs02'
            : id === 'Rio (Battle)'
              ? 'Public01 · 召唤日鞠 SM033201 散射后撤退'
              : 'Exs'
        if (
          ch.exCount !== undefined &&
          (!Number.isInteger(ch.exCount) || ch.exCount < 1 || ch.exCount > 600)
        ) {
          note.textContent = '请填写有效的弹幕发数'
          return
        }
        const { ex, summon, exInterval } = skillConfig(id, ch)
        const last = ex.at(-1)[0]
        const seconds = (t) => (t / rate).toFixed(3) + ' 秒'
        if (summon) {
          const total = last / rate + ch.retreatDuration / draft.global.animationSpeed
          note.textContent =
            clip +
            '。莉音在 ' +
            seconds(ch.time1) +
            ' 后恢复行动，日鞠锁定此时的瞄准区域，独立散射 ' +
            seconds(ch.sweepDuration) +
            '，共 ' +
            ex.length +
            ' 发，间隔 ' +
            seconds(exInterval) +
            '。含登场和撤离，日鞠共在场 ' +
            total.toFixed(2) +
            ' 秒。'
          return
        }
        note.textContent =
          clip +
          ' · ' +
          ex.length +
          ' 发 ' +
          (ch.pistolStart
            ? '（霰弹 3 × ' + ch.pellets + ' 颗 + 手枪 5 发）'
            : ch.pairStart
              ? '（右 12 + 左 12 + 双枪 20 轮）'
              : ch.blastRadius
                ? '（末发引爆）'
                : '') +
          '　' +
          (ch.until
            ? '发射窗口 ' +
              seconds(ch.time1) +
              ' 至 ' +
              seconds(ch.until) +
              '，窗口内按射击倍率播放，之后按动画倍率播放。'
            : '起射 ' +
              seconds(ch.time1) +
              (last > ch.time1 ? '　末发 ' + seconds(last) : '') +
              (ch.exInterval ? '　间隔 ' + seconds(ch.exInterval) : '') +
              '。射击速度影响起射和连射，不改变弹速。') +
          (ch.dashDuration ? ' 02 冲刺随 02 动画调速。' : '')
      } else if (defs.animationSpeed) {
        const { animationSpeed, raise, lower, stop } = draft.global
        const seconds = (t) => (t / animationSpeed).toFixed(2) + ' 秒'
        note.textContent =
          animationSpeed > 0 && [raise, lower, stop].every(Number.isFinite)
            ? '倍率生效后　举枪 ' +
              seconds(raise) +
              '　收枪 ' +
              seconds(lower) +
              '　急停 ' +
              seconds(stop)
            : '请填写有效的动作时间与倍率'
      } else if (defs.burstSize) {
        const { rpm, capacity, burstSize, burstPause } = draft[id]
        if (![rpm, capacity, burstSize, burstPause].every(Number.isFinite) || rpm <= 0) {
          note.textContent = '请填写有效的射速与连射参数'
          return
        }
        const interval = 60 / rpm
        if (!burstSize) {
          note.textContent =
            '当前为均匀连射 · 每发间隔 ' +
            interval.toFixed(2) +
            ' 秒（设为大于 0 启用「连射停顿」）'
          return
        }
        const pause = Math.max(interval, burstPause)
        const pauses = Math.max(0, Math.ceil(capacity / burstSize) - 1)
        note.textContent =
          '每连射 ' +
          burstSize +
          ' 发，停顿 ' +
          pause.toFixed(2) +
          ' 秒（单发间隔 ' +
          interval.toFixed(2) +
          ' 秒 · 每匣触发 ' +
          pauses +
          ' 次停顿' +
          (burstPause < interval ? ' · 停顿不低于单发间隔' : '') +
          '）'
      }
    }

    const note = document.createElement('p')
    if (defs.animationSpeed || defs.burstSize || defs.exAnimSpeed) {
      note.className = 'note'
      note.style.marginTop = '16px'
      section.append(note)
      previews.push(preview)
      preview()
    }

    if (!entries.length) grid.textContent = '该角色暂未开放 EX 技能。'
    for (const [key, [label, initial, min, max, step = 0.01]] of matched) {
      const owner = key === 'roundLimit' ? 'ai' : id
      const box = document.createElement('label')
      box.className = 'field'
      const head = document.createElement('div')
      head.className = 'field-head'
      const text = document.createElement('span')
      text.textContent = label
      const resetBtn = document.createElement('button')
      resetBtn.type = 'button'
      resetBtn.className = 'field-reset'
      resetBtn.textContent = '↺'
      resetBtn.title = '恢复此项默认值 (' + initial + ')'
      head.append(text, resetBtn)

      const options = defs[key][5]
      const toggle = key === 'aimAssist' || !!options
      const input = document.createElement(toggle ? 'select' : 'input')
      if (toggle) {
        input.name = key
        if (options)
          options.forEach((option, i) =>
            input.add(new Option(key === 'boss' ? title(option) : option, String(i))),
          )
        else {
          input.add(new Option('禁用', '0'))
          input.add(new Option('开启', '1'))
        }
        input.value = draft[owner][key]
        resetBtn.title = '恢复默认 · ' + input.options[initial].textContent
      } else
        Object.assign(input, {
          type: 'number',
          name: key,
          required: true,
          min,
          max,
          step,
          value: draft[owner][key] ?? '',
          title: '默认 ' + initial + '，范围 ' + min + ' 至 ' + max,
        })

      const useSlider = !toggle && (max - min) / step <= 10000 && max - min > 0
      let slider = null
      if (useSlider) {
        slider = document.createElement('input')
        Object.assign(slider, {
          type: 'range',
          min,
          max,
          step,
          value: Number.isFinite(draft[owner][key]) ? draft[owner][key] : initial,
        })
        slider.setAttribute('aria-label', label + ' 滑块')
      }

      const meta = document.createElement('span')
      meta.className = 'meta'
      meta.textContent = toggle
        ? options
          ? '默认 ' + input.options[initial].textContent
          : '对局中按 T 切换，按住右键跟踪，左键开火'
        : '默认 ' + initial + ' · 范围 ' + min + '–' + max

      if (key === 'roundLimit') meta.textContent += ' 秒 · 副本单独设置，训练场不限时'

      function syncChanged() {
        const isChanged = draft[owner][key] !== saved[owner][key]
        const isNotDefault = draft[owner][key] !== initial
        input.classList.toggle('changed', isChanged)
        box.classList.toggle('is-changed', isChanged)
        resetBtn.hidden = !isNotDefault
        if (slider && Number.isFinite(draft[owner][key])) slider.value = draft[owner][key]
      }

      function applyValue(val) {
        draft[owner][key] = val
        input.value = Number.isFinite(val) ? String(val) : ''
        syncChanged()
        showDps()
        showAiPreview()
        for (const fn of previews) fn()
        const n = count()
        status(n ? n + ' 项修改待保存' : '与已保存配置一致')
      }

      input.oninput = () => {
        draft[owner][key] = toggle ? Number(input.value) : input.valueAsNumber
        syncChanged()
        showDps()
        showAiPreview()
        for (const fn of previews) fn()
        const n = count()
        status(n ? n + ' 项修改待保存' : '与已保存配置一致')
      }
      if (slider) {
        slider.oninput = () => applyValue(slider.valueAsNumber)
      }
      resetBtn.onclick = (e) => {
        e.preventDefault()
        applyValue(initial)
      }

      syncChanged()
      box.append(head, input)
      if (slider) box.append(slider)
      box.append(meta)
      grid.append(box)
    }
    $('#fields').append(section)
  }

  if (query && !shownFields) {
    const empty = document.createElement('section')
    empty.className = 'empty'
    empty.textContent = '未找到匹配「' + searchInput.value.trim() + '」的参数。'
    $('#fields').append(empty)
  }
  searchCount.textContent = query ? '显示 ' + shownFields + ' / ' + totalFields + ' 项' : ''
  count()
}

async function request(options) {
  const r = await fetch('/settings', options)
  const data = await r.json()
  if (!r.ok) throw Error(data.error)
  return data
}

searchInput.oninput = render
const jump = $('#dungeonJump')
Object.keys(dungeonGroups).forEach((label, i) => jump.add(new Option(label, i)))
jump.onchange = () => {
  const section = 'group-' + jump.value
  searchInput.value = ''
  render()
  document.getElementById(section)?.scrollIntoView()
  jump.value = ''
}

$('#restore').onclick = () => {
  if (!draft) return
  draft[id] = settings()[id]
  if (id === 'global') draft.ai.roundLimit = defaults.ai.roundLimit
  render()
  const n = count()
  status(n ? n + ' 项修改待保存' : '已恢复本页默认（与已保存配置一致）')
}

$('#revert').onclick = () => {
  if (!draft) return
  draft = structuredClone(saved)
  render()
  status('已撤销全部未保存修改')
}

$('#restoreAll').onclick = () => {
  if (!draft) return
  draft = settings()
  render()
  const n = count()
  status(n ? '已载入全部默认值 · ' + n + ' 项待保存' : '已为全部默认值')
}

$('#export').onclick = () => {
  if (!draft) return
  try {
    const validated = settings(draft)
    const blob = new Blob([JSON.stringify(validated, null, 2) + '\n'], {
      type: 'application/json',
    })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'training-settings.json'
    a.click()
    URL.revokeObjectURL(a.href)
    status('已导出 JSON 配置文件')
  } catch (error) {
    status(error.message, true)
  }
}

$('#import').onclick = () => $('#importFile').click()
$('#importFile').onchange = async (e) => {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  try {
    const parsed = JSON.parse(await file.text())
    draft = settings(parsed)
    render()
    const n = count()
    status(n ? '已导入配置 · ' + n + ' 项修改待保存（请点击 Apply）' : '导入的配置与当前一致')
  } catch (error) {
    status('导入失败：' + error.message, true)
  }
}

for (const btn of document.querySelectorAll('[data-preset]')) {
  btn.onclick = () => {
    const preset = AI_PRESETS[btn.dataset.preset]
    if (!preset || !draft) return
    draft.ai = { ...draft.ai, ...preset }
    render()
    const n = count()
    status('已应用「' + btn.textContent + '」预设 · ' + n + ' 项修改待保存')
  }
}

form.onsubmit = async (e) => {
  e.preventDefault()
  apply.disabled = true
  form.inert = true
  $('nav').inert = true
  try {
    for (const model of ids) {
      try {
        settings({ [model]: draft[model] })
      } catch (error) {
        id = model
        searchInput.value = ''
        render()
        throw error
      }
    }
    saved = await request({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    })
    render()
    const channel = new BroadcastChannel('training')
    channel.postMessage('apply')
    channel.close()
    status('已保存 · 训练场配置已更新')
  } catch (error) {
    status(error.message, true)
  } finally {
    apply.disabled = false
    form.inert = false
    $('nav').inert = false
  }
}

try {
  saved = settings(await request())
  draft = structuredClone(saved)
  ids.forEach((model, i) => {
    if (model === models[0]) $('nav').insertAdjacentHTML('beforeend', '<p>角色　/　弹匣</p>')
    const button = document.createElement('button')
    button.dataset.id = model
    button.innerHTML = '<b>' + String(i).padStart(2, '0') + '</b>' + title(model) + '<em></em>'
    button.onclick = () => {
      id = model
      searchInput.value = ''
      render()
      window.scrollTo(0, 0)
    }
    buttons.set(model, button)
    $('nav').append(button)
  })
  render()
  apply.disabled = false
  status('已加载本机配置')
} catch (error) {
  status(error.message, true)
}

const runBalanceBtn = $('#runBalance')
const openReportLink = $('#openReport')
let balanceTimer = null

async function pollBalanceStatus(openOnFinish = false) {
  try {
    const r = await fetch('/balance-status')
    if (!r.ok) return
    const info = await r.json()
    openReportLink.hidden = !info.hasReport
    if (info.running) {
      runBalanceBtn.disabled = true
      runBalanceBtn.textContent = '测试运行中…'
      status('正在运行 10×10 平衡性与 DPS 测试（默认 4 进程，约 20–25 秒）…')
      clearTimeout(balanceTimer)
      balanceTimer = setTimeout(() => pollBalanceStatus(openOnFinish), 1200)
      return
    }
    runBalanceBtn.disabled = false
    runBalanceBtn.textContent = '平衡性测试'
    clearTimeout(balanceTimer)
    balanceTimer = null
    if (openOnFinish) {
      if (info.ok) {
        status('平衡性测试完成（耗时 ' + info.elapsed.toFixed(1) + 's）· 已生成 HTML 报告')
        window.open('/balance-report?t=' + Date.now(), '_blank', 'noopener')
      } else {
        status('测试失败：' + (info.error || '未知错误'), true)
      }
    }
  } catch {
    runBalanceBtn.disabled = false
    runBalanceBtn.textContent = '平衡性测试'
  }
}

runBalanceBtn.onclick = async () => {
  if (
    draft &&
    count() > 0 &&
    !confirm(
      '检测到当前有未保存的数值修改。\n将按“已保存配置”运行测试；若想测试当前修改，请先点击取消并按 Apply。\n\n是否继续按已保存配置运行？',
    )
  ) {
    return
  }
  runBalanceBtn.disabled = true
  runBalanceBtn.textContent = '启动中…'
  status('正在启动自动化平衡性测试…')
  try {
    const r = await fetch('/run-balance', { method: 'POST' })
    const data = await r.json()
    if (!r.ok) throw Error(data.error || '启动失败')
    pollBalanceStatus(true)
  } catch (error) {
    runBalanceBtn.disabled = false
    runBalanceBtn.textContent = '平衡性测试'
    status('测试启动失败：' + error.message, true)
  }
}

pollBalanceStatus(false)

window.addEventListener('beforeunload', (event) => {
  if (draft && count()) {
    event.preventDefault()
    event.returnValue = true
  }
})
