import * as T from 'three'
import { createRenderer } from './toon.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const groups = [
  [
    '弹道',
    [21870, '曳光弹'],
    [21866, '能量弹'],
    [21868, '等离子'],
    [21878, '螺旋弹'],
    [21880, '箭簇'],
    [21871, '冰晶'],
  ],
  [
    '枪口',
    [21910, '星焰 · 中'],
    [21932, '星焰 · 小'],
    [21933, '星焰 · 大'],
    [21911, '锥形焰'],
    [21912, '消音烟雾'],
  ],
  [
    '命中',
    [21854, '扇形火花'],
    [21855, '放射爆裂'],
    [21862, '护甲光环'],
    [21888, '十字星'],
    [21928, '小爆裂'],
    [21861, '碎片飞溅'],
    [21859, '跳弹'],
  ],
]
export const exAmmo = {
  Saori: 21866,
  Azusa: 21878,
  Mika: 21868,
  'Hoshino (Battle)': 21871,
  'Neru (School Uniform)': 21866,
  Hina: 21880,
}
const loader = new GLTFLoader()
const cache = new Map()
export function load(id) {
  if (!cache.has(id))
    cache.set(
      id,
      loader
        .loadAsync('/vfx/' + id + '.glb')
        .then(({ scene }) => {
          const box = new T.Box3().setFromObject(scene)
          scene.position.sub(box.getCenter(new T.Vector3()))
          const root = new T.Group()
          root.add(scene)
          root.userData.length = box.max.z - box.min.z
          return root
        })
        .catch((e) => {
          cache.delete(id)
          throw e
        }),
    )
  return cache.get(id)
}

export function setupEffects() {
  const panel = document.querySelector('#fx')
  const grid = panel.querySelector('section')
  const selected = [],
    templates = [],
    previews = []
  groups.forEach(([title, ...items], index) => {
    const key = 'ba.fx.' + index
    let initial = items[0][0]
    try {
      initial = Number(localStorage.getItem(key) ?? initial)
    } catch {}
    items.push([0, '原版'])
    if (!items.some(([id]) => id === initial)) initial = items[0][0]
    const label = document.createElement('label')
    label.textContent = title
    grid.append(label)
    const buttons = []
    for (const [id, name] of items) {
      const button = document.createElement('button')
      button.textContent = name
      buttons.push(button)
      grid.append(button)
      button.onclick = async () => {
        selected[index] = id
        templates[index] = null
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
        try {
          localStorage.setItem(key, String(id))
        } catch {}
        if (!id) return
        try {
          const model = await load(id)
          if (selected[index] === id) templates[index] = model
        } catch {
          button.textContent = '加载失败'
        }
      }
      if (id) previews.push({ id, button, index })
      if (id === initial) button.click()
    }
  })
  document.addEventListener('pointerlockchange', () => {
    panel.hidden = !!document.pointerLockElement
    panel.open = false
  })
  panel.ontoggle = async () => {
    if (!panel.open) return
    panel.ontoggle = null
    const renderer = createRenderer({ alpha: true, antialias: true })
    renderer.setSize(152, 88)
    const scene = new T.Scene(),
      camera = new T.OrthographicCamera(-0.86, 0.86, 0.5, -0.5, 0.01, 10)
    scene.add(new T.HemisphereLight(0xffffff, 0xbadfff, 1.5))
    await Promise.all(
      previews.map(async ({ id, button, index }) => {
        const model = await load(id).catch(() => null)
        if (!model) return
        const obj = model.clone()
        obj.rotation.y = index === 0 ? -1.3 : 0.42
        obj.rotation.x = 0.24
        const size = new T.Box3().setFromObject(obj).getSize(new T.Vector3())
        obj.scale.setScalar(Math.min(1.5 / size.x, 0.9 / size.y))
        camera.position.z = 4
        scene.add(obj)
        renderer.render(scene, camera)
        const img = new Image()
        img.alt = ''
        img.src = renderer.domElement.toDataURL()
        button.prepend(img)
        scene.remove(obj)
      }),
    )
    renderer.dispose()
  }
  if (panel.open) panel.ontoggle()
  const projectiles = new Map()
  for (const id of new Set(Object.values(exAmmo))) {
    load(id)
      .then((model) => projectiles.set(id, model))
      .catch(() => console.warn('EX 弹道加载失败', id))
  }
  return (index, model) => {
    if (index !== 0 || !model) return templates[index]?.clone()
    const preferred = exAmmo[model] ?? 21866
    const id = preferred !== selected[0] ? preferred : preferred === 21866 ? 21868 : 21866
    const projectile = projectiles.get(id)?.clone()
    if (projectile) projectile.name = 'EX_' + id
    return projectile
  }
}
