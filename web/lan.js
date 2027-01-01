import { models, maps, settings, dungeonPlan } from './settings.mjs'
import { modelLabel } from './labels.js'

const $ = (id) => document.getElementById(id)
const ui = $('lan')
const modes = {
  dungeon: 'PVE · 三人副本',
  ffa: 'PVP · 单挑 / 混战',
  '2v2': 'PVP · 2v2',
  '3v3': 'PVP · 3v3',
}
const version = 1
const title = (model) => modelLabel(model).split(' / ').at(-1)
const hint = '好友须连接同一 Tailscale 网络或局域网。只把邀请发给可信的队友。'
const status = (text) => ($('lanStatus').textContent = text)
let socket, timer, host, self, list, map, mode, config, invite
export let room = null

function send(packet, to = 0) {
  if (socket?.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount > 65536 && ['frame', 'pose'].includes(packet.type)) return
  socket.send((host ? to + ' ' : '') + JSON.stringify(packet))
}
function close() {
  clearInterval(timer)
  socket?.close()
  socket = null
  $('lanRoom').hidden = true
  $('lanConnect').hidden = false
  $('lanCreate').disabled = $('lanJoin').disabled = false
}
function fail(reason) {
  close()
  if (!room) return status(reason)
  room.closed = true
  document.exitPointerLock?.()
  $('lanRoom').hidden = $('lanConnect').hidden = true
  $('lanTitle').textContent = '已断开'
  status(reason)
  if (!ui.open) ui.showModal()
}
function leave() {
  close()
  if (room) return location.reload()
  ui.close()
}
ui.oncancel = (event) => {
  event.preventDefault()
  leave()
}
$('lanBack').onclick = leave
$('lanCopy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(invite)
    status('已复制 · 发送给队友后等待加入')
  } catch {
    $('lanAddress').select()
    status('按 Ctrl+C 复制邀请')
  }
}
function capacity() {
  return mode === 'dungeon' ? 3 : mode === 'ffa' ? 6 : 2 * Number(mode[0])
}
function lineup() {
  // Stable seat numbers, even for duplicate models. Join order alternates teams.
  const size = mode === 'ffa' ? list.length : capacity()
  return Array.from({ length: size }, (_, i) => {
    const index = mode === '2v2' || mode === '3v3'
      ? (i % (size / 2)) * 2 + Number(i >= size / 2)
      : i
    return list[index] ?? { id: null, model: models[(index + 2) % models.length] }
  })
}
function render() {
  $('lanConnect').hidden = true
  $('lanRoom').hidden = false
  $('lanShare').hidden = !host
  $('lanAddress').value = invite
  $('lanMode').value = mode
  $('lanMode').disabled = !host
  $('lanMap').value = map
  $('lanMap').disabled = !host || mode === 'dungeon'
  const mine = list.find((p) => p.id === self)
  $('lanModel').value = mine.model
  const seats = lineup()
  $('lanSeats').replaceChildren(...seats.map(({ id, model, ready }, i) => {
    const card = document.createElement('div')
    const label = document.createElement('small')
    const text = document.createElement('b')
    const side = mode === '2v2' || mode === '3v3' ? (i < seats.length / 2 ? '甲队 ' : '乙队 ') : ''
    card.classList.toggle('mine', id === self)
    label.textContent = side + (id === null ? 'AI 补位' :
      (id === self ? '我 · ' : '') + (id === 0 ? '房主' : ready ? '已准备' : '待准备'))
    text.textContent = 'P' + (i + 1) + '  ' + title(model)
    card.append(label, text)
    return card
  }))
  $('lanSummary').textContent = list.length + ' / ' + capacity() + ' 人 · ' +
    (mode === 'ffa' ? '仅真人参战' : mode === 'dungeon' ? '空位由 AI 补齐' : '按加入顺序交替分队')
  $('lanAction').textContent = host ? '开始作战　›' : mine.ready ? '取消准备' : '准备'
  $('lanAction').disabled = host && (list.length < 2 || list.some((p) => !p.ready))
  status(host && list.length < 2 ? '等待队友加入 · 至少需要 2 名真人' :
    '本局使用房主的战斗配置 · 按住 Q 原速瞄准，左右键均可释放')
}
function sync() {
  send({ type: 'lobby', list, mode, map })
  render()
}
function choose(model, ready) {
  if (host) {
    list[0].model = model
    sync()
  } else send({ type: 'pick', model, ready })
}
$('lanModel').onchange = (e) => choose(e.target.value, false)
$('lanMode').onchange = $('lanMap').onchange = () => {
  const old = mode
  mode = $('lanMode').value
  if (list.length > capacity()) {
    $('lanMode').value = mode = old
    return status('当前人数超过此模式上限')
  }
  map = mode === 'dungeon' ? dungeonPlan(config.dungeon).mapId : $('lanMap').value
  for (const p of list) p.ready = !p.id
  sync()
}
$('lanAction').onclick = () => {
  if (!host) return choose($('lanModel').value, !list.find((p) => p.id === self).ready)
  send({ type: 'start', config })
  launch()
}

function launch() {
  const seats = lineup()
  room = {
    host, self, seats, map, mode, config, send, fail,
    index: seats.findIndex((p) => p.id === self),
    peers: new Set(list.map((p) => p.id)),
    pending: [],
  }
  ui.close()
  $('lobby').close()
  document.body.classList.add('online')
  $('setup').textContent = host ? '解散房间' : '退出房间'
  $('setup').onclick = leave
  import('./demo.js').catch((err) => fail('加载失败 · ' + err.message))
}

function receive(id, msg) {
  if (msg === '+') {
    if (room || list.length >= capacity()) return socket.send(id + ' !')
    send({ type: 'hello', id, version }, id)
    return
  }
  if (msg === '-') {
    list = list.filter((p) => p.id !== id)
    if (!room) return sync()
    if (!room.peers.delete(id)) return
    send({ type: 'left', id })
    room.onLeave?.(id)
    return
  }
  const data = JSON.parse(msg)
  if (data.type === 'ping') return send({ type: 'pong' }, id)
  if (data.type === 'pong') return
  if (room) {
    if (!host && data.type === 'left') {
      room.peers.delete(data.id)
      room.onLeave?.(data.id)
    } else if (room.peers.has(id)) {
      if (room.receive) room.receive(id, data)
      else if (room.pending.length < 128) room.pending.push([id, data])
    }
    return
  }
  if (host) {
    if (data.type !== 'pick' || !models.includes(data.model)) return
    let entry = list.find((p) => p.id === id)
    if (!entry) {
      if (list.length >= capacity() || data.version !== version) return socket.send(id + ' !')
      list.push(entry = { id })
    }
    entry.model = data.model
    entry.ready = data.ready === true
    sync()
  } else if (data.type === 'hello') {
    if (data.version !== version) return fail('游戏版本不一致，请更新独立包')
    self = data.id
    send({ type: 'pick', model: $('lanModel').value, version })
  } else if (data.type === 'lobby') {
    if (!data.list.some((p) => p.id === self)) return
    list = data.list
    mode = data.mode
    map = data.map
    render()
  } else if (data.type === 'start' && list?.some((p) => p.id === self)) {
    config = settings(data.config)
    launch()
  }
}
function connect(creating) {
  if (socket) return
  host = creating
  const bind = $('lanBind').value
  const address = $('lanInvite').value.trim()
  if (!host) {
    const match = /^((?:\d{1,3}\.){3}\d{1,3}):8766\/[a-f0-9]{16}$/.exec(address)
    const ip = match?.[1].split('.').map(Number)
    if (!ip || ip.some((b) => b > 255) || ip.join('.') !== match[1] ||
        !(ip[0] === 10 || ip[0] === 127 || (ip[0] === 100 && ip[1] >= 64 && ip[1] <= 127) ||
          (ip[0] === 192 && ip[1] === 168) || (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31)))
      return status('请粘贴完整邀请，包括地址、端口和邀请码')
  }
  const conn = socket = new WebSocket(host ? 'ws://' + location.host + '/lan/host/' + bind :
    'ws://' + address.replace('/', '/join/'))
  list = []
  $('lanCreate').disabled = $('lanJoin').disabled = true
  status('正在连接…')
  const timeout = setTimeout(() => {
    if (socket === conn && !list.length) fail('连接超时，请检查 Tailscale 和防火墙')
  }, 10000)
  let lastMessage = performance.now()
  timer = setInterval(() => {
    if (!host && performance.now() - lastMessage > 30000)
      return fail('与房主通信超时，请检查网络并重新组队')
    if (host) send({ type: 'pong' })
    else send({ type: 'ping' })
  }, 5000)
  conn.onclose = () => {
    if (conn !== socket) return
    fail(room ? '与房主的连接已断开，请返回大厅重新组队。' :
      host ? '建房失败，请检查网卡和 TCP 8766 端口是否被占用。' :
        '无法加入，请核对邀请、房间状态、网络和房主防火墙。')
  }
  conn.onmessage = ({ data }) => {
    if (conn !== socket) return
    lastMessage = performance.now()
    const index = host ? data.indexOf(' ') : -1
    const id = host ? Number(data.slice(0, index)) : 0
    try {
      if (host && !id) {
        self = 0
        invite = bind + ':8766/' + data.slice(index + 1)
        list = [{ id: self, model: $('lanModel').value, ready: true }]
        sync()
      } else receive(id, data.slice(index + 1))
      if (list.length) clearTimeout(timeout)
    } catch (err) {
      console.error(err)
      if (host && id) socket.send(id + ' !')
      else fail('联机数据异常，请确认双方游戏版本一致')
    }
  }
}
$('lanCreate').onclick = () => connect(true)
$('lanJoin').onclick = () => connect(false)
window.addEventListener('pagehide', close)
export async function openRoom(model) {
  ui.showModal()
  status('正在读取本机网卡…')
  $('lanCreate').disabled = $('lanJoin').disabled = true
  try {
    const [addresses, saved] = await Promise.all(['/lan', '/settings'].map(async (url) => (await fetch(url)).json()))
    config = settings(saved)
    mode = 'dungeon'
    map = dungeonPlan(config.dungeon).mapId
    $('lanMode').replaceChildren(...Object.entries(modes).map(([key, text]) => new Option(text, key)))
    $('lanMap').replaceChildren(...Object.entries(maps).map(([key, text]) => new Option(text, key)))
    $('lanModel').replaceChildren(...models.map((m) => new Option(title(m), m)))
    $('lanModel').value = models.includes(model) ? model : models[0]
    $('lanBind').replaceChildren(...addresses.map((ip) => new Option(ip + (ip === '127.0.0.1'
      ? ' · 仅本机测试' : ip.startsWith('100.') ? ' · Tailscale' : ' · 局域网'), ip)))
    $('lanCreate').disabled = $('lanJoin').disabled = false
    status(addresses.length > 1 ? hint : '未发现局域网网卡，可用本机多窗口测试或加入好友的房间。')
  } catch {
    status('读取网卡或配置失败，请重启新版 server.exe')
  }
}
