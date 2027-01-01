import * as T from 'three'
export function buildRoof(scene) {
  scene.background = new T.Color(0xa9def5)
  scene.fog = new T.FogExp2(0xd2ebfa, 0.025)
  scene.add(new T.HemisphereLight(0xfffbf1, 0x94aaca, 1.9))
  const sun = new T.DirectionalLight(0xfff4da, 2.05)
  sun.position.set(5, 9, 4)
  scene.add(sun)
  const blocks = []
  function box(x, y, z, w, h, d, color) {
    blocks.push([x, y, z, w, h, d, color])
  }
  const white = 0xf5fafb,
    steel = 0x435971,
    orange = 0xff822d
  let seed = 34
  function rand() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  // Distant office towers
  for (let j = 0; j < 100; j++) {
    const a = j * 2.4,
      r = 23 + rand() * 33,
      x = Math.sin(a) * r,
      z = Math.cos(a) * r
    const w = 2 + rand() * 4,
      h = 6 + rand() * 19
    box(x, h / 2 - 14, z, w, h, w, [0x99b7d2, 0xe1edf6, 0xb0cee6][j % 3])
    for (let k = 1; k < h - 5; k += 1.1) box(x, h - 14 - k, z, w + 0.04, 0.44, w + 0.04, 0x668bae)
    box(x, h - 13.6, z, w * 0.55, 0.8, w * 0.55, 0x94acc5)
    if (j % 4 === 0) box(x, h - 12, z, 0.08, 3, 0.08, steel)
  }
  // Painted deck
  const surface = document.createElement('canvas')
  surface.width = surface.height = 2048
  const g = surface.getContext('2d')
  g.fillStyle = '#8999ae'
  g.fillRect(0, 0, 2048, 2048)
  for (let x = 0; x < 2048; x += 128)
    for (let y = 0; y < 2048; y += 128) {
      g.fillStyle = ['#a5b7c8', '#aabacb', '#a8bacb'][Math.floor(rand() * 3)]
      g.fillRect(x, y, 127, 127)
      g.fillStyle = '#899bae'
      g.fillRect(x + 5, y + 5, 3, 3)
      g.fillRect(x + 119, y + 119, 3, 3)
    }
  g.strokeStyle = '#f6fbfa'
  g.lineWidth = 7
  g.strokeRect(95, 95, 1858, 1858)
  g.strokeStyle = '#ffce59'
  g.lineWidth = 11
  g.strokeRect(76, 76, 1896, 1896)
  g.translate(1024, 1024)
  for (let n = 0; n < 4; n++) {
    g.fillStyle = '#eff6fa'
    g.fillRect(-5, -915, 10, 460)
    for (let k = -3; k <= 3; k++) g.fillRect(k * 220 - 2, -915, 5, 51)
    g.rotate(Math.PI / 2)
  }
  g.strokeStyle = 'white'
  g.beginPath()
  g.arc(0, 0, 410, 0, Math.PI * 2)
  g.stroke()
  g.setLineDash([36, 16])
  g.lineWidth = 5
  g.beginPath()
  g.arc(0, 0, 382, 0, Math.PI * 2)
  g.stroke()
  g.font = 'italic 900 265px Arial'
  g.textAlign = 'center'
  g.fillText('01', 0, 90)
  const tex = new T.CanvasTexture(surface)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 8
  const deck = new T.Mesh(new T.PlaneGeometry(20, 20), new T.MeshBasicMaterial({ map: tex }))
  deck.rotation.x = -Math.PI / 2
  scene.add(deck)
  for (const s of [-1, 1]) {
    for (const [y, h, c] of [
      [0.09, 0.18, steel],
      [0.42, 0.035, white],
      [0.75, 0.05, white],
    ]) {
      box(0, y, 10 * s, 20, h, 0.085, c)
      box(10 * s, y, 0, 0.085, h, 20, c)
    }
    for (let i = -10; i <= 10; i += 2) {
      box(i, 0.4, 10 * s, 0.08, 0.8, 0.08, steel)
      box(10 * s, 0.4, i, 0.08, 0.8, 0.08, steel)
      box(i, 0.8, 10 * s, 0.1, 0.085, 0.1, orange)
      box(10 * s, 0.8, i, 0.1, 0.085, 0.1, orange)
    }
  }
  const obstacles = [
    [-3, -3, 2.7, 1.1],
    [3, -4, 1.3, 1.3],
    [4.3, -4, 1.3, 1.3],
    [-5, 2, 1.3, 1.3],
    [4, 2, 1.2, 2.6],
    [-3, 7, 2.7, 1.1],
    [6, 7, 1.3, 1.3],
    [0, -8, 2.7, 1.1],
  ]
  const height = 1
  const mid = height / 2
  const rim = 0.09
  const bodyHeight = height - 0.02
  const strapHeight = height - 2 * rim
  for (const [x, z, w, d] of obstacles) {
    box(x - 0.14, 0.003, z - 0.12, w + 0.22, 0.004, d + 0.19, 0x55687f)
    box(x, bodyHeight / 2, z, w, bodyHeight, d, w > 2 ? 0x2378a6 : orange)
    for (const y of [rim / 2, height - rim / 2]) box(x, y, z, w + 0.04, rim, d + 0.04, steel)
    for (const s of [-1, 1]) {
      box(x + s * w * 0.37, mid, z, 0.075, strapHeight, d + 0.06, white)
      box(x, mid, z + s * d * 0.37, w + 0.06, strapHeight, 0.075, white)
      box(x, mid + 0.04, z + s * d * 0.51, w * 0.35, 0.13, 0.04, steel)
    }
  }
  const batch = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshLambertMaterial(), blocks.length)
  blocks.forEach(([x, y, z, w, h, d, c], i) => {
    batch.setMatrixAt(i, new T.Matrix4().makeScale(w, h, d).setPosition(x, y, z))
    batch.setColorAt(i, new T.Color(c))
  })
  scene.add(batch)
  return obstacles.map(([x, z, w, d]) => [x, z, w, d, height])
}
