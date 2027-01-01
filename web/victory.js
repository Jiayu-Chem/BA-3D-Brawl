import * as T from 'three'
import { motionVariants, applyPartVisibility } from './combat.js'

export const defeatSeconds = 3

export function playDeath(mixer, gltf, config, form) {
  const [clip] = motionVariants(T, config, gltf, 'Vital_Death', form)
  mixer.stopAllAction()
  const root = mixer.getRoot()
  root.visible = true
  applyPartVisibility(root, clip)
  if (config.dual) root.scale.x = 1
  const action = mixer.clipAction(clip).reset().setLoop(T.LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  mixer.update(0)
  // Run on the presentation clock even if an EX or custom animation speed was active.
  return (seconds) => {
    action.time = Math.min(seconds, clip.duration)
    mixer.update(0)
  }
}

// Reuse the loaded skeletons, but leave their gameplay groups and hitboxes in the arena.
export function victoryActor(mixer, gltf, config, getForm) {
  return (stage, x) => {
    const root = mixer.getRoot()
    const parent = root.parent
    const rate = mixer.timeScale
    const form = getForm()
    const starts = motionVariants(T, config, gltf, 'Victory_Start', form)
    const ends = motionVariants(T, config, gltf, 'Victory_End', form)
    const index = starts[1] && ends[1] && Math.random() < 0.5 ? 1 : 0
    const intro = mixer.clipAction(starts[index]),
      idle = mixer.clipAction(ends[index])
    const group = new T.Group()
    group.position.x = x
    group.rotation.y = -x * 0.14
    stage.add(group)
    group.add(root)
    root.visible = true
    mixer.stopAllAction()
    if (config.dual) root.scale.x = 1
    mixer.timeScale = 1
    applyPartVisibility(root, intro.getClip())
    intro.reset().setLoop(T.LoopOnce, 1).play()
    intro.clampWhenFinished = true
    mixer.update(0)
    return {
      duration: intro.getClip().duration,
      update(dt) {
        mixer.update(dt)
        if (intro.paused) {
          intro.stop()
          applyPartVisibility(root, idle.getClip())
          idle.reset().play()
          mixer.update(0)
        }
      },
      restore() {
        mixer.stopAllAction()
        mixer.timeScale = rate
        parent.add(root)
        stage.remove(group)
      },
    }
  }
}

function showScoreboard(table, results) {
  const body = table.tBodies[0]
  body.replaceChildren()
  const peak = Math.max(1, ...results.map((r) => r.dealt))
  for (const r of results) {
    const row = body.insertRow()
    row.classList.toggle('winner', r.winner)
    const name = row.insertCell()
    const slot = document.createElement('span')
    slot.textContent = r.slot
    name.append(slot, r.name)
    row.insertCell().textContent = r.kills
    const damage = row.insertCell()
    damage.textContent = r.dealt
    damage.style.setProperty('--share', (100 * r.dealt) / peak + '%')
    row.insertCell().textContent = r.wins
  }
}

export function createVictoryStage(scene, spawn, far) {
  const stage = new T.Group()
  stage.position.set(...spawn)
  const camera = new T.PerspectiveCamera(33, 1, 0.01, far)
  const target = stage.position.clone()
  target.y += 0.78
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.4, 48),
    new T.MeshBasicMaterial({ color: 0x173e68, transparent: true, opacity: 0.32 }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.scale.y = 0.65
  const shadows = Array.from({ length: 3 }, () => shadow.clone())
  stage.add(...shadows)
  let actors = [],
    time = 0,
    wait = 0
  const panel = document.querySelector('#result')
  const prompt = panel.querySelector('p')
  const table = panel.querySelector('table')
  const stacked = matchMedia('(max-aspect-ratio: 6/5)')
  const spacing = 0.94
  return {
    show(winners, title, delay, results = []) {
      time = 0
      if (winners.length) scene.add(stage)
      const offset = (i) => (i - (winners.length - 1) / 2) * spacing
      actors = winners.map((f, i) => f.victory(stage, offset(i)))
      shadows.forEach((s, i) => {
        s.visible = i < actors.length
        s.position.set(offset(i), 0.004, 0)
      })
      wait = Math.max(delay, ...actors.map((a) => a.duration))
      panel.querySelector('b').textContent = actors.length ? 'VICTORY' : 'DRAW'
      panel.querySelector('strong').textContent = title
      showScoreboard(table, results)
      prompt.hidden = true
      document.body.classList.add('finished')
    },
    get ready() {
      return time >= wait
    },
    update(dt) {
      time += dt
      for (const actor of actors) actor.update(dt)
      prompt.hidden = time < wait
    },
    render(renderer, aspect) {
      camera.aspect = aspect
      // Frame the winners in the space left by the results table.
      const vertical = stacked.matches
      const width = vertical ? 0.94 : 0.67
      camera.zoom = Math.min(
        vertical ? 0.59 : 1.14,
        (3.7 * 2 * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * aspect * width) /
          (actors.length * spacing),
      )
      camera.updateProjectionMatrix()
      camera.projectionMatrix.elements[8] = vertical ? 0 : 0.32
      camera.projectionMatrix.elements[9] = vertical ? -0.41 : -0.13
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      camera.position.set(0, 1.02, 3.7 + 0.32 * Math.exp(-time * 1.6)).add(stage.position)
      camera.lookAt(target)
      renderer.render(scene, camera)
    },
    dispose() {
      shadow.geometry.dispose()
      shadow.material.dispose()
    },
    clear() {
      for (const actor of actors) {
        actor.restore()
      }
      actors = []
      table.tBodies[0].replaceChildren()
      scene.remove(stage)
      document.body.classList.remove('finished')
    },
  }
}
