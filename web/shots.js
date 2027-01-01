import { unit, damage, tickStatus } from './combat.js'
import * as T from 'three'
import { load as loadEffect } from './vfx.js'
import { createLaser } from './laser.js'

// One central pellet and an evenly filled, randomly rotated cone around it.
export function pelletPattern(axis, count, angle, phase = Math.random() * 2 * Math.PI) {
  const rotation = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), axis)
  const radius = Math.tan(T.MathUtils.degToRad(angle))
  return Array.from({ length: count }, (_, i) => {
    const r = radius * Math.sqrt(i / (count - 1))
    const a = phase + i * Math.PI * (3 - Math.sqrt(5))
    return new T.Vector3(r * Math.cos(a), r * Math.sin(a), 1).normalize().applyQuaternion(rotation)
  })
}

export function applySpread(dir, deg) {
  if (!deg) return dir.clone().normalize()
  const rad = T.MathUtils.degToRad(deg)
  const angle = Math.random() * Math.PI * 2
  const radius = Math.sqrt(Math.random()) * Math.tan(rad)
  const base = dir.clone().normalize()
  const ref = Math.abs(base.y) > 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0)
  const right = new T.Vector3().crossVectors(base, ref).normalize()
  const up = new T.Vector3().crossVectors(right, base).normalize()
  return base
    .addScaledVector(right, Math.cos(angle) * radius)
    .addScaledVector(up, Math.sin(angle) * radius)
    .normalize()
}

// Arena batches contain static, non-indexed triangles baked in world space.
// Keep render batches intact and index short runs of nearby triangles for ray tests.
export function indexTerrain(surfaces) {
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  const hit = new T.Vector3()
  const chunks = []
  for (const mesh of surfaces) {
    const positions = mesh.geometry.attributes.position
    for (let start = 0; start < positions.count; start += 36) {
      const end = Math.min(start + 36, positions.count)
      const box = new T.Box3()
      for (let i = start; i < end; i++) box.expandByPoint(a.fromBufferAttribute(positions, i))
      chunks.push({ box, positions, start, end, side: mesh.material.side })
    }
  }
  function build(items) {
    if (items.length === 1) return items[0]
    const box = new T.Box3()
    for (const item of items) box.union(item.box)
    const size = box.getSize(a)
    const axis = size.x > size.z ? 'x' : 'z'
    const center = ({ box }) => box.min[axis] + box.max[axis]
    items.sort((x, y) => center(x) - center(y))
    const mid = items.length >> 1
    return { box, left: build(items.slice(0, mid)), right: build(items.slice(mid)) }
  }
  const root = chunks.length && build(chunks)
  function visit(node, ray, limit, any) {
    if (
      !node.box.containsPoint(ray.origin) &&
      (!ray.intersectBox(node.box, hit) || hit.distanceToSquared(ray.origin) > limit)
    )
      return limit
    if (node.left) {
      const nearest = visit(node.left, ray, limit, any)
      if (any && nearest < limit) return nearest
      return visit(node.right, ray, nearest, any)
    }
    const { positions, start, end, side } = node
    for (let i = start; i < end; i += 3) {
      a.fromBufferAttribute(positions, i)
      b.fromBufferAttribute(positions, i + 1)
      c.fromBufferAttribute(positions, i + 2)
      const point =
        side === T.BackSide
          ? ray.intersectTriangle(c, b, a, true, hit)
          : ray.intersectTriangle(a, b, c, side !== T.DoubleSide, hit)
      if (!point) continue
      const d = point.distanceToSquared(ray.origin)
      if (d < limit) {
        if (any) return d
        limit = d
      }
    }
    return limit
  }
  return (ray, limitSq, any = false) => (root ? visit(root, ray, limitSq, any) : limitSq)
}

export function range(scene, obstacles, student, arena, player, rules, options = {}) {
  const { duel = false, opponents = [], effect } = options
  const hostile = (source, victim) =>
    source !== victim && (!source?.team || source.team !== victim.team)
  const piercing = student.piercing
  const needPiercingVfx = Boolean(piercing || opponents.some((bot) => bot.config.piercing))
  let burst, ring
  if (needPiercingVfx) {
    Promise.all([loadEffect(21855), loadEffect(21862)])
      .then(([blast, halo]) => {
        burst = blast
        ring = halo
      })
      .catch(() => console.warn('破甲特效不可用，使用当前命中特效'))
  }
  const solids = obstacles.map(([x, z, w, d, height]) =>
    new T.Box3().setFromCenterAndSize(
      new T.Vector3(x, height / 2, z),
      new T.Vector3(w + 0.06, height, d + 0.06),
    ),
  )
  const damageText = document.querySelector('#damage')
  let lastTarget, result
  const targets = [],
    effects = []
  const sphere = new T.SphereGeometry(1, 10, 8)
  function mesh(geometry, color) {
    const o = new T.Mesh(geometry, new T.MeshBasicMaterial({ color, side: T.DoubleSide }))
    scene.add(o)
    return o
  }
  const locations = duel
    ? []
    : (arena?.targets ?? [
        [0.55, 0.78, -5.5],
        [-3, 1.44, -3],
        [3, 1.44, -4],
      ])
  const targetRadius = rules.targetRadius ?? 0.4
  for (const [x, y, z] of locations) {
    const post = mesh(new T.BoxGeometry(0.065, y - 0.36, 0.06), 0x32485f)
    post.position.set(x, (y - 0.36) / 2, z - 0.035)
    const disk = mesh(new T.CircleGeometry(targetRadius, 48), 0x233f59)
    disk.position.set(x, y, z)
    for (const [i, r] of [0.8925, 0.675, 0.4625, 0.25].entries()) {
      const ring = mesh(new T.CircleGeometry(targetRadius * r, 48), i % 2 ? 0xff6038 : 0xffffff)
      ring.position.set(x, y, z + 0.003 * (i + 1))
      disk.attach(ring)
    }
    targets.push({
      ...unit(rules.targetHp, rules.targetDef),
      disk,
      flash: 0,
      counter: 0,
      respawn: 0,
    })
  }
  const floor = new T.Plane(new T.Vector3(0, 1, 0), 0)
  const terrain = arena && indexTerrain(arena.surfaces)
  function cast(
    start,
    dir,
    { includeBots = true, sceneryOnly = false, maxRange = rules.range } = {},
  ) {
    const ray = new T.Ray(start, dir)
    let point = ray.at(maxRange, new T.Vector3()),
      hit = null
    function consider(p, obj) {
      if (!p) return
      const distanceSq = start.distanceToSquared(p)
      if (distanceSq <= maxRange ** 2 && (!hit || distanceSq < start.distanceToSquared(point))) {
        point = p
        hit = obj
      }
    }
    if (arena) {
      const limit = maxRange ** 2
      const distanceSq = terrain(ray, limit)
      if (distanceSq < limit) {
        ray.at(Math.sqrt(distanceSq), point)
        hit = true
      }
    } else {
      const ground = ray.intersectPlane(floor, new T.Vector3())
      if (ground && Math.max(Math.abs(ground.x), Math.abs(ground.z)) <= 10) consider(ground, true)
    }
    for (const box of solids)
      consider(
        box.containsPoint(start) ? start.clone() : ray.intersectBox(box, new T.Vector3()),
        true,
      )
    if (sceneryOnly) return { point, hit }
    for (const t of targets) {
      if (!t.hp) continue
      const center = t.disk.position
      const p = ray.intersectPlane(new T.Plane(new T.Vector3(0, 0, 1), -center.z), new T.Vector3())
      if (p && p.distanceTo(center) < targetRadius) consider(p, t)
    }
    if (includeBots)
      for (const opponent of opponents) {
        if (!opponent.unit.hp || !hostile(player, opponent.unit)) continue
        const box = opponent.getHitbox()
        consider(
          box.containsPoint(start) ? start.clone() : ray.intersectBox(box, new T.Vector3()),
          opponent,
        )
      }
    return { point, hit }
  }
  function aimPoint(camera, offset = 0, vertical = 0, maxRange = rules.range) {
    const direction =
      offset || vertical
        ? new T.Vector3(offset, vertical, -1).normalize().applyQuaternion(camera.quaternion)
        : camera.getWorldDirection(new T.Vector3())
    return cast(camera.position, direction, { maxRange }).point
  }
  const projected = new T.Vector3(),
    candidate = new T.Vector3(),
    direction = new T.Vector3()
  function assistTarget(camera, current, point, retarget = true, maxRange = rules.range) {
    let best = null,
      nearest = Infinity
    function consider(target) {
      if (target.unit) {
        if (!target.unit.hp || !hostile(player, target.unit)) return
        target.getHitbox().getCenter(candidate)
      } else {
        if (!target.hp) return
        candidate.copy(target.disk.position)
      }
      projected.copy(candidate).project(camera)
      if (Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1 || Math.abs(projected.z) > 1)
        return
      // Compare pixel distances, accounting for the wider horizontal field of view.
      const d = (projected.x * camera.aspect) ** 2 + projected.y ** 2
      if (d >= nearest) return
      direction.subVectors(candidate, camera.position).normalize()
      if (cast(camera.position, direction, { maxRange }).hit !== target) return
      point.copy(candidate)
      best = target
      nearest = d
    }
    // Keep an acquired lock when two enemies cross.
    if (current) consider(current)
    if (!best && retarget)
      for (const target of duel ? opponents : targets) if (target !== current) consider(target)
    return best
  }
  function aimedUnit(camera) {
    const { hit } = cast(camera.position, camera.getWorldDirection(new T.Vector3()))
    if (!hit?.disk && !hit?.unit) return null
    lastTarget = hit
    result = '防御降低'
    return hit.unit ?? hit
  }
  function hasLineOfSight(from, to, maxRange = rules.range) {
    if (duel) {
      const limit = from.distanceToSquared(to) - 0.04
      return limit <= maxRange ** 2 && (limit <= 0 || !occluded(from, to, limit))
    }
    const dir = to.clone().sub(from)
    const distSq = dir.lengthSq()
    if (distSq < 1e-6) return true
    dir.normalize()
    const { point } = cast(from, dir, { includeBots: false, maxRange })
    return from.distanceToSquared(point) >= distSq - 0.04
  }
  // Only scenery can provide cover. A shot reaching its range limit isn't a wall.
  const sight = new T.Ray()
  const impact = new T.Vector3()
  function hasCover(from, to) {
    return occluded(from, to, from.distanceToSquared(to))
  }
  function occluded(from, to, limit) {
    sight.origin.copy(from)
    sight.direction.subVectors(to, from).normalize()
    for (const box of solids)
      if (
        box.containsPoint(from) ||
        (sight.intersectBox(box, impact) && from.distanceToSquared(impact) < limit)
      )
        return true
    return !!terrain && terrain(sight, limit, true) < limit
  }
  function glow(pos, color, r, life, index, direction, template) {
    const flash = template?.clone() ?? effect(index)
    if (flash) {
      flash.position.copy(pos)
      flash.lookAt(pos.clone().addScaledVector(direction, index === 1 ? 1 : -1))
      flash.rotateZ(Math.random() * Math.PI * 2)
      if (index === 1) flash.translateZ(0.09)
      flash.scale.setScalar(0)
      scene.add(flash)
      effects.push({
        o: flash,
        shared: true,
        life,
        update(left) {
          const t = 1 - left / life
          flash.scale.setScalar(r * 4 * (1 - t ** 3) * (0.65 + 0.65 * Math.sin(t * Math.PI)))
        },
      })
      return
    }
    const o = mesh(sphere, color)
    o.position.copy(pos)
    effects.push({
      o,
      life,
      update(left) {
        o.scale.setScalar((r * left) / life)
      },
    })
  }
  // Keep the tracer visible after the projectile reaches the first collision.
  function piercingTrail(start, dir, length, speed, color, name) {
    const fade = rules.tracerFade ?? 0.36
    const life = length / speed + fade
    const trail = mesh(sphere, color)
    trail.name = name
    const core = mesh(sphere, 0xf2ffff)
    trail.add(core)
    core.scale.set(0.38, 0.38, 1)
    for (const part of [trail, core]) {
      part.material.transparent = true
      part.material.depthWrite = false
      part.material.side = T.FrontSide
    }
    core.renderOrder = 1
    trail.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), dir)
    const tracer = {
      o: trail,
      life,
      stop(distance) {
        length = distance
        this.life = fade
      },
      update(left) {
        const distance = Math.min(length, Math.max(0.16, (life - left) * speed))
        const intensity = Math.min(1, left / fade)
        const width = 0.085 * intensity
        trail.position.copy(start).addScaledVector(dir, distance / 2)
        trail.scale.set(width, width, distance / 2)
        trail.material.opacity = 0.82 * intensity
        core.material.opacity = intensity
      },
    }
    tracer.update(life)
    effects.push(tracer)
    return tracer
  }
  // Only direct hits pass through the shield. Apply the reduction before damage rounds.
  function shieldReduction(victim, dir) {
    const yaw = victim === player ? currentShieldYaw : victim.shieldYaw
    if (yaw == null) return 0
    const config = victim === player ? student : victim.config
    const incoming = Math.atan2(-dir.x, -dir.z)
    return Math.cos(incoming - yaw) >= Math.cos(T.MathUtils.degToRad(config.arc / 2))
      ? (victim.shieldReduction ?? config.shieldReduction) / 100
      : 0
  }
  let hits = 0
  function applyHit(
    hit,
    power,
    bonus = 0,
    penetration = 0,
    label = '伤害 ',
    shooter = player,
    shell = null,
  ) {
    const target = hit.unit ?? hit
    if (!target.hp) return
    const defBonus =
      (hit.isCastingEx?.() ? (rules.exDefenseBonus ?? 0) / 100 : 0) + (hit.defenseBonus ?? 0)
    const dealt = damage(target, power, bonus, penetration, rules.armor, defBonus, shooter)
    if (shooter !== player) {
      hit.onHit(dealt)
      return
    }
    lastTarget = hit
    if (shell) {
      const total = shell.get(hit) ?? { count: 0, damage: 0 }
      total.count++
      total.damage += dealt
      shell.set(hit, total)
      label = '霰弹 ×' + total.count + '　伤害 '
    }
    result =
      (bonus
        ? (student.arc ? '持盾 +' : student.laserRadius ? '架枪 +' : '蹲射 +') +
          student.bonus +
          '%　'
        : '') +
      label +
      (shell ? shell.get(hit).damage : dealt)
    if (hit.isOpponent) hit.onHit?.(dealt)
    else {
      if (!hit.hp) {
        hit.respawn = rules.respawn
        hit.counter = 0
        hit.disk.visible = false
      } else if (!hit.counter) hit.counter = rules.warning
      hit.flash = rules.hitFlash ?? 0.18
    }
    document.querySelector('#hits').textContent = ++hits
  }
  function equipLaser(shooter, config, scale = 1) {
    if (!config.laserRadius) return
    shooter.laser = createLaser(scene, arena, config, hostile(shooter, player), (point) => {
      if (options.replica) return
      const power = Math.round(config.exPower * scale)
      // Test the current horizontal positions. Height and frontal shields don't block a sky strike.
      const inside = (p) => Math.hypot(p.x - point.x, p.z - point.z) <= config.laserRadius
      for (const t of targets)
        if (inside(t.disk.position)) applyHit(t, power, 0, 0, '激光 ', shooter)
      for (const bot of opponents)
        if (hostile(shooter, bot.unit) && inside(bot.group.position))
          applyHit(bot, power, 0, 0, '激光 ', shooter)
      if (hostile(shooter, player) && player.hp && inside(currentPlayerPos))
        player.receive(power, 0, currentPlayerEx ? rules.exDefenseBonus / 100 : 0, shooter)
    })
  }
  equipLaser(player, student, 1)
  for (const bot of opponents)
    equipLaser(bot.unit, bot.config, bot.exDamageScale ?? options.exDamageScale)

  function attachTo(point, victim) {
    if (!victim) return () => point
    if (victim === player) {
      const offset = point.clone().sub(currentPlayerPos)
      return () => point.copy(currentPlayerPos).add(offset)
    }
    if (victim.group?.position) {
      const pos = victim.group.position
      const offset = point.clone().sub(pos)
      return () => point.copy(pos).add(offset)
    }
    if (victim.isOpponent && victim.getHitbox) {
      const center = victim.getHitbox().getCenter(new T.Vector3())
      const offset = point.clone().sub(center)
      return () => point.copy(victim.getHitbox().getCenter(center)).add(offset)
    }
    return () => point
  }
  function explode(point, dir, blast, shooter, victim = null) {
    const radius = blast.blastRadius
    const syncPoint = attachTo(point, victim)
    const detonate = () => {
      syncPoint()
      glow(point, 0xffad42, 0.55, 0.3, 2, dir)
      const shock = mesh(sphere, 0xffb03d)
      shock.position.copy(point)
      shock.scale.setScalar(0)
      Object.assign(shock.material, { transparent: true, depthWrite: false, side: T.FrontSide })
      effects.push({
        o: shock,
        life: 0.35,
        update(left) {
          shock.scale.setScalar(radius * (1 - (left / 0.35) ** 3))
          shock.material.opacity = left * 0.95
        },
      })
      if (options.replica) return
      for (const t of targets) {
        const c = t.disk.position
        const edge = Math.max(0, Math.hypot(point.x - c.x, point.y - c.y) - targetRadius)
        if (Math.hypot(edge, point.z - c.z) <= radius) applyHit(t, blast.blastPower, 0, 0, '爆炸 ')
      }
      for (const bot of opponents) {
        if (hostile(shooter, bot.unit) && bot.getHitbox().distanceToPoint(point) <= radius)
          applyHit(bot, blast.blastPower, 0, 0, '爆炸 ', shooter)
      }
      if (hostile(shooter, player) && player.hp && playerBox.distanceToPoint(point) <= radius)
        player.receive(
          blast.blastPower,
          0,
          currentPlayerEx ? rules.exDefenseBonus / 100 : 0,
          shooter,
        )
    }
    if (!blast.blastDelay) return detonate()
    const spark = mesh(sphere, 0xffdc62)
    spark.position.copy(point)
    spark.scale.setScalar(0.08)
    effects.push({
      o: spark,
      life: blast.blastDelay,
      update(left) {
        spark.position.copy(syncPoint())
        if (!left) detonate()
      },
    })
  }
  function shotTarget(camera, start, ex = false, offset = 0, vertical = 0) {
    // The camera sits behind the gun. Only the muzzle ray consumes the shot range.
    const range = ex ? rules.range : student.shotRange + camera.position.distanceTo(start)
    return aimPoint(camera, offset, vertical, range)
  }
  const muzzle = new T.Vector3()
  function muzzleBlocked(camera, gun) {
    gun.getWorldPosition(muzzle)
    const target = shotTarget(camera, muzzle)
    // Ignore the surface under the reticle itself. Only warn about intervening cover.
    const limit = Math.min(student.shotRange, muzzle.distanceTo(target) - 0.01)
    return limit > 0 && occluded(muzzle, target, limit * limit)
  }
  function shoot(
    camera,
    gun,
    ex,
    bonus = 0,
    power = ex ? student.exPower : student.power,
    customSpeed = null,
    offset = 0,
    vertical = 0,
    finalShot = false,
    spread = 0,
  ) {
    const start = gun.getWorldPosition(new T.Vector3())
    const maxRange = ex ? rules.range : student.shotRange
    const dir =
      ex && student.summon
        ? gun.getWorldDirection(new T.Vector3())
        : applySpread(shotTarget(camera, start, ex, offset, vertical).sub(start), spread)
    const ap = ex && piercing
    return launch(start, dir, {
      shooter: player,
      pistol: student.battle && gun.name.startsWith('fire_02'),
      maxRange,
      pellets: student.battle && gun.name === 'fire_01' ? student.pellets : undefined,
      pelletAngle: ex ? student.exPelletAngle : student.pelletAngle,
      model: student.model,
      ex,
      power,
      bonus,
      speed: customSpeed ?? (ex ? student.exSpeed : student.speed),
      piercing: ap,
      penetration: ap ? student.penetration / 100 : 0,
      muzzleDir: ap ? gun.getWorldDirection(new T.Vector3()) : null,
      blast: ex && finalShot && student.blastRadius ? student : null,
    })
  }
  let blocked = false
  const currentPlayerPos = new T.Vector3()
  let currentPlayerHeight = 1.4
  let currentShieldYaw = null
  let currentPlayerEx = false
  const playerBox = new T.Box3()
  const bodies = [player, ...opponents].map((victim) => ({
    victim,
    box: null,
    previous: new T.Vector3(),
    motion: new T.Vector3(),
  }))
  const segment = new T.Vector3()
  const relative = new T.Ray()
  const contact = new T.Vector3()

  // Sample once per tick, even when there are no bullets in flight.
  function trackBodies() {
    for (const body of bodies) {
      const box = body.victim === player ? playerBox : body.victim.getHitbox()
      if (body.box) body.motion.subVectors(box.min, body.previous)
      else body.motion.setScalar(0)
      body.previous.copy(box.min)
      body.box = box
    }
  }

  // Sweep in each target's moving frame. The first contact wins, up to the wall or range limit.
  function firstHit(shooter, segment, dir, step, limit) {
    let victim = null
    let nearest = limit
    for (const body of bodies) {
      const { box, motion } = body
      const unit = body.victim.unit ?? body.victim
      if (!unit.hp || !hostile(shooter, unit)) continue
      relative.origin.copy(segment).add(motion)
      relative.direction.copy(dir).multiplyScalar(step).sub(motion)
      let distance = 0
      if (!box.containsPoint(relative.origin)) {
        const length = relative.direction.length()
        if (!length) continue
        relative.direction.divideScalar(length)
        if (!relative.intersectBox(box, contact)) continue
        distance = (relative.origin.distanceTo(contact) / length) * step
      }
      if (distance <= nearest) {
        nearest = distance
        victim = body.victim
      }
    }
    // Check live disks at impact, including disks between the shooter and the player.
    if (dir.z)
      for (const t of targets) {
        if (t === shooter || !t.hp) continue
        const center = t.disk.position
        const distance = (center.z - segment.z) / dir.z
        if (distance < 0 || distance > nearest) continue
        contact.copy(segment).addScaledVector(dir, distance)
        if (contact.distanceToSquared(center) > targetRadius ** 2) continue
        nearest = distance
        victim = t
      }
    return victim && { victim, distance: nearest }
  }

  function launch(origin, direction, opts = {}) {
    const { piercing, muzzleDir, pellets, pelletAngle, shooter } = opts
    const start = origin.clone()
    const axis = direction.clone().normalize()
    if (!axis.lengthSq() || (piercing && muzzleDir && muzzleDir.dot(axis) < piercing.minDot))
      return false
    const phase = pellets ? opts.phase ?? Math.random() * 2 * Math.PI : 0
    if (!opts.replay) options.onLaunch?.(start, axis, opts, phase)
    if (pellets) {
      const shell = shooter === player ? new Map() : null
      const pellet = { ...opts, power: opts.power / pellets, shell }
      pelletPattern(axis, pellets, pelletAngle, phase).forEach((dir, index) =>
        launchProjectile(start, dir, pellet, index === 0),
      )
    } else launchProjectile(start, axis, opts, true)
    return true
  }

  function launchProjectile(start, dir, opts, flash) {
    const {
      ex = false,
      piercing: ap = false,
      power = 55,
      speed = 24,
      bonus = 0,
      penetration = 0,
      model,
      shooter = null,
      blast,
      pellets,
      shell,
      maxRange,
    } = opts
    // A lock can steer the muzzle, never a projectile that has already left it.
    const { point, hit: wallHit } = cast(start, dir, { sceneryOnly: true, maxRange })
    const fromPlayer = shooter === player
    const closeUp = fromPlayer && !ex && options.firstPerson?.()
    const normalColor = fromPlayer ? 0xffae27 : 0xff6248
    const exColor = fromPlayer ? 0x43eaff : ap ? 0xff3864 : 0xff5d9e
    const color = ex ? exColor : normalColor
    const projectile = effect(0, ex ? (model ?? 'Saori') : null)
    const o = projectile ?? mesh(sphere, color)
    o.position.copy(start)
    o.lookAt(point)
    if (projectile) scene.add(o)
    else {
      const core = mesh(sphere, fromPlayer ? 0xfffbd9 : 0xfff3ef)
      o.add(core)
      core.scale.set(0.58, 0.58, 0.97)
    }
    o.scale.setScalar(0)
    const length = start.distanceTo(point)
    const tracer =
      ap &&
      piercingTrail(
        start,
        dir,
        length,
        speed,
        fromPlayer ? 0x21cfff : color,
        fromPlayer ? 'AzusaTracer' : 'EnemyAzusaTracer',
      )
    // The first-person camera looks straight through the flash and the tracer.
    if (flash)
      glow(start, color, closeUp ? 0.009 : ap || pellets ? 0.18 : 0.11, ap ? 0.14 : 0.08, 1, dir)
    function onImpact(p, victim) {
      const reduction = victim ? shieldReduction(victim, dir) : 0
      if (reduction) {
        if (victim === player) blocked = true
        glow(p.clone().addScaledVector(dir, -0.22), 0x63edff, 0.15, 0.18, 2, dir)
      } else if (ap) {
        glow(p, color, 0.34, 0.26, 2, dir, burst)
        glow(p, color, 0.43, 0.4, 2, dir, ring)
      } else glow(p, color, pellets ? 0.08 : 0.15, 0.16, 2, dir)
      if (!options.replica && victim && reduction < 1 && (!victim.disk || fromPlayer)) {
        const reduced = power * (1 - reduction)
        if (victim === player)
          player.receive(
            reduced * (1 + bonus),
            penetration,
            currentPlayerEx ? rules.exDefenseBonus / 100 : 0,
            shooter,
          )
        else {
          const label = ex && fromPlayer && student.blastRadius ? '直击 ' : '伤害 '
          applyHit(victim, reduced, bonus, penetration, label, shooter, shell)
        }
      }
      if (blast) explode(p, dir, blast, shooter, victim)
    }
    let travel = 0
    effects.push({
      o,
      shared: !!projectile,
      life: length / speed,
      update(left, dt) {
        const step = speed * dt
        const limit = Math.min(step, length - travel)
        segment.copy(start).addScaledVector(dir, travel)
        const hit = limit > 0 && firstHit(shooter, segment, dir, step, limit)
        travel += hit ? hit.distance : limit
        if (hit || !left) {
          this.life = 0
          if (tracer) tracer.stop(travel)
          if (hit) onImpact(start.clone().addScaledVector(dir, travel), hit.victim)
          else if (wallHit) onImpact(point, null)
          return
        }
        const half = Math.min(pellets ? 0.22 : ap ? 0.95 : 0.58, travel / 2)
        o.position.copy(start).addScaledVector(dir, travel - half)
        const size = closeUp ? T.MathUtils.clamp(travel / 6, 0.2, 1) : 1
        if (projectile) {
          const width = size * (pellets ? 0.24 : ap ? 1.15 : ex ? 0.62 : 0.4)
          o.scale.set(width, width, (2 * half) / o.userData.length)
          o.rotateZ(travel * 1.8 - (o.userData.spin ?? 0))
          o.userData.spin = travel * 1.8
        } else {
          const width = size * (fromPlayer ? (ex ? 0.032 : 0.021) : ex ? 0.034 : 0.022)
          o.scale.set(width, width, half)
        }
      },
    })
  }

  function update(dt, pos, shieldYaw = null, playerHeight = 1.4, playerEx = false) {
    blocked = false
    const r = rules.playerHitboxRadius ?? 0.3
    playerBox.min.set(pos.x - r, pos.y, pos.z - r)
    playerBox.max.set(pos.x + r, pos.y + playerHeight, pos.z + r)
    currentPlayerPos.copy(pos)
    currentPlayerHeight = playerHeight
    currentShieldYaw = shieldYaw
    currentPlayerEx = Boolean(playerEx)
    trackBodies()
    const count = effects.length
    for (const t of targets) {
      tickStatus(t, dt)
      if (t.respawn) {
        t.respawn = Math.max(0, t.respawn - dt)
        if (!t.respawn) {
          tickStatus(t, Infinity)
          t.hp = t.maxHp
          t.disk.visible = true
          if (lastTarget === t) lastTarget = null
        }
      }
      if (!t.counter) continue
      t.counter = Math.max(0, t.counter - dt)
      if (!t.counter) {
        const start = t.disk.position
        const dir = pos.clone().sub(start)
        dir.y += Math.min(0.8, playerHeight / 2)
        launch(start, dir, { shooter: t, power: rules.counter })
      }
    }
    // A counter fired at the end of this tick starts travelling on the next one.
    for (let i = count - 1; i >= 0; i--) {
      const e = effects[i]
      e.life -= dt
      e.update(Math.max(0, e.life), dt)
      if (e.life <= 0) {
        scene.remove(e.o)
        if (!e.shared) e.o.traverse((o) => o.material.dispose())
        effects.splice(i, 1)
      }
    }
    for (const t of targets) {
      t.flash -= dt
      t.disk.scale.setScalar(t.flash > 0 ? 1.14 : 1)
      t.disk.material.color.setHex(
        t.flash > 0 ? 0x54ffff : t.weakenTime ? 0xc05aff : t.counter ? 0xff2615 : 0x233f59,
      )
    }
    if (result === '防御降低' && !(lastTarget?.unit ?? lastTarget)?.weakenTime) lastTarget = null
    const info = lastTarget
      ? result +
        '　' +
        (lastTarget.isOpponent
          ? lastTarget.unit.hp
            ? '对手 HP ' + lastTarget.unit.hp + '/' + lastTarget.unit.maxHp
            : '击败对手'
          : lastTarget.hp
            ? '靶 HP ' +
              lastTarget.hp +
              '/' +
              lastTarget.maxHp +
              (lastTarget.counter ? ' · 即将反击' : '')
            : '击破')
      : ''
    if (damageText.textContent !== info) damageText.textContent = info
    return blocked
  }
  function clear() {
    player.laser?.clear()
    for (const bot of opponents) bot.unit.laser?.clear()
    for (const e of effects) {
      scene.remove(e.o)
      if (!e.shared) e.o.traverse((o) => o.material.dispose())
    }
    effects.length = 0
    document.querySelector('#hits').textContent = hits = 0
    lastTarget = null
    for (const t of targets) {
      tickStatus(t, Infinity)
      t.flash = t.counter = t.respawn = 0
      t.hp = t.maxHp
      t.disk.visible = true
    }
    update(0, currentPlayerPos, currentShieldYaw, currentPlayerHeight, currentPlayerEx)
    // Respawns and round resets teleport actors. Never sweep across that jump.
    for (const body of bodies) body.box = null
  }
  function activeLasers(victim) {
    const list = []
    if (player.laser?.hazard && hostile(player, victim)) list.push(player.laser)
    for (const bot of opponents) {
      const laser = bot.unit.laser
      if (laser?.hazard && hostile(bot.unit, victim)) list.push(laser)
    }
    return list
  }
  return {
    shoot,
    muzzleBlocked,
    aimPoint,
    sceneryPoint: (start, dir) => cast(start, dir, { sceneryOnly: true }).point,
    aimedUnit,
    assistTarget,
    fireEnemy: launch,
    hasLineOfSight,
    hasCover,
    activeLasers,
    update,
    clear,
  }
}
