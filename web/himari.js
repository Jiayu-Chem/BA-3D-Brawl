import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { scatter } from './combat.js'

const up = new T.Vector3(0, 1, 0)

// Project the volume traversed by the pellets onto the floor. Targets can move
// out of the cone, so only static scenery shortens the preview.
export function createCoverage(scene, arena, config) {
  const columns = 56,
    rows = 48
  const geometry = new T.PlaneGeometry(1, 1, columns, rows)
  const positions = geometry.attributes.position.setUsage(T.DynamicDrawUsage)
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    uniforms: { start: { value: new T.Vector2() }, focus: { value: new T.Vector2() } },
    vertexShader: `
      varying vec2 ground, coord;
      void main() {
        ground = position.xz;
        coord = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform vec2 start, focus;
      varying vec2 ground, coord;
      float stripe(float d, float width) {
        float aa = max(fwidth(d), .0001);
        return 1. - smoothstep(width, width + aa, abs(d));
      }
      void main() {
        float r = distance(ground, start);
        float edge = min(coord.x, 1.-coord.x);
        float border = max(stripe(edge, .008), stripe(coord.y, .006));
        float grid = 1. - smoothstep(.01, .01 + max(fwidth(r), .001), abs(mod(r+1.,2.)-1.));
        float axis = stripe(coord.x - .5, .003) * step(.38, fract(r * 1.6));
        float ring = stripe(distance(ground, focus) - .48, .04);
        float mark = max(max(axis, ring), border);
        float intensity = .38 + .18 * grid + .14 * (1.-smoothstep(.0,.12,edge));
        vec3 tint = mix(vec3(.0,.56,.94),vec3(.05,1.,1.),grid);
        gl_FragColor = vec4(mix(tint, vec3(.75,1.,1.),mark), mix(intensity,1.,mark));
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'HimariCoverage'
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 2
  scene.add(mesh)
  const dir = new T.Vector3()
  const previousStart = new T.Vector3()
  const previousPoint = new T.Vector3()
  const half = T.MathUtils.degToRad(config.sweepAngle / 2)
  const height = Math.tan(T.MathUtils.degToRad(config.verticalAngle / 2))
  const elevations = height ? [-height, 0, height] : [0]
  return {
    mesh,
    project(start, point, bullets) {
      if (
        previousStart.distanceToSquared(start) < 1e-8 &&
        previousPoint.distanceToSquared(point) < 1e-8
      )
        return
      previousStart.copy(start)
      previousPoint.copy(point)
      material.uniforms.start.value.set(start.x, start.z)
      material.uniforms.focus.value.set(point.x, point.z)
      const axis = point.clone().sub(start).normalize()
      const right = new T.Vector3().crossVectors(up, axis).normalize()
      const vertical = new T.Vector3().crossVectors(axis, right)
      for (let i = 0; i <= columns; i++) {
        const x = Math.tan(((2 * i) / columns - 1) * half)
        let dx = 0,
          dz = 0
        for (const y of elevations) {
          dir.copy(axis).addScaledVector(right, x).addScaledVector(vertical, y).normalize()
          const end = bullets.sceneryPoint(start, dir)
          const a = end.x - start.x,
            b = end.z - start.z
          if (a * a + b * b > dx * dx + dz * dz) {
            dx = a
            dz = b
          }
        }
        if (!arena) {
          const clip = Math.max(
            0,
            Math.min(
              1,
              dx ? (Math.sign(dx) * 10 - start.x) / dx : 1,
              dz ? (Math.sign(dz) * 10 - start.z) / dz : 1,
            ),
          )
          dx *= clip
          dz *= clip
        }
        for (let j = 0; j <= rows; j++) {
          const px = start.x + (dx * j) / rows,
            pz = start.z + (dz * j) / rows
          positions.setXYZ(
            j * (columns + 1) + i,
            px,
            (arena?.groundHeight(px, pz) ?? 0) + 0.025,
            pz,
          )
        }
      }
      positions.needsUpdate = true
    },
  }
}

function deployment(pos, yaw, hasCover) {
  const from = pos.clone()
  from.y += 0.8
  const origin = new T.Vector3()
  for (const side of [-1.5, 1.5, 0]) {
    origin
      .set(side, side ? 0.42 : 1.35, 0.35)
      .applyAxisAngle(up, yaw)
      .add(pos)
    const tip = new T.Vector3(0, 0.38, 1.5).applyAxisAngle(up, yaw).add(origin)
    if (!hasCover(from, tip)) break
  }
  return origin
}

// One asset per round, separate skeletons and clocks for simultaneous casts.
export async function loadHimari(scene, casters, shade, outline) {
  if (!casters.length) return
  const names = await (await fetch('/list')).json()
  const index = names.indexOf('Himari (Battle)')
  if (index < 0) throw Error('Missing Himari (Battle)')
  const gltf = await new GLTFLoader().loadAsync('/models/' + index)
  const edges = []
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return
    o.frustumCulled = false
    if (!o.material.alphaTest && !/eye|mouth|halo/i.test(o.material.name)) edges.push(o)
    o.material = shade(o.material)
  })
  edges.forEach(outline)
  for (const [unit, config] of casters) {
    const model = clone(gltf.scene)
    scene.add(model)
    unit.support = createSupport(model, gltf.animations, config)
  }
}

function createSupport(model, clips, config) {
  model.name = 'SM033201'
  model.visible = false
  const mixer = new T.AnimationMixer(model)
  const action = (name) => {
    const clip = T.AnimationClip.findByName(clips, 'SM033201_' + name)
    if (!clip) throw Error('Missing SM033201_' + name)
    const a = mixer.clipAction(clip).play()
    a.paused = true
    return a
  }
  const entrance = action('Appearance')
  const attack = action('Normal_Attack_Ing')
  const exit = action('Vital_Retreat')
  // The two fire nodes belong to the stowed, zero-scale handgun on the bike.
  const nose = model.getObjectByName('bone_bike_blade_F')
  const muzzle = new T.Object3D()
  muzzle.name = 'SM033201_muzzle'
  model.add(muzzle)
  const origin = new T.Vector3()
  const forward = new T.Vector3(0, 0, 1)
  const offset = new T.Vector3()
  const spread = new T.Quaternion()
  const target = new T.Vector3()
  let clock = 0,
    next = 0,
    age = 0

  function pose(time, firing = false) {
    const t = T.MathUtils.clamp(time / config.time1, 0, 1)
    const blend = T.MathUtils.smoothstep(t, 0.72, 1)
    entrance.time = t * entrance.getClip().duration
    entrance.weight = 1 - blend
    attack.weight = blend
    attack.time = Math.max(0, time - config.time1) % attack.getClip().duration
    exit.weight = 0
    mixer.update(0)
    // Keep the bike facing the locked point. Only the projectile direction varies.
    model.rotation.y = Math.atan2(target.x - origin.x, target.z - origin.z)
    if (!firing) return
    nose.getWorldPosition(muzzle.position)
    model.worldToLocal(muzzle.position)
    muzzle.position.z += 0.36
    muzzle.lookAt(target)
    const [x, y] = scatter(config)
    muzzle.quaternion.multiply(spread.setFromUnitVectors(forward, offset.set(x, y, 1).normalize()))
    return muzzle
  }

  // Cache the firing pose without consuming spread samples or moving a live summon.
  pose(config.time1)
  const tip = model.worldToLocal(nose.getWorldPosition(new T.Vector3()))
  tip.z += 0.36
  return {
    state() {
      return model.visible ? [origin.toArray(), target.toArray(), clock, next, age] : null
    },
    mirror([base, aim, time, index, retreat]) {
      origin.fromArray(base)
      target.fromArray(aim)
      model.visible = true
      model.scale.setScalar(1)
      model.position.copy(origin)
      clock = time
      next = index
      age = retreat
      pose(time)
    },
    previewMuzzle(pos, yaw, hasCover, point, casting) {
      const base = casting ? origin : deployment(pos, yaw, hasCover)
      const heading = Math.atan2(point.x - base.x, point.z - base.z)
      return tip.clone().applyAxisAngle(up, heading).add(base)
    },
    start(pos, yaw, hasCover) {
      age = clock = next = 0
      model.scale.setScalar(1)
      model.visible = true
      model.rotation.y = yaw
      origin.copy(deployment(pos, yaw, hasCover))
      model.position.copy(origin)
      target.set(0, 0, 10).applyAxisAngle(up, yaw).add(origin)
      pose(0)
    },
    update(dt, aimPoint, fire) {
      if (!model.visible) return next
      if (next < config.ex.length) {
        if (!next) target.copy(aimPoint())
        clock += dt * config.exFireRate
        while (next < config.ex.length && clock >= config.ex[next][0]) {
          fire(pose(config.ex[next][0], true))
          next++
        }
        if (next < config.ex.length) {
          pose(clock)
          return next
        }
        dt = (clock - config.ex.at(-1)[0]) / config.exFireRate
      }
      age += dt
      const t = Math.min(1, age / config.retreatDuration)
      exit.time = t * exit.getClip().duration
      exit.weight = T.MathUtils.smootherstep(t, 0, 0.35)
      attack.weight = 1 - exit.weight
      attack.time = (config.sweepDuration + age) % attack.getClip().duration
      mixer.update(0)
      model.position.copy(origin)
      const lift = T.MathUtils.smootherstep(t, 0.08, 1)
      model.translateZ(-config.retreatDistance * T.MathUtils.smootherstep(t, 0.24, 1))
      model.position.y += config.retreatHeight * lift
      model.scale.setScalar(1 - T.MathUtils.smootherstep(t, 0.7, 1))
      model.visible = t < 1
      return next
    },
    clear() {
      model.visible = false
      next = 0
    },
  }
}
