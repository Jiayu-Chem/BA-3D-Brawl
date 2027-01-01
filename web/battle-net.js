import * as T from 'three'
import { protect } from './combat.js'

// Canonical order is the host's formation, independent of who has the local camera.
export function formation(room, waves) {
  const team = room.mode === '2v2' || room.mode === '3v3' ? Number(room.mode[0]) : 0
  const seats = room.seats.map((p, i) => ({ ...p, i }))
  const own = team ? Math.floor(room.index / team) : 0
  const others = seats.filter((s) => s.i !== room.index)
  if (team && own) others.push(...others.splice(0, team))
  if (room.mode === 'dungeon')
    for (const model of waves.flat()) others.push({ model, id: null, i: others.length + 1 })
  return others
}

const vec = (a) => Array.isArray(a) && a.length === 3 && a.every((v) => Number.isFinite(v) && Math.abs(v) < 500)
const pack = (v) => v.toArray().map((n) => Math.round(n * 1000) / 1000)
const attributes = ['hp', 'armorPoints', 'armorMax', 'armorTime', 'weaken', 'weakenTime',
  'healing', 'medkitCooldown', 'buffTime']

export function networkBattle(room, world) {
  const { host, send, seats, peers, self } = room
  const { human, actors, fighters, bullets, rules } = world
  const lookup = new Map(actors.map((f) => [f.unit, f.index]))
  const ready = new Set()
  let running = false, round = 0, nextSync = 0, ended = false
  const pose = (f) => ({
    p: host ? pack(f.group.position) : f.group.position.toArray(), y: f.group.rotation.y, a: f.pose(),
  })
  function snapshot(type = 'frame', final) {
    const state = fighters.map((f) => {
      const { unit: u } = f
      return {
        i: f.index, ...pose(f), values: attributes.map((key) => u[key]),
        stats: u.stats, wins: f.wins,
        laser: u.laser?.placed ? [u.laser.castId, pack(u.laser.center), u.laser.clock] : null,
        support: u.support?.state(),
      }
    })
    send({ type, round, state, ...world.clock(), final })
  }
  function applyFrame(data, initial) {
    world.clock(data)
    for (const s of data.state) {
      const f = actors[s.i], u = f.unit
      if (initial) {
        f.group.position.fromArray(s.p)
        f.group.rotation.y = s.y
        if (f === human) world.face(s.y)
      }
      if (f === human && s.stats.dealt > u.stats.dealt)
        world.hit(s.stats.dealt - u.stats.dealt)
      attributes.forEach((k, i) => { u[k] = s.values[i] })
      u.stats = s.stats
      f.wins = s.wins
      if (f !== human && u.hp) {
        f.follow(s.p, s.y, s.a, initial)
        if (s.laser && f.lastCast !== s.laser[0]) {
          f.lastCast = s.laser[0]
          u.laser.place(new T.Vector3(...s.laser[1]))
          u.laser.step(s.laser[2])
        }
        if (s.support) u.support.mirror(s.support)
      }
    }
    world.deaths()
    if (data.final) {
      running = false
      ended = true
      world.finish(data.final)
    }
  }

  // Every browser loads its own GLBs and captures the mouse before the first tick.
  // Pausing freezes all participants, including AI and EX clocks.
  function gate() {
    const all = [...peers].every((id) => ready.has(id))
    if (!all) {
      running = false
      send({ type: 'wait', count: ready.size })
      world.wait(ready.size)
      return
    }
    if (!running) {
      if (ended) {
        round++
        ended = false
        world.reset()
      }
      running = true
      // Include spawn positions in the reliable start packet. Otherwise a guest
      // could send its temporary loading position before seeing the first frame.
      snapshot('go')
      world.wait(null)
    }
  }
  function focus(value) {
    if (!host) {
      send({ type: 'focus', value })
      if (!value) running = false
      else world.wait(0)
      return
    }
    if (value) ready.add(self)
    else ready.delete(self)
    gate()
  }
  function leave(id) {
    ready.delete(id)
    const f = actors.find((a) => a.peer === id)
    if (!f) return
    world.left(f)
    if (host) gate()
  }
  function tick(now) {
    if (!running || now < nextSync) return
    nextSync = now + (host ? 50 : 33)
    if (host) snapshot()
    else if (human.unit.hp) send({ type: 'pose', round, ...pose(human), moving: world.moving() })
  }
  function launch(start, axis, opts, phase) {
    if (!running) return
    const { ex, pistol, bonus, pellets, blast } = opts
    send({
      type: 'shot', round, i: lookup.get(opts.shooter), p: pack(start), dir: axis.toArray(),
      ex: !!ex, pistol: !!pistol, bonus: !!bonus, shell: !!pellets, blast: !!blast, phase,
      speed: host ? opts.speed : undefined,
    })
  }
  // Clients supply muzzle/aim and action events. Damage, projectile properties,
  // collision, friendly fire and all health changes resolve on the hosting browser.
  function shoot(f, packet) {
    if (!f || f === human || !f.unit.hp || !vec(packet.p) || !vec(packet.dir)) return
    const cfg = f.config, ex = !!packet.ex, pistol = cfg.battle && !!packet.pistol
    const start = new T.Vector3(...packet.p)
    if (host && start.distanceTo(f.group.position) > (cfg.summon ? 15 : 6)) return
    const power = ex ? (pistol ? cfg.exPistolPower : cfg.exPower) : (pistol ? cfg.pistol : cfg.power)
    const speed = ex ? cfg.exSpeed : pistol ? cfg.pistolSpeed ?? cfg.speed : cfg.speed
    if (!Number.isFinite(power) || !Number.isFinite(speed) || !Number.isFinite(packet.phase)) return
    bullets.fireEnemy(start, new T.Vector3(...packet.dir), {
      replay: !host, shooter: f.unit, model: f.model, ex, power, pistol,
      maxRange: ex ? rules.range : cfg.shotRange,
      speed: host ? speed : packet.speed ?? speed,
      bonus: !ex && packet.bonus ? (cfg.bonus || 0) / 100 : 0,
      piercing: ex && cfg.piercing,
      penetration: ex && cfg.piercing ? cfg.penetration / 100 : 0,
      pellets: packet.shell && !pistol ? cfg.pellets : undefined,
      pelletAngle: ex ? cfg.exPelletAngle : cfg.pelletAngle,
      phase: packet.phase,
      blast: ex && packet.blast && cfg.blastRadius ? cfg : null,
    })
  }
  function cast(victim, point, dash, yaw) {
    if (!host) send({ type: 'cast', round, victim: lookup.get(victim), point: point && pack(point), dash, yaw })
  }
  let initial = true
  function receive(id, m) {
    if (host && m.type === 'focus') {
      if (m.value) ready.add(id)
      else ready.delete(id)
      return gate()
    }
    if (!host && m.type === 'wait') {
      running = false
      return world.wait(m.count)
    }
    if (!host && m.type === 'go') {
      if (m.round !== round) {
        round = m.round
        world.reset()
        initial = true
        ended = false
      }
      applyFrame(m, initial)
      initial = false
      running = true
      return world.wait(null)
    }
    if (m.round !== round || ended) return
    if (!host) {
      if (m.type === 'frame' || m.type === 'finish') {
        applyFrame(m, false)
      } else if (m.type === 'shot') shoot(actors[m.i], m)
      return
    }
    if (!running) return
    const f = actors[seats.findIndex((s) => s.id === id)]
    if (!f?.unit.hp) return
    const cfg = f.config, u = f.unit
    if (m.type === 'pose') {
      if (!vec(m.p) || !Number.isFinite(m.y) || !Array.isArray(m.a) ||
          typeof m.a[0] !== 'string' || !Number.isFinite(m.a[1]) || !world.walkable(m.p)) return
      f.follow(m.p, m.y, m.a, true)
      if (m.moving) u.healing = 0
    } else if (m.type === 'shot') shoot(f, m)
    else if (m.type === 'kit') u.useMedkit()
    else if (m.type === 'cast') {
      if (cfg.battle && m.dash) u.buffTime = cfg.dashBuffTime
      if (u.laser && vec(m.point)) u.laser.place(new T.Vector3(...m.point))
      if (u.support && Number.isFinite(m.yaw)) u.support.start(f.group.position, m.yaw, bullets.hasCover)
      if (cfg.shieldPoints !== undefined) {
        const enemy = actors[m.victim]?.unit
        protect(u, enemy && enemy !== u && (!u.team || enemy.team !== u.team) ? enemy : null, cfg)
      }
    }
  }
  room.receive = receive
  room.onLeave = leave
  for (const seat of seats) if (seat.id !== null && !peers.has(seat.id)) leave(seat.id)
  for (const args of room.pending.splice(0)) receive(...args)
  return {
    get running() { return running },
    focus, tick, launch, cast,
    kit() { if (!host) send({ type: 'kit', round }) },
    end(winners, title, result) {
      if (!host) return
      snapshot('finish', { winners: winners.map((f) => f.index), title, result })
      running = false
      ended = true
      ready.clear()
    },
  }
}
