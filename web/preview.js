import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createRenderer, createToon } from './toon.js'
import { motionVariants, applyPartVisibility } from './combat.js'

let catalog
function dispose(root) {
  root.traverse((o) => {
    if (!o.isMesh) return
    o.geometry.dispose()
    o.skeleton?.dispose()
    o.material.map?.dispose()
    o.material.dispose()
  })
}

// A stage owns just its current actor, even when both sides select the same student.
export function preview(canvas, side) {
  const renderer = createRenderer({ canvas, alpha: true, antialias: true })
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(24, 1, 0.05, 20)
  const pixel = { value: new T.Vector2() }
  const { shade, outline } = createToon({ value: 1 }, pixel)
  const group = new T.Group()
  scene.add(group)
  let model,
    slot,
    confirmed = false,
    request = 0,
    mixer,
    poses,
    formation,
    idle,
    idleYaw,
    formationYaw,
    reload,
    pending = false,
    last = 0
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    renderer.setSize(w, h, false)
    pixel.value.set(1.5 / w, 1.5 / h)
    camera.aspect = w / h
    const distance = Math.max(3.32, 2.27 / camera.aspect)
    const center = distance * 0.184
    camera.position.set(0, center + 0.18, distance)
    camera.lookAt(0, center, 0)
    camera.updateProjectionMatrix()
  }
  new ResizeObserver(resize).observe(canvas)
  function pickFormation() {
    return poses[Math.floor(Math.random() * poses.length)]
  }
  function switchPose(next) {
    if (next === formation) return
    const previous = formation
    formation = next
    applyPartVisibility(mixer.getRoot(), formation.action.getClip())
    formation.action.reset().play().crossFadeFrom(previous.action, 0.18, false)
    canvas.dataset.clip = formation.action.getClip().name
  }
  function reselect() {
    if (!mixer || confirmed || poses.length < 2) return
    switchPose(poses.find((pose) => pose !== formation))
  }
  function draw(now) {
    const dt = Math.min(0.08, (now - last) / 1000)
    const before = formation.action.time
    mixer.update(dt)
    last = now
    // A looping action wraps its local clock. Keep the model and mixer alive.
    if (!confirmed && poses.length > 1 && formation.action.time < before)
      switchPose(pickFormation())
    if (reload.paused && canvas.dataset.clip === reload.getClip().name) {
      applyPartVisibility(mixer.getRoot(), idle.getClip())
      idle.reset().play().crossFadeFrom(reload, 0.2, false)
      canvas.dataset.clip = idle.getClip().name
    }
    const weight = idle.isRunning() ? idle.getEffectiveWeight() : 0
    if (!confirmed) {
      const delta = formation.yaw - formationYaw
      formationYaw += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt / 0.08)
    }
    const turn = idleYaw - formationYaw
    group.rotation.y = formationYaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * weight
    renderer.render(scene, camera)
  }
  function confirm() {
    confirmed = true
    if (!mixer) {
      pending = true
      return
    }
    // Confirmation may arrive during the blend between two formation poses.
    for (const { action } of poses) {
      if (action.isRunning()) action.setEffectiveWeight(action.getEffectiveWeight()).fadeOut(0.13)
    }
    applyPartVisibility(mixer.getRoot(), reload.getClip())
    reload.reset().play().fadeIn(0.13)
    canvas.dataset.clip = reload.getClip().name
  }
  function startPose() {
    mixer.stopAllAction()
    for (const { action } of poses) action.setEffectiveWeight(1)
    formation = pickFormation()
    formationYaw = formation.yaw
    const pose = confirmed && !pending ? idle : formation.action
    applyPartVisibility(mixer.getRoot(), pose.getClip())
    pose.reset().play()
    mixer.update(0)
    canvas.dataset.clip = pose.getClip().name
    if (pending) {
      pending = false
      confirm()
    }
  }
  async function show(next, key, ready = false) {
    if (next === model && key === slot && ready === confirmed) return
    slot = key
    confirmed = ready
    pending = false
    if (next === model) {
      if (mixer) startPose()
      return
    }
    const ticket = ++request
    renderer.setAnimationLoop(null)
    if (group.children.length) dispose(group)
    group.clear()
    mixer = poses = formation = idle = reload = null
    model = next
    canvas.dataset.clip = ''
    canvas.style.visibility = 'hidden'
    canvas.parentElement.dataset.state = next ? '正在加载…' : ''
    if (!next) return
    try {
      catalog ??= fetch('/list').then((r) => r.json())
      const id = (await catalog).indexOf(next)
      if (ticket !== request) return
      const gltf = await new GLTFLoader().loadAsync('/models/' + id)
      if (ticket !== request) {
        dispose(gltf.scene)
        return
      }
      const root = gltf.scene,
        edges = []
      root.traverse((o) => {
        if (!o.isMesh) return
        o.frustumCulled = false
        if (!o.material.alphaTest && !/eye|mouth|halo/i.test(o.material.name)) edges.push(o)
        o.material = shade(o.material)
      })
      edges.forEach(outline)
      group.add(root)
      group.rotation.y = 0
      mixer = new T.AnimationMixer(root)
      const config = { model: next, battle: next === 'Hoshino (Battle)' }
      const clips = motionVariants(T, config, gltf, 'Formation_Idle', '02')
      const [normal] = motionVariants(T, config, gltf, 'Normal_Idle', '02')
      const [standingReload] = motionVariants(T, config, gltf, 'Normal_Reload', '02')
      idle = mixer.clipAction(normal)
      reload = mixer.clipAction(standingReload).setLoop(T.LoopOnce, 1)
      reload.clampWhenFinished = true
      const head = root.getObjectByName('Bip001_Head')
      // Sample each stance separately so the shield stays clear of Hoshino's face.
      function facingYaw(action) {
        action.play()
        mixer.update(0)
        const facing = new T.Vector3(0, 1, 0).applyQuaternion(
          head.getWorldQuaternion(new T.Quaternion()),
        )
        action.stop()
        return -Math.atan2(facing.x, facing.z) + (config.battle ? 0.35 : side ? -0.22 : 0.22)
      }
      poses = clips.map((clip) => {
        const action = mixer.clipAction(clip)
        return { action, yaw: facingYaw(action) }
      })
      idleYaw = facingYaw(idle)
      startPose()
      canvas.parentElement.dataset.state = ''
      canvas.style.visibility = 'visible'
      resize()
      last = performance.now()
      renderer.setAnimationLoop(draw)
    } catch (err) {
      if (ticket === request) canvas.parentElement.dataset.state = '模型加载失败'
      console.warn(err)
    }
  }
  return { show, confirm, reselect }
}
