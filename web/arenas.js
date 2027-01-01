import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const plans = {
  factory: [16, 22, 'sb_munitionsfactory_atlas_01'],
  ice: [18, 22, 'sb_02_frozensea_ground_01'],
  tunnel: [10, 26, 'sb_03_abandonedtunnel_p01_d_1', 'sb_03_abandonedtunnel_p01_d_2_a'],
  school: [16, 20, 'sb_03_school_p01_d', 'sb_city_01_atlas_01'],
  market: [12, 24, 'sb_01_market_01', 'sb_city_01_atlas_01', 'sb_01_market_sign_all'],
  desert: [20, 22, 'sb_desert_01_atlas_01', 'sb_desert_01_ground_01'],
}
export async function buildArena(scene, renderer, id) {
  const [X, Z, ...names] = plans[id],
    desert = id === 'desert'
  const textures = await Promise.all(
    names.map((name) => new T.TextureLoader().loadAsync('/arenas/' + name + '.png')),
  )
  for (const t of textures) {
    t.colorSpace = T.SRGBColorSpace
    t.anisotropy = 4
  }
  const sun = new T.DirectionalLight(desert ? 0xffe5bd : 0xfff5e0, 2.16)
  sun.position.set(-19, 35, 16)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -33, right: 33, bottom: -33, top: 33, near: 1, far: 94 })
  sun.shadow.normalBias = 0.022
  sun.shadow.bias = -0.00018
  Object.assign(renderer.shadowMap, {
    enabled: true,
    type: T.PCFSoftShadowMap,
    autoUpdate: false,
    needsUpdate: true,
  })
  scene.background = new T.Color(desert ? 0x8bd4f0 : 0x72caff)
  scene.fog = new T.FogExp2(desert ? 0xffdfbd : 0xcceaff, desert ? 0.023 : 0.019)
  scene.add(sun, new T.HemisphereLight(0xfffaff, desert ? 0xffc594 : 0xbecbff, 1.75))
  const batches = new Map(),
    surfaces = [],
    blocks = [],
    targets = [[0.55, 0.78, 2]]
  const pi = Math.PI,
    cream = 0xfff5dc,
    ink = 0x33465b,
    steel = 0x64768a,
    red = 0xe65342,
    teal = 0x248995
  // Each atlas rectangle is measured on a 600px square preview. Bake UVs before merging.
  const tile = (x, y, w, h, i = 0) => [x, y, w, h, i]
  const city = (...a) => tile(...a, 1)
  let origin = new T.Matrix4()
  function frame(x = 0, z = 0, angle = 0) {
    origin.makeRotationY(angle).setPosition(x, 0, z)
  }
  function add(g, m, x, y, z, rx = 0, ry = 0, rz = 0) {
    let key = -1
    if (Array.isArray(m)) {
      const [u, v, w, h, i] = m,
        uv = g.attributes.uv
      key = i
      for (let j = 0; j < uv.count; j++)
        uv.setXY(j, (u + w * uv.getX(j)) / 600, 1 - (v + h * (1 - uv.getY(j))) / 600)
    } else if (!g.hasAttribute('color')) {
      const c = new T.Color(m),
        a = new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3)
      for (let j = 0; j < a.count; j++) a.setXYZ(j, c.r, c.g, c.b)
      g.setAttribute('color', a)
    }
    // Tree and shrub batches get separate bounding spheres for bullet ray tests.
    if (m === null) key = -2 - treeIndex
    // Split only the market's shop and stall rows, keeping nearby props batched.
    if (id === 'market' && key === -1) {
      const x = origin.elements[12],
        z = origin.elements[14]
      if (Math.abs(x) > 0 && Math.abs(x) <= X && Math.abs(z) < Z)
        key = -100 - (x > 0 ? 2 : 0) - (z > 0 ? 1 : 0)
    }
    g.applyMatrix4(
      new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z),
    ).applyMatrix4(origin)
    if (!batches.has(key)) batches.set(key, [])
    batches.get(key).push(g.index ? g.toNonIndexed() : g)
  }
  const box = (m, x, y, z, w, h, d, ...r) => add(new T.BoxGeometry(w, h, d), m, x, y, z, ...r)
  const panel = (m, x, y, z, w, h, angle = 0) =>
    add(new T.PlaneGeometry(w, h), m, x, y, z, 0, angle)
  const cyl = (m, x, y, z, r, h, top = r, n = 12, ...rot) =>
    add(new T.CylinderGeometry(top, r, h, n), m, x, y, z, ...rot)
  const blob = (m, x, y, z, w, h, d) =>
    add(new T.DodecahedronGeometry(1, 0).scale(w, h, d), m, x, y, z)
  function beam(m, a, b, r) {
    const p = new T.Vector3(...a),
      q = new T.Vector3(...b),
      v = q.clone().sub(p)
    const g = new T.CylinderGeometry(r, r, v.length(), 7).applyQuaternion(
      new T.Quaternion().setFromUnitVectors(T.Object3D.DEFAULT_UP, v.normalize()),
    )
    add(g, m, ...p.lerp(q, 0.5).toArray())
  }
  function block(x, z, w, d, h) {
    blocks.push(
      new T.Box3(
        new T.Vector3(x - w / 2, 0, z - d / 2),
        new T.Vector3(x + w / 2, h, z + d / 2),
      ).applyMatrix4(origin),
    )
  }
  function pave(m, x, z, w, d, size, y = 0) {
    const nx = Math.ceil(w / size),
      nz = Math.ceil(d / size)
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        // Calculate shared edges before converting to Float32, including at the centre seam.
        const g = new T.PlaneGeometry(),
          p = g.attributes.position
        for (let k = 0; k < p.count; k++) {
          p.setXYZ(
            k,
            x - w / 2 + ((i + (k % 2)) * w) / nx,
            y,
            z - d / 2 + ((j + Math.floor(k / 2)) * d) / nz,
          )
        }
        g.computeVertexNormals()
        add(g, m, 0, 0, 0)
      }
  }
  function fence(length, m) {
    for (let i = -length / 2; i <= length / 2; i += 2) {
      box(m, i, 0.68, 0, 0.14, 1.36, 0.14)
      box(cream, i, 1.36, 0, 0.18, 0.09, 0.18)
    }
    for (const h of [0.2, 1.18]) box(m, 0, h, 0, length, 0.09, 0.08)
    for (let i = -length / 2 + 0.25; i < length / 2; i += 0.25) box(m, i, 0.7, 0, 0.028, 1, 0.028)
  }
  // Two-tone leaf masses keep the silhouette readable at gameplay distance.
  function foliage(x, y, z, w, h, d, low, high, phase, detail = false) {
    const g = new T.SphereGeometry(1, detail ? 10 : 8, detail ? 7 : 5)
    const p = g.attributes.position
    const base = new T.Color(low),
      top = new T.Color(high)
    const colors = new T.BufferAttribute(new Float32Array(p.count * 3), 3)
    for (let i = 0; i < p.count; i++) {
      const a = p.getX(i),
        b = p.getY(i),
        c = p.getZ(i)
      const ripple =
        Math.sin(4 * a + phase) * Math.cos(5 * c - phase) * 0.09 + 0.055 * Math.sin(5 * b + phase)
      const r = 1 + ripple
      const t = T.MathUtils.smoothstep(b - 0.16 * a + 0.08 * c + ripple, -0.66, 0.84)
      const shade = base.clone().lerp(top, t)
      colors.setXYZ(i, shade.r, shade.g, shade.b)
      p.setXYZ(i, w * r * a, h * (b + ripple * 0.65), d * r * c)
    }
    g.setAttribute('color', colors)
    add(g, null, x, y, z)
  }
  let treeIndex = 0
  function tree(x, z, h) {
    const phase = treeIndex++ * 2.4,
      bark = 0x976548
    cyl(bark, x, h * 0.365, z, 0.245, h * 0.73, 0.14)
    cyl(0x875942, x, 0.63, z, 0.38, 1.26, 0.215)
    const height = h + 0.16 * Math.sin(phase)
    for (let j = 0; j < 6; j++) {
      const a = phase + (j * pi) / 3,
        c = Math.cos(a),
        s = Math.sin(a)
      const u = x + 1.21 * c,
        v = z + 1.21 * s,
        y = height + 0.38 * Math.sin(phase + j * 4) - 0.2
      const fork = [x + c * 0.68, y - 0.99, z + s * 0.68]
      beam(bark, [x, h * 0.48, z], fork, 0.115)
      beam(bark, fork, [u, y, v], 0.085)
      foliage(u, y, v, 1.43, 1.14, 1.42, 0x468766, 0x92ca62, a, true)
      const angle = a + 0.47,
        dist = 1.9 + 0.16 * Math.cos(3 * a)
      foliage(
        x + dist * Math.cos(angle),
        y + 0.39 * Math.sin(a * 4),
        z + dist * Math.sin(angle),
        0.94,
        0.72,
        0.92,
        0x407f60,
        0x86be5c,
        angle,
      )
    }
    for (let j = 0; j < 4; j++) {
      const a = phase + (j * pi) / 2
      foliage(
        x + Math.cos(a) * 0.84,
        height + 0.84 + 0.21 * Math.sin(a),
        z + Math.sin(a) * 0.84,
        1.37,
        1.13,
        1.34,
        0x569e61,
        0xafe16a,
        a,
        true,
      )
    }
    foliage(x, height + 1.34, z, 1.42, 1, 1.43, 0x72b95a, 0xc9e979, phase, true)
  }
  function garden() {
    box(0x508463, 0, 0.88, 0, 3.84, 0.18, 3.84)
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++) {
        const a = 3.7 * i + 2.4 * j + treeIndex
        foliage(
          i * 0.714,
          1,
          j * 0.714,
          0.56,
          0.28 + 0.07 * Math.cos(a),
          0.56,
          0x347866,
          0x92cb59,
          a,
        )
      }
    for (let j = 0; j < 12; j++) {
      const a = (j * pi) / 6,
        r = 1.63 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)))
      const x = r * Math.cos(a),
        z = r * Math.sin(a)
      for (let k = 0; k < 4; k++) {
        const b = (k * pi) / 2
        blob(
          j % 3 === 0 ? cream : 0xffacb3,
          x + 0.103 * Math.cos(b),
          1.294,
          z + 0.103 * Math.sin(b),
          0.106,
          0.091,
          0.106,
        )
      }
      blob(0xffcf61, x, 1.37, z, 0.073, 0.065, 0.073)
    }
  }
  function notices(angle) {
    const face = (m, x, y, depth, w, h) =>
      panel(m, x * Math.cos(angle), y, depth * Math.cos(angle), w, h, angle)
    face(0x37686a, 0, 1.33, 0.1, 2.49, 1.13)
    // Pastel event flyers pinned to both sides of the noticeboard.
    for (const [x, y, color] of [
      [-0.84, 1.38, 0x88cddb],
      [-0.3, 1.26, 0xffaf90],
      [0.28, 1.41, 0xf6d477],
      [0.83, 1.32, 0x9bd2ab],
    ]) {
      face(cream, x, y, 0.105, 0.455, 0.68)
      face(color, x, y + 0.07, 0.11, 0.37, 0.37)
      const sign = Math.cos(angle)
      if (x < -0.5 || x > 0.5) {
        add(
          new T.CircleGeometry(0.051, 12),
          cream,
          (x - 0.09) * sign,
          y + 0.163,
          0.113 * sign,
          0,
          angle,
        )
        add(
          new T.CircleGeometry(0.149, 3),
          0x4e8984,
          (x + 0.016) * sign,
          y - 0.015,
          0.112 * sign,
          0,
          angle,
          pi / 2,
        )
      } else {
        add(new T.RingGeometry(0.076, 0.106, 18), cream, x * sign, y + 0.07, 0.112 * sign, 0, angle)
      }
      face(0x7f9caa, x, y - 0.18, 0.11, 0.34, 0.03)
      face(0x7f9caa, x - 0.06, y - 0.245, 0.11, 0.22, 0.025)
      face(0xe6744e, x, y + 0.315, 0.115, 0.052, 0.052)
    }
  }
  function skyline() {
    for (let j = 0; j < 30; j++) {
      const a = (2 * pi * j) / 30
      frame(39 * Math.sin(a), 39 * Math.cos(a), a + pi)
      const h = 8 + 8 * (1 + Math.cos(j * 73))
      box([0xb0d2e0, 0xd0dade, 0x98bbd5][j % 3], 0, h / 2, 0, 8, h, 6)
      for (let y = 5; y < h; y += 1.5) box(0x789fb8, 0, y, 3, 7.7, 0.73, 0.1)
      box(0xa4bccc, 0, h + 0.65, 0, 4, 1.3, 3)
    }
    frame()
  }
  function school() {
    const brick = tile(452, 2, 108, 108),
      slab = tile(2, 2, 108, 108),
      wood = tile(114, 2, 108, 108),
      wall = tile(227, 2, 108, 108),
      glass = 0x699dc0
    skyline()
    pave(0x91be7b, 0, 0, 90, 90, 90, -0.04)
    pave(slab, 0, 0, 34, 42, 6)
    for (const x of [-12, -2, 2, 12]) pave(0xd3a27a, x, 0, 0.18, 40, 40, 0.004)
    for (const side of [-1, 1]) {
      frame(0, -side * Z, side === 1 ? 0 : pi)
      for (let j = -4; j <= 4; j++) {
        const x = 3.6 * j
        for (let k = 0; k < 3; k++) {
          const y = k * 3
          box(k ? wall : brick, x, y + 1.5, -2, 3.6, 3, 4)
          box(cream, x, y + 0.12, 0.1, 3.6, 0.24, 0.4)
          box(cream, x - 1.72, y + 1.5, 0.1, 0.2, 3, 0.3)
          box(ink, x, y + 1.65, 0.08, 2.75, 1.67, 0.18)
          panel(glass, x, y + 1.65, 0.18, 2.63, 1.55)
          panel(0x95c5d4, x, y + 2.21, 0.19, 2.63, 0.39)
          for (const u of [-0.47, 0.47]) box(cream, x + u, y + 1.65, 0.2, 0.05, 1.55, 0.05)
          box(cream, x, y + 2, 0.2, 2.7, 0.045, 0.05)
          box(cream, x, y + 0.8, 0.2, 2.96, 0.14, 0.44)
        }
      }
      box(ink, 0, 9.14, 0, 33, 0.3, 0.88)
      box(cream, 0, 9.44, 0, 33, 0.3, 0.72)
      for (let j = 0; j < 4; j++) box(brick, 0, 1.425 + j * 2.85, 0.47, 4.6, 2.85, 1.1)
      block(0, 0.65, 4.8, 1.3, 12)
      for (const u of [-2.25, 2.25]) box(cream, u, 5.6, 1, 0.3, 11.2, 0.35)
      for (const y of [3.45, 7.35, 11.25]) box(cream, 0, y, 1, 5, 0.29, 0.65)
      cyl(0x266781, 0, 12, 0.42, 3.5, 1.38, 0.45, 4, 0, pi / 4)
      cyl(ink, 0, 9.28, 1.08, 1.54, 0.19, 1.54, 40, pi / 2)
      cyl(cream, 0, 9.28, 1.19, 1.39, 0.05, 1.39, 40, pi / 2)
      for (let j = 0; j < 12; j++)
        box(
          ink,
          1.16 * Math.sin((j * pi) / 6),
          9.28 + 1.16 * Math.cos((j * pi) / 6),
          1.23,
          0.08,
          0.25,
          0.04,
          0,
          0,
          (-j * pi) / 6,
        )
      beam(ink, [0, 9.28, 1.25], [0.8, 9.78, 1.25], 0.057)
      beam(ink, [0, 9.28, 1.25], [-0.54, 9.65, 1.25], 0.082)
      panel(city(1, 337, 67, 38), 0, 1.48, 1.04, 3.76, 2.96)
      box(teal, 0, 3.19, 1.75, 5.65, 0.24, 2.55)
      for (const u of [-2, 2]) cyl(cream, u, 1.58, 2.65, 0.12, 3.16)
      block(0, 1.95, 4.25, 1.65, 3.2)
      frame(-side * X, 0, (side * pi) / 2)
      fence(40, ink)
      for (let n = -16; n <= 16; n += 8) tree(n, -2, 4.5)
      for (const z of [-12, 0, 12]) {
        frame(side * 8, z)
        box(0xc77961, 0, 0.37, 0, 4, 0.74, 4)
        box(0x99594c, 0, 0.09, 0, 4.04, 0.18, 4.04)
        box(cream, 0, 0.76, 0, 4.2, 0.14, 4.2)
        tree(0, 0, 3.95)
        garden()
        block(0, 0, 4.2, 4.2, 1.13)
        block(0, 0, 0.45, 0.45, 4)
        for (const v of [-1, 1]) {
          box(wood, 0, 0.49, 2.49 * v, 2.9, 0.14, 0.6)
          for (const u of [-1.15, 1.15]) box(ink, u, 0.21, 2.49 * v, 0.13, 0.42, 0.48)
          block(0, 2.49 * v, 2.9, 0.6, 0.56)
        }
      }
      for (const z of [-7, 6]) {
        frame(side * 4.3, z)
        for (const u of [-1.23, 1.23]) box(ink, u, 1, 0, 0.13, 2, 0.15)
        box(wood, 0, 1.32, 0, 2.7, 1.34, 0.18)
        for (const a of [0, pi]) notices(a)
        box(teal, 0, 2.05, 0, 2.95, 0.14, 0.58)
        block(0, 0, 2.7, 0.25, 2.1)
      }
    }
    frame()
    targets.push(
      [-2.65, 1.34, -4],
      [2.8, 1.18, -9],
      [-8, 1.46, 8],
      [8, 1.46, 8],
      [-13, 1, -13],
      [13, 1, -13],
      [0, 1.45, -16],
    )
  }

  const oval = (color, x, y, z, w, h, d) =>
    add(new T.SphereGeometry(1, 8, 5).scale(w, h, d), color, x, y, z)
  function market() {
    const coral = 0xe97059,
      mint = 0x399f9c,
      glass = 0x739fb8
    function windowPane(x, y, z, w, h) {
      panel(glass, x, y, z, w, h)
      panel(0x9bced6, x, y + h * 0.32, z + 0.01, w, h * 0.33)
      box(cream, x, y, z + 0.02, 0.064, h, 0.04)
      box(cream, x, y + h * 0.155, z + 0.02, w, 0.06, 0.04)
    }
    function lantern(x, y, z, color) {
      oval(color, x, y, z, 0.246, 0.306, 0.246)
      for (const offset of [-0.28, 0.28]) cyl(ink, x, y + offset, z, 0.133, 0.064, 0.133, 6)
      cyl(0xe4ad52, x, y - 0.385, z, 0.038, 0.15, 0.019, 5)
    }
    function canopy(width, y, z, depth, stripes, color) {
      const w = width / stripes
      for (let i = 0; i < stripes; i++) {
        const x = (i - (stripes - 1) / 2) * w,
          c = i % 2 ? cream : color
        box(c, x, y, z, w, 0.09, depth, 0.22)
        const lip = z + (Math.cos(0.22) * depth) / 2,
          bottom = y - (Math.sin(0.22) * depth) / 2
        box(c, x, bottom - 0.064, lip, w, 0.18, 0.065)
        add(
          new T.CircleGeometry(w / 2, 6, pi, pi).scale(1, 0.55, 1),
          c,
          x,
          bottom - 0.15,
          lip + 0.033,
        )
      }
    }
    // Two-sided projecting shop badges, with a different silhouette for each trade.
    function badge(j, color) {
      const x = -2.56,
        y = 4.5,
        z = 1.47
      box(ink, x, y + 0.76, 0.86, 0.1, 0.12, 1.68)
      // A single housing and two flat faces replace three nested solid cylinders.
      cyl(ink, x, y, z, 0.8, 0.19, 0.8, 20, 0, 0, pi / 2)
      for (const sign of [-1, 1]) {
        add(new T.CircleGeometry(0.746, 20), cream, x + 0.1 * sign, y, z, 0, (sign * pi) / 2)
        add(new T.CircleGeometry(0.67, 20), color, x + 0.11 * sign, y, z, 0, (sign * pi) / 2)
        const u = x + 0.117 * sign
        if (j % 3 === 0) {
          oval(cream, u, y, z, 0.027, 0.235, 0.37)
          cyl(cream, u, y, z + 0.357, 0.174, 0.034, 0.174, 3, pi / 2, 0, pi / 2)
          oval(ink, u + sign * 0.031, y + 0.045, z - 0.185, 0.017, 0.049, 0.049)
        } else if (j % 3 === 1) {
          oval(0xffc251, u, y - 0.065, z, 0.055, 0.315, 0.333)
          oval(cream, u, y + 0.275, z - 0.12, 0.037, 0.074, 0.163)
          oval(0x92ce7a, u, y + 0.29, z + 0.1, 0.037, 0.09, 0.152)
        } else {
          box(cream, u, y - 0.05, z, 0.04, 0.36, 0.51)
          add(new T.TorusGeometry(0.122, 0.037, 4, 10), cream, u, y - 0.03, z + 0.27, 0, pi / 2)
          box(cream, u, y - 0.302, z, 0.037, 0.052, 0.7)
          for (const k of [-1, 1]) box(cream, u, y + 0.27, z + 0.09 * k, 0.04, 0.162, 0.045, 0.27)
        }
      }
    }

    skyline()
    const stone = tile(2, 84, 90, 72),
      paving = tile(96, 84, 89, 90),
      wood = 0xb67850,
      roof = 0x4b7181
    const signs = [
      tile(192, 359, 390, 231, 2),
      city(134, 229, 117, 23),
      tile(198, 179, 346, 175, 2),
      city(303, 58, 50, 32),
      tile(302, 73, 292, 94, 2),
      city(258, 4, 40, 45),
    ]
    const palette = [coral, mint, 0xeaa54a, 0x587cb3, 0x68ad88]
    pave(stone, 0, 0, 9, 48, 9)
    for (const side of [-1, 1]) {
      frame()
      pave(paving, side * 8.25, 0, 7.5, 48, 8)
      pave(0xd1926e, side * 4.69, 0, 0.32, 48, 48, 0.005)
      frame(0, side * Z, side === 1 ? pi : 0)
      fence(24, ink)
      for (const x of [-8, 8]) tree(x, -2, 4.25)
      for (let k = -2; k <= 2; k++) {
        box(0xead2ad, k * 6, 4, -6, 6, 8, 4)
        for (let y = 1.5; y < 8; y += 3) windowPane(k * 6, y, -3.98, 5.65, 2.15)
        box(roof, k * 6, 8, -4, 6, 0.4, 1)
      }
      for (let i = 0; i < 8; i++) {
        const j = i + (side === 1 ? 3 : 0),
          tint = palette[j % 5],
          h = 6.3 + (j % 3) * 1.15
        frame(-side * X, side * (21 - i * 6), (side * pi) / 2)
        box([0xffebce, 0xe7b297, 0xb3d6cf][j % 3], 0, h / 2, -2, 5.99, h, 4)
        box(ink, 0, 0.22, 0.08, 6, 0.44, 0.36)
        for (const u of [-2.88, 2.88]) box(wood, u, h / 2, 0.12, 0.23, h, 0.31)
        for (const u of [-1.34, 1.34]) {
          box(ink, u, 1.5, 0.14, 2.55, 2.86, 0.12)
          windowPane(u, 1.51, 0.21, 2.4, 2.72)
          windowPane(u, 4.97, 0.025, 2.19, 1.69)
          box(tint, u, 0.42, 0.25, 2.42, 0.5, 0.08)
          box(wood, u, 4.06, 0.18, 2.48, 0.17, 0.46)
        }
        box(roof, 0, h, 0.05, 6.14, 0.34, 1.27, 0.18)
        box(ink, 0, 3.87, 0.16, 5.82, 0.19, 0.44)
        if (h > 7) windowPane(0, h - 1, 0.02, 5.39, 1.17)
        canopy(5.76, 2.89, 0.87, 1.68, 9, tint)
        box(tint, 0, 3.58, 0.46, 4.65, 1, 0.3)
        panel(signs[j % 6], 0, 3.58, 0.62, 4.49, 0.91)
        badge([0, 2, 0, 2, 1, 1][j % 6], tint)
        for (const u of [-2.4, 2.4]) lantern(u, 2.1, 1.3, coral)
        if (j % 2 === 0) {
          box(coral, 2.22, 1, 0.71, 1.08, 2, 0.86)
          panel(cream, 2.22, 1.42, 1.15, 0.94, 0.85)
          for (const y of [1.22, 1.6])
            for (let i = -1; i <= 1; i++)
              box(palette[i + 1], 2.22 + i * 0.28, y, 1.16, 0.155, 0.25, 0.03)
          box(ink, 2.22, 0.32, 1.15, 0.69, 0.23, 0.03)
          panel(ink, 2.52, 0.78, 1.16, 0.19, 0.25)
          block(2.22, 0.71, 1.08, 0.86, 2)
        }
      }
      for (const z of [-16, -4, 8, 18]) {
        frame(side * 6.6, z + (side > 0 ? 1 : -1), (-side * pi) / 2)
        box(wood, 0, 0.49, 0, 3.18, 0.98, 1.42)
        block(0, 0, 3.18, 1.42, 1.28)
        for (const x of [-1.45, 1.45]) box(wood, x, 1.29, 0, 0.1, 2.58, 0.1)
        canopy(3.63, 2.49, 0, 2.22, 7, side > 0 ? mint : coral)
        for (const y of [0.12, 0.94]) box(0xe4ae77, 0, y, 0, 3.21, 0.125, 1.46)
        for (const u of [-1.49, -0.5, 0.5, 1.49]) box(0x8c5941, u, 0.51, 0, 0.08, 0.78, 1.44)
        for (let i = -1; i <= 1; i++) {
          box(0xeebc82, i, 1, 0, 0.96, 0.22, 1.24)
          for (let j = 0; j < 12; j++)
            add(
              // The bottom ring is buried inside the wooden tray.
              new T.SphereGeometry(0.16, 6, 3, 0, 2 * pi, 0, 0.75 * pi).scale(1, 0.94, 1),
              [0xffb537, 0x9ac95a, 0xf46448][i + 1],
              i + ((j % 3) - 1) * 0.27,
              1.18,
              (Math.floor(j / 3) - 1.5) * 0.27,
            )
        }
        box(cream, 0, 0.54, 0.731, 0.76, 0.43, 0.04)
        for (const u of [-0.16, 0, 0.16])
          oval(u === 0 ? coral : mint, u, 0.55, 0.762, 0.065, 0.078, 0.026)
      }
    }
    // Draw the street first so the depth test rejects the hidden base layer.
    frame()
    pave(stone, 0, 0, 90, 90, 7, -0.06)
    for (const z of [-19, -8, 5, 16]) {
      frame(0, z)
      for (const s of [-1, 1]) {
        cyl(ink, 8.85 * s, 3, 0, 0.1, 6)
        block(8.85 * s, 0, 0.22, 0.22, 6)
        box(ink, 8.85 * s, 5.7, 0, 0.16, 0.12, 1.6)
      }
      const line = (x) => [x, 4.56 + 1.1 * (x / 8.85) ** 2, 0]
      for (let k = -9; k < 9; k++) {
        beam(ink, line(k * 0.98), line((k + 1) * 0.98), 0.024)
        const [x, y] = line((k + 0.5) * 0.98)
        lantern(x, y - 0.32, 0, k % 2 ? coral : cream)
      }
    }
    frame()
    for (const [x, z] of [
      [-3.7, 6],
      [3.7, 0],
      [-3.7, -9],
      [3.7, -15],
      [3.7, 15],
    ]) {
      box(0xce8066, x, 0.41, z, 2.1, 0.82, 1.05)
      box(0xa35c50, x, 0.09, z, 2.14, 0.18, 1.08)
      box(cream, x, 0.85, z, 2.2, 0.13, 1.12)
      for (let k = -2; k <= 2; k++)
        foliage(
          x + k * 0.36,
          1.013,
          z,
          0.46,
          0.38 + 0.04 * Math.cos(k * 3),
          0.52,
          0x347866,
          0x99d061,
          k + z,
        )
      for (const k of [-1, 0, 1])
        for (const side of [-1, 1]) {
          const u = x + k * 0.55,
            v = z + side * 0.33
          for (let j = 0; j < 4; j++)
            blob(
              k ? cream : 0xffb0b9,
              u + 0.078 * Math.cos((j * pi) / 2),
              1.27,
              v + 0.078 * Math.sin((j * pi) / 2),
              0.081,
              0.076,
              0.08,
            )
          blob(0xffc959, u, 1.33, v, 0.055, 0.054, 0.055)
        }
      block(x, z, 2.2, 1.12, 1.32)
    }
    targets.push(
      [-1.45, 1.32, -1],
      [3.7, 1.87, 0],
      [-3.7, 1.87, -9],
      [0, 1.18, -20],
      [7.5, 1.4, -13],
      [-7.5, 1.15, -8],
      [3.7, 1.87, 15],
    )
  }
  function outpost() {
    const sand = city(2, 2, 296, 296),
      dune = city(302, 2, 296, 296),
      rock = 0xc87951,
      planks = 0xa96844,
      metal = 0x658181,
      canvas = 0xe5bc84,
      trim = 0x405961,
      ochre = 0xe98b43
    // Chunky strata, with a wider talus slope and a narrow sunlit rim.
    function mesa(x, z, width, height, phase) {
      const levels = [
        [0, 1],
        [0.31, 0.71],
        [0.36, 0.69],
        [0.41, 0.57],
        [0.74, 0.5],
        [0.8, 0.47],
        [0.94, 0.45],
        [1, 0.405],
      ]
      const tones = [0xd88657, 0xf5ae6b, 0xbe6549, 0xdb7b51, 0xf19e64, 0xca6748, 0xfbb36d]
      const n = 10
      for (let j = 0; j < tones.length; j++) {
        const [y0, r0] = levels[j],
          [y1, r1] = levels[j + 1]
        const g = new T.CylinderGeometry(
          width * r1,
          width * r0,
          (y1 - y0) * height,
          n,
          1,
          j !== tones.length - 1,
        )
        const p = g.attributes.position
        for (let i = 0; i < p.count; i++) {
          const a = Math.atan2(p.getX(i), p.getZ(i))
          const f = 1 + 0.13 * Math.sin(3 * a + phase) + 0.09 * Math.cos(5 * a)
          const y = p.getY(i) + 0.5 * (y0 + y1) * height
          p.setXYZ(i, p.getX(i) * f + y * 0.11 * Math.cos(phase), y, p.getZ(i) * f * 0.81)
        }
        g.computeVertexNormals()
        add(g, tones[j], x, -0.1, z, 0, phase)
      }
    }
    function cactus(x, z, h) {
      const green = 0x659477
      cyl(green, x, h / 2, z, 0.22, h, 0.24)
      oval(green, x, h, z, 0.24, 0.24, 0.24)
      for (const s of [-1, 1]) {
        const y = h * (s === 1 ? 0.36 : 0.54),
          u = x + s * 0.5
        beam(green, [x, y, z], [u, y + 0.24, z], 0.15)
        cyl(green, u, y + 0.54, z, 0.15, 0.64)
        oval(green, u, y + 0.86, z, 0.15, 0.16, 0.15)
        oval(0xff8862, u, y + 1.02, z, 0.09, 0.08, 0.09)
      }
    }
    pave(sand, 0, 0, 48, 48, 8)
    pave(dune, 0, 0, 114, 114, 16, -0.06)
    for (let j = 0; j < 36; j++) {
      const a = (pi * j) / 18,
        r = 41 + 3 * Math.sin(j * 21)
      frame(r * Math.sin(a), r * Math.cos(a), a)
      const h = 7 + 4.6 * Math.sin(j * 11)
      oval(0xf2b677, 0, -1, 0, 12, 3.65, 8)
      if (j % 3 !== 1) mesa(0, 0, 6.3 + Math.cos(a), h, a)
      if (j % 4 === 0) {
        const y = 12 + 2 * Math.sin(j * 2)
        for (let i = -2; i <= 2; i++) {
          const size = 1.3 + 0.5 * Math.cos(i * 2 + a)
          oval(0xedf8ff, i * 2.25, y + size * 0.56, 0, 2.6, size, 1.9)
        }
      }
    }
    frame()
    for (const s of [-1, 1]) {
      for (const x of [-16, -9, 3, 11, 17])
        cactus(x, s * (24 + Math.cos(x)), 2.5 + 0.6 * Math.sin(x))
      for (const z of [-18, -9, 0, 11, 18]) cactus(s * 22, z, 2.9 + 0.7 * Math.cos(z))
    }
    for (const side of [-1, 1]) {
      frame(side * X, 0, (-side * pi) / 2)
      fence(2 * Z, 0x8c6748)
      frame(0, side * Z, side === 1 ? pi : 0)
      fence(2 * X, 0x8c6748)
      for (const x of [-13, 13]) {
        frame(x, side * 16, side === 1 ? pi : 0)
        block(0, 0, 3.9, 3.9, 6.5)
        for (const u of [-1.75, 1.75]) {
          for (const v of [-1.75, 1.75]) box(planks, u, 3, v, 0.25, 6, 0.25)
          box(trim, 0, 3.25, u, 3.8, 0.19, 0.23)
        }
        box(0xbf9065, 0, 1.73, 0, 3.65, 3.46, 3.65)
        box(planks, 0, 3.6, 0, 4.7, 0.3, 4.7)
        box(0x7a9990, 0, 4.33, 0, 3.69, 1.22, 3.69)
        box(0x55849c, 0, 5.41, 0, 3.43, 0.91, 3.43)
        box(0x92caca, 0, 5.67, 0, 3.45, 0.27, 3.45)
        for (const u of [-1.72, 0, 1.72]) {
          for (const v of [-1.72, 1.72]) {
            box(cream, u, 5.4, v, 0.115, 0.99, 0.115)
            if (u === 0) box(cream, v, 5.4, u, 0.115, 0.99, 0.115)
          }
        }
        box(cream, 0, 4.9, 0, 3.78, 0.115, 3.78)
        box(ochre, 0, 6.17, 0, 4.73, 0.1, 4.73)
        box(ochre, 0, 2.47, 1.98, 1.81, 0.13, 0.53)
        box(trim, 0, 1.14, 1.85, 1.35, 2.28, 0.11)
        box(metal, 0, 1.09, 1.92, 1.13, 2.15, 0.05)
        box(ink, 0, 1.64, 1.96, 0.86, 0.39, 0.04)
        box(cream, 0.38, 1, 1.97, 0.17, 0.065, 0.08)
        box(metal, 0, 6, 0, 4.68, 0.29, 4.68)
        cyl(steel, 1.5, 7.2, 1, 0.04, 2.4)
        cyl(red, 1.5, 8.4, 1, 0.107, 0.17)
        box(ochre, 0, 3.6, 0, 4.72, 0.145, 4.72)

        cyl(steel, 0, 6.5, 0, 0.15, 0.8)
        cyl(cream, 0, 7, 0, 0.22, 0.63, 1.06, 24, 1.05)
        cyl(steel, 0, 7.17, 0.29, 0.94, 0.03, 0.94, 24, 1.05)
        beam(ink, [0, 7, 0], [0, 7.65, 1.13], 0.06)
        cyl(red, 0, 7.65, 1.13, 0.15, 0.24, 0.15, 10, 1.05)
      }
      for (const z of [-6, 6]) {
        frame(14 * side, z, (-side * pi) / 2)
        block(0, 0, 6.2, 7, 3.8)
        box(canvas, 0, 1.14, 0, 6.2, 2.28, 7)
        for (const s of [-1, 1]) {
          box(0x72978b, 1.57 * s, 2.99, 0, 3.76, 0.15, 7.62, 0, 0, -0.44 * s)
          for (let j = -3; j <= 3; j += 2)
            box(0x486963, 1.57 * s, 3.08, j, 3.8, 0.06, 0.16, 0, 0, -0.44 * s)
          box(0xf6d8a9, 2.1 * s, 1.12, 3.53, 1.86, 2.24, 0.1)
          box(trim, 2.16 * s, 1.39, 3.6, 1.35, 0.92, 0.06)
          box(0x75aebe, 2.16 * s, 1.39, 3.64, 1.22, 0.78, 0.035)
          box(cream, 2.16 * s, 1.39, 3.67, 0.06, 0.78, 0.025)
          box(ochre, 2.16 * s, 1.9, 3.67, 1.55, 0.105, 0.31)
          box(trim, 2.12 * s, 0.2, 3.6, 1.87, 0.4, 0.04)
          for (const v of [-2, 0, 2]) {
            box(trim, 3.11 * s, 1.34, v, 0.08, 1.04, 1.5)
            box(0x75aebe, 3.16 * s, 1.34, v, 0.034, 0.87, 1.31)
            box(cream, 3.19 * s, 1.34, v, 0.03, 0.87, 0.07)
          }
        }
        // Triangular gables close the gap below the sloped roof panels.
        for (const side of [-1, 1]) {
          const face = new T.Shape()
          face.moveTo(-3.1, 0)
          face.lineTo(3.1, 0)
          face.lineTo(0, 1.43)
          face.closePath()
          add(new T.ShapeGeometry(face), 0xe5bc84, 0, 2.28, side * 3.5, 0, side === 1 ? 0 : pi)
        }
        box(ink, 0, 1.16, 3.54, 2.34, 2.32, 0.08)
        box(metal, 0, 1.11, 3.59, 2.19, 2.21, 0.05)
        box(trim, 0, 1.11, 3.63, 0.05, 2.2, 0.03)
        box(cream, 0, 2.26, 3.66, 2.53, 0.16, 0.41)
        panel(tile(160, 377, 62, 30), 0, 2.84, 3.56, 1.32, 0.58)
      }
    }
    frame()
    for (const s of [-1, 1]) {
      for (const z of [-19, 19]) {
        cyl(steel, s * 6, 2.75, z, 0.065, 5.5)
        cyl(red, s * 6, 5.54, z, 0.12, 0.16)
        box(0x487570, s * 6 + 0.92, 4.79, z, 1.82, 1.02, 0.04)
        for (const a of [0, pi])
          panel(tile(160, 377, 62, 30), s * 6 + 0.92, 4.79, z + 0.025 * Math.cos(a), 1.8, 0.99, a)
        block(s * 6, z, 0.14, 0.14, 5.5)
      }
    }
    function cache(x, z, angle) {
      frame(x, z, angle)
      for (const u of [-0.69, 0.69]) {
        box(metal, u, 0.61, 0, 1.34, 1.22, 1.22)
        for (const y of [0.105, 1.15]) box(trim, u, y, 0, 1.365, 0.145, 1.25)
        for (const a of [0, pi]) {
          const side = Math.cos(a)
          panel(0x8ea99b, u, 0.61, 0.63 * side, 1.18, 0.81, a)
          panel(trim, u, 0.88, 0.638 * side, 0.39, 0.106, a)
          // Stencilled mountain symbol and a pair of brass catches.
          add(new T.CircleGeometry(0.21, 3, pi / 2), cream, u, 0.509, 0.64 * side, 0, a)
          add(new T.CircleGeometry(0.123, 3, pi / 2), metal, u, 0.457, 0.645 * side, 0, a)
          for (const v of [-0.49, 0.49])
            box(0xffbb54, u + v, 1.03, 0.651 * side, 0.132, 0.19, 0.067)
        }
        for (const v of [-0.49, 0.49]) box(trim, u + v, 0.64, 0, 0.078, 1.26, 1.28)
      }
      block(0, 0, 2.75, 1.3, 1.28)
      for (const v of [-0.43, 0.43]) {
        cyl(ochre, 1.9, 0.54, v, 0.39, 1.08, 0.39, 24)
        cyl(cream, 1.9, 0.57, v, 0.395, 0.25, 0.395, 24)
        cyl(trim, 2.1, 1.09, v, 0.074, 0.04)
        for (const y of [0.04, 0.36, 0.78, 1.06]) cyl(trim, 1.9, y, v, 0.405, 0.052, 0.405, 24)
      }
      block(1.9, 0, 0.84, 1.7, 1.1)
    }
    for (const [x, z, a] of [
      [-4, 6, 0],
      [4, 3, pi],
      [-5, -4, pi / 2],
      [6, -8, 0],
      [-6, 14, pi / 2],
      [6, 14, -pi / 2],
      [0, -14, 0],
      [-8, -15, 0],
    ])
      cache(x, z, a)
    frame()
    for (let j = 0; j < 84; j++) {
      const x = 20.6 * Math.cos(j * pi),
        z = 19 * Math.sin(j * 7)
      blob(rock, x, 0.13, z, 0.57, 0.39, 0.49)
      if (j % 3 === 0)
        for (let k = -2; k <= 2; k++)
          cyl(0xada051, x + k * 0.16, 0.38, z, 0.075, 0.91, 0.008, 5, 0, 0, -k * 0.42)
    }
    targets.push(
      [-4, 1.87, 6],
      [4, 1.87, 3],
      [6, 1.87, -8],
      [0, 1.87, -14],
      [-8, 1.87, -15],
      [8, 1.2, 8],
      [-8, 1.2, -7],
    )
  }
  const amber = 0xffb844,
    navy = 0x405672,
    white = 0xf7fcff
  function factory() {
    const blue = 0x6186a2,
      wall = 0xe4ded1,
      orange = 0xf17945
    scene.fog = new T.FogExp2(0xfff3da, 0.021)
    box(0xadb9c3, 0, -0.16, 0, 34, 0.32, 46)
    for (const s of [-1, 1]) {
      box(cream, s * 2.7, 0.002, 0, 0.09, 0.004, 44)
      for (let z = -21; z <= 21; z += 3) box(amber, s * 3, 0.003, z, 0.14, 0.006, 1.65)
      for (const z of [-12, 0, 12]) {
        const x = s * 10
        box(0x98a9b7, x, 0.001, z, 10, 0.002, 9)
        for (const v of [-4.45, 4.45]) box(cream, x, 0.004, z + v, 10, 0.005, 0.085)
      }
      // Exterior workshops with clerestories and roll-up doors.
      for (const end of [true, false]) {
        frame(end ? 0 : s * 16, end ? s * 22 : 0, end ? (s > 0 ? pi : 0) : (-s * pi) / 2)
        const span = end ? 32 : 44
        box(wall, 0, 4, -2, span, 8, 4)
        box(blue, 0, 1, -0.01, span, 2, 0.12)
        box(navy, 0, 5.7, 0.05, span, 1.82, 0.12)
        for (let x = -span / 2 + 0.8; x < span / 2; x += 1.6) {
          box(0x89c6d9, x, 5.7, 0.12, 1.5, 1.56, 0.05)
          box(0xb8e3eb, x, 6.19, 0.15, 1.5, 0.47, 0.025)
        }
        for (const y of [4.7, 7.95]) box(blue, 0, y, 0, span + 0.12, 0.24, 0.7)
        for (const x of end ? [-10, 0, 10] : [-16, -6, 6, 16]) {
          box(navy, x, 2, 0.1, 5.5, 4, 0.23)
          for (let j = 0; j < 10; j++) box(0x8799aa, x, 0.19 + j * 0.372, 0.228, 4.86, 0.35, 0.055)
          box(orange, x, 4.08, 0.36, 5.86, 0.21, 1.18)
          for (const v of [-2.57, 2.57]) panel(tile(2, 278, 129, 14), x + v, 1, 0.22, 0.31, 0.17)
          box(cream, x, 3.83, 0.26, 1.44, 0.11, 0.12)
          for (const v of [-2.99, 2.99]) {
            cyl(amber, x + v, 0.51, 0.52, 0.11, 1.02)
            cyl(ink, x + v, 0.76, 0.52, 0.115, 0.18)
            block(x + v, 0.52, 0.23, 0.23, 1)
          }
          box(0x7893a5, x, 8.47, -2, 5, 1.45, 2.7)
          for (let k = 0; k < 4; k++) box(ink, x, 8.19 + k * 0.23, -0.62, 4, 0.09, 0.09)
        }
        for (const x of [-12, 9]) {
          const h = x < 0 ? 14 : 18
          cyl(wall, x, h / 2, -6, 1.56, h, 0.98, 24)
          for (let j = 0; j < 3; j++)
            cyl(orange, x, h - 0.65 - 2.4 * j, -6, 1.06 + 0.08 * j, 1.23, 1.03 + 0.08 * j, 24)
          cyl(steel, x, h, -6, 1.13, 0.35)
          for (let j = 0; j < 6; j++)
            blob(
              0xf9faf6,
              x + j * 0.96,
              h + 1.2 + j * 0.65,
              -6,
              1 + j * 0.26,
              0.8 + j * 0.17,
              1 + j * 0.22,
            )
        }
      }
    }
    // Travelling bridge crane and suspended hook.
    frame(0, -7)
    for (const s of [-1, 1]) {
      const x = s * 11
      box(navy, x, 0.4, 0, 1.46, 0.8, 4)
      block(x, 0, 1.46, 4, 0.8)
      for (const v of [-1, 1]) {
        box(amber, x, 4.6, v * 0.87, 0.64, 8.2, 0.56, -v * 0.14)
        for (let j = 0; j < 3; j++)
          box(ink, x, 1 + j * 0.37, v * (1.38 - j * 0.052), 0.66, 0.17, 0.58, -v * 0.14)
      }
      block(x, 0, 0.7, 3, 8)
      box(amber, 0, 8.7, s * 0.55, 25, 1.05, 0.36)
      box(orange, 0, 8.22, s * 0.55, 25, 0.12, 0.46)
      box(ink, 0, 9.64, s * 0.55, 25, 0.053, 0.053)
      for (let j = -12; j <= 12; j += 2) box(ink, j, 9.4, s * 0.55, 0.048, 0.58, 0.048)
    }
    box(navy, -3, 8.65, 0, 3.2, 1.7, 1.86)
    for (const x of [-3.49, -2.51]) cyl(ink, x, 6.74, 0, 0.05, 2.54)
    box(amber, -3, 5.45, 0, 1.46, 0.81, 0.81)
    for (let i = -1; i <= 1; i++) box(ink, -3 + i * 0.39, 5.45, 0, 0.21, 0.79, 0.83, 0, 0, -0.36)
    cyl(steel, -3, 4.86, 0, 0.11, 0.45)
    add(new T.TorusGeometry(0.37, 0.114, 8, 22, pi * 1.52), ink, -3, 4.32, 0, 0, 0, pi / 2)
    box(orange, 8, 7.33, 0.81, 2.24, 2.25, 2.24)
    box(ink, 8, 7.58, 0.81, 2.28, 1.35, 2.28)
    for (const x of [7.49, 8.51]) panel(0x80bccb, x, 7.58, 1.96, 0.91, 1.15)
    for (const [x, z, a] of [
      [-5, 6, 0],
      [5, 3, 0],
      [-7, -6, pi / 2],
      [4, -10, 0],
      [-3, -16, 0],
      [9, 14, pi / 2],
      [-9, 15, 0],
      [11, 0, pi / 2],
    ]) {
      frame(x, z, a)
      for (const u of [-1, 1]) {
        box(0xa66b4d, u, 0.69, 0, 1.96, 1.38, 1.68)
        for (const s of [-1, 1]) {
          panel(tile(264, 149, 118, 82), u, 0.69, s * 0.846, 1.94, 1.23, s < 0 ? pi : 0)
          box(navy, u + s * 0.88, 0.69, 0, 0.13, 1.42, 1.76)
        }
        for (const y of [0.1, 1.31]) box(0x677682, u, y, 0, 2, 0.16, 1.78)
      }
      block(0, 0, 4, 1.78, 1.42)
    }
    for (const x of [-12, 12])
      for (const z of [-16, 8]) {
        frame(x, z)
        for (const u of [-1.1, 1.1]) {
          cyl(0xcee0de, u, 1.65, 0, 0.98, 3.3, 0.98, 28)
          cyl(teal, u, 2.34, 0, 0.992, 0.61, 0.992, 28)
          for (const y of [0.18, 3.2]) cyl(steel, u, y, 0, 1.015, 0.22, 1.015, 28)
          cyl(orange, u, 3.64, 0, 0.15, 0.7)
        }
        beam(orange, [-1.1, 4, 0], [1.1, 4, 0], 0.15)
        block(0, 0, 4.2, 2, 4)
      }
    targets.push(
      [-5, 2.05, 6],
      [5, 2.05, 3],
      [-7, 2.05, -6],
      [4, 2.05, -10],
      [-3, 2.05, -16],
      [10, 1, 5],
      [-10, 1, 11],
    )
  }
  function ice() {
    const frost = 0xeafaff,
      aqua = 0x82cfe7,
      coral = 0xe84f43
    scene.background = new T.Color(0x83cefa)
    scene.fog = new T.FogExp2(0xcdeeff, 0.018)
    sun.color.setHex(0xe7f6ff)
    box(0x3894bc, 0, -1.12, 0, 160, 0.4, 160)
    box(aqua, 0, -0.62, 0, 36, 1.22, 44)
    pave(tile(0, 0, 600, 600), 0, 0, 36, 44, 13)
    function berg(x, z, r, h, n = 6) {
      // Join irregular ice facets to a sloping snow cap along the same rim.
      const phase = x * 3 + z + h
      const rim = Array.from({ length: n }, (_, i) => {
        const a = (2 * pi * i) / n + phase
        const radius = r * (0.92 + 0.1 * Math.sin(phase + 4 * i))
        return [Math.cos(a) * radius, Math.sin(a) * radius]
      })
      const point = (i, scale, y) => {
        const [u, v] = rim[i % n]
        return [u * scale, y * (1 + (scale * (0.22 * u - 0.14 * v)) / r), v * scale]
      }
      for (const [bottom, top, y0, y1, m] of [
        [1, 0.8, -1, h * 0.78, 0x5cbbdd],
        [0.8, 0.76, h * 0.78, h * 0.88, 0xa0ddf2],
        [0.76, 0.61, h * 0.88, h, frost],
        [0.61, 0, h, h, frost],
      ]) {
        const verts = []
        for (let i = 0; i < n; i++) {
          const a = point(i, bottom, y0),
            b = point(i + 1, bottom, y0),
            c = point(i, top, y1),
            d = point(i + 1, top, y1)
          verts.push(...a, ...c, ...b)
          if (top) verts.push(...c, ...d, ...b)
        }
        const g = new T.BufferGeometry()
        g.setAttribute('position', new T.Float32BufferAttribute(verts, 3))
        g.setAttribute(
          'uv',
          new T.Float32BufferAttribute(new Float32Array((verts.length / 3) * 2), 2),
        )
        g.computeVertexNormals()
        add(g, m, x, 0, z)
      }
    }
    for (let i = 0; i < 42; i++) {
      const a = i * 2.4,
        r = 40 + 7 * Math.sin(i * 5)
      berg(
        Math.sin(a) * r,
        Math.cos(a) * r,
        3.7 + 2 * Math.cos(i),
        0.3 + 8 * Math.pow(Math.sin(i * 8), 6),
        5,
      )
      if (i % 3 === 0)
        blob(white, 43 * Math.sin(a), 10 + 4 * Math.cos(i), 43 * Math.cos(a), 10, 1.3, 4)
    }
    for (const s of [-1, 1])
      for (const end of [true, false]) {
        frame(end ? 0 : s * 18, end ? s * 22 : 0, end ? (s > 0 ? pi : 0) : (-s * pi) / 2)
        const l = end ? 18 : 22
        for (let x = -l; x <= l; x += 4) {
          if (x !== l) {
            cyl(navy, x, 0.54, 0, 0.1, 1.08)
            cyl(coral, x, 0.94, 0, 0.133, 0.33)
            cyl(white, x, 1.12, 0, 0.14, 0.076)
          }
          if (x < l) {
            for (const v of [0, 1, 2, 3]) {
              const y = (t) => 0.9 - 0.35 * Math.sin((t * pi) / 4)
              beam(navy, [x + v, y(v), 0], [x + v + 1, y(v + 1), 0], 0.036)
            }
            if (x % 8 === -2 || x % 8 === 6)
              add(new T.TorusGeometry(0.34, 0.104, 8, 28), coral, x, 0.65, 0.13)
          }
        }
      }
    frame(9, -27)
    berg(0, 0, 5, 1.35)
    for (let i = 0; i < 5; i++)
      cyl(i % 2 ? coral : white, 0, 2.2 + i * 1.9, 0, 2.18 - i * 0.19, 1.91, 1.99 - i * 0.19, 32)
    cyl(navy, 0, 10.85, 0, 2.08, 0.31, 2.08, 32)
    cyl(0xffdb75, 0, 11.94, 0, 1.31, 2.07, 1.31, 16)
    for (let j = 0; j < 12; j++) {
      const a = (j * pi) / 6
      cyl(ink, 1.92 * Math.cos(a), 11.39, 1.92 * Math.sin(a), 0.04, 0.85)
      if (j % 2 === 0) cyl(ink, 1.32 * Math.cos(a), 12, 1.32 * Math.sin(a), 0.067, 2.1)
    }
    add(new T.TorusGeometry(1.92, 0.055, 6, 36), navy, 0, 11.8, 0, pi / 2)
    cyl(coral, 0, 13.61, 0, 1.84, 1.32, 0.19, 24)
    cyl(ink, 0, 14.75, 0, 0.057, 1.45)
    for (let i = 0; i < 3; i++) box(navy, 0, 2.34 + 3.8 * i, 2.08 - 0.38 * i, 0.48, 0.88, 0.22)
    // Icebreaker offshore.
    frame(-25, -6, pi * 0.37)
    box(navy, 0, 0.1, 0, 17, 2.25, 5)
    box(coral, 0, 1.65, 0, 17, 0.95, 5.04)
    box(white, 0, 2.21, 0, 17.25, 0.22, 5.2)
    for (let i = 0; i < 3; i++) {
      box(white, 1, 3.1 + i * 1.56, 0, 9 - 1.5 * i, 1.56, 4.4)
      box(navy, 1, 3.35 + i * 1.56, 0, 9.06 - 1.5 * i, 0.59, 4.46)
      for (let j = -2; j <= 2; j++) box(white, 1 + j * 1.1, 3.35 + i * 1.56, 0, 0.13, 0.63, 4.5)
    }
    cyl(coral, -5, 4.4, 0, 0.8, 4.4)
    cyl(navy, -5, 6.5, 0, 0.83, 0.5)
    cyl(ink, 1, 8.78, 0, 0.086, 4)
    box(amber, 1.85, 10.26, 0, 1.7, 0.8, 0.08)
    for (const [x, z, a] of [
      [-5, 6, 0],
      [5, 4, 0],
      [-5, -5, pi / 2],
      [4, -9, 0],
      [-5, -15, 0],
      [10, 13, pi / 2],
      [-10, 15, 0],
      [12, -3, pi / 2],
      [-13, 0, pi / 2],
    ]) {
      frame(x, z, a)
      berg(0, 0, 1.35, 1.48, 7)
      berg(-1.32, 0.02, 1.06, 0.94)
      berg(1.28, -0.06, 1.14, 1.16, 5)
      berg(-0.82, 0.59, 0.53, 0.49, 5)
      block(0, 0, 4.6, 2, 1.48)
    }
    for (const s of [-1, 1])
      for (const z of [-16, 6]) {
        frame(13 * s, z)
        berg(0, 0, 2, 1)
        for (let i = -1; i <= 1; i++) {
          const h = i === 0 ? 4 : 2.7
          cyl(0x64c6e9, i * 0.98, h * 0.5, 0, 0.69, h, 0.48, 5, 0, 0, -i * 0.21)
          cyl(0xc5f3ff, i * 1.28, h + 0.36, 0, 0.5, 0.86, 0.025, 5, 0, 0, -i * 0.21)
        }
        block(0, 0, 3.8, 3.2, 4)
      }
    targets.push(
      [-5, 2.11, 6],
      [5, 2.11, 4],
      [-5, 2.11, -5],
      [4, 2.11, -9],
      [-5, 2.11, -15],
      [10, 1, 1],
      [-11, 1, -10],
    )
  }
  function tunnel() {
    const stone = 0x67788b,
      dark = 0x303e54,
      moss = 0x66a380
    scene.fog = new T.FogExp2(0x7996ab, 0.029)
    sun.intensity = 0.42
    sun.castShadow = false
    // Bake soft pools of light into the floor to keep the tunnel inexpensive.
    const floor = new T.PlaneGeometry(20, 52, 40, 104).rotateX(-pi / 2)
    const p = floor.attributes.position,
      colors = []
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        z = p.getZ(i)
      const t = Math.exp(-0.19 * (Math.abs(x) - 4) ** 2) * (0.5 + 0.5 * Math.cos((z * pi) / 4))
      colors.push(...new T.Color(0x576779).lerp(new T.Color(0xb2cdd2), t).toArray())
    }
    floor.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    add(floor, stone, 0, 0, 0)
    for (const s of [-1, 1]) {
      const x = s * 4.8
      box(dark, x, 0.001, 0, 2.64, 0.002, 52)
      for (let j = -25; j <= 25; j++) box(steel, x, 0.003, j, 2.46, 0.002, 0.36)
      for (const v of [-1, 1]) {
        box(0xb1bac1, x + v * 0.83, 0.005, 0, 0.115, 0.002, 52)
        box(0xe2b161, x + v * 1.52, 0.002, 0, 0.085, 0.003, 52)
      }
      frame(s * 10, 0, (-s * pi) / 2)
      box(stone, 0, 1.9, -0.26, 52, 3.8, 0.52)
      box(dark, 0, 0.48, 0.03, 52, 0.96, 0.08)
      box(teal, 0, 1.15, 0.02, 52, 0.32, 0.06)
      for (const y of [2.95, 3.34]) {
        beam(y > 3 ? 0xc28559 : ink, [-26, y, 0.23], [26, y, 0.23], 0.155)
        for (let j = -24; j <= 24; j += 4) box(ink, j, y, 0.21, 0.14, 0.38, 0.45)
      }
      for (let j = -24; j <= 24; j += 8) {
        box(dark, j, 1.92, 0.16, 0.54, 3.84, 0.38)
        panel(tile(254, 166, 132, 38), j, 0.85, 0.36, 0.52, 0.36)
        box(new T.Color(3.5, 2, 0.57), j, 2.44, 0.37, 0.22, 0.62, 0.1)
        block(j, 0, 0.54, 0.41, 4)
        panel(tile(j % 16 ? 4 : 314, 4, j % 16 ? 300 : 164, 159, 1), j + 3, 1.76, 0.091, 3.41, 1.74)
        for (let k = 0; k < 5; k++) {
          const h = 0.65 + 0.59 * Math.sin(j + 4 * k)
          beam(moss, [j + k * 0.29, 4, 0.42], [j + k * 0.29, 4 - h, 0.42], 0.027)
          for (let l = 0; l < h; l += 0.23)
            blob(moss, j + k * 0.29 + 0.08 * Math.cos(15 * l), 4 - l, 0.43, 0.14, 0.19, 0.097)
        }
      }
      frame(0, s * 26, s > 0 ? pi : 0)
      box(dark, 0, 5, -0.3, 22, 11, 0.6)
      for (let k = -8; k <= 8; k++) {
        const h = 2.9 + 1.9 * Math.sin(k * 3.7 + s)
        blob(stone, k, h * 0.4, 0, 2, h * 0.71, 1.24)
        blob(0x84909a, k, 0.38, 1, 1, 0.65, 0.61)
      }
      block(0, 0.75, 20, 1.5, 3)
      frame()
    }
    // Elliptical concrete vault with transverse ribs.
    const arc = (t) => [10 * Math.cos(t), 3.8 + 5.3 * Math.sin(t)]
    for (let j = 0; j < 18; j++) {
      const [x, y] = arc((j * pi) / 18),
        [u, v] = arc(((j + 1) * pi) / 18)
      const angle = Math.atan2(v - y, u - x),
        len = Math.hypot(v - y, u - x)
      box(
        j % 2 ? 0x475970 : 0x4a5d74,
        (x + u) / 2,
        (y + v) / 2,
        0,
        len + 0.062,
        0.22,
        52,
        0,
        0,
        angle,
      )
      for (let z = -24; z <= 24; z += 8)
        box(dark, ((x + u) * 0.986) / 2, (y + v) / 2 - 0.06, z, len + 0.07, 0.47, 0.54, 0, 0, angle)
    }
    for (const x of [-5, 5])
      for (let z = -24; z <= 24; z += 8) {
        box(ink, x, 7.48, z, 2.5, 0.46, 0.65)
        box(new T.Color(3.1, 4.2, 4.5), x, 7.24, z, 2.22, 0.24, 0.56)
      }
    // An abandoned maintenance carriage beside the far platform.
    frame(-4.8, -14)
    box(dark, 0, 0.43, 0, 2.62, 0.86, 10)
    box(0xbacac9, 0, 2, 0, 2.95, 2.9, 10)
    box(teal, 0, 1, 0, 3, 0.78, 10.08)
    box(amber, 0, 1.47, 0, 3, 0.14, 10.08)
    box(ink, 0, 3.47, 0, 3.06, 0.24, 10.18)
    for (const s of [-1, 1]) {
      box(ink, 0, 2.46, s * 5, 2.7, 1.22, 0.08)
      for (const v of [-1, 1]) {
        box(0x476681, v * 0.62, 2.46, s * 5.05, 1.14, 1.02, 0.05)
        cyl(new T.Color(3.5, 2, 0.79), v * 1.02, 1.1, s * 5.08, 0.18, 0.12, 0.18, 16, pi / 2)
      }
      for (let i = -4; i <= 4; i += 2) box(ink, s * 1.48, 2.46, i, 0.05, 1.13, 1.61)
    }
    block(0, 0, 3, 10.2, 3.59)
    for (const [x, z, a] of [
      [-4.8, 6, 0],
      [4.8, 3, 0],
      [-2, -5, pi / 2],
      [5, -11, 0],
      [0, -18, 0],
      [-5, 16, 0],
      [6, 18, pi / 2],
      [8, -2, pi / 2],
    ]) {
      frame(x, z, a)
      for (const u of [-0.86, 0.86]) {
        box(0x839295, u, 0.65, 0, 1.7, 1.3, 1.34)
        for (const v of [-1, 1]) {
          box(dark, u + v * 0.68, 0.68, 0, 0.12, 1.36, 1.41)
          panel(tile(256, 166, 130, 38), u, 1.02, 0.685 * v, 1.22, 0.26, v < 0 ? pi : 0)
          box(ink, u, 0.66, v * 0.68, 0.52, 0.11, 0.05)
        }
        box(steel, u, 1.28, 0, 1.7, 0.14, 1.43)
      }
      block(0, 0, 3.44, 1.43, 1.36)
    }
    targets.push(
      [-4.8, 2, 6],
      [4.8, 2, 3],
      [-2, 2, -5],
      [5, 2, -11],
      [0, 2, -18],
      [7, 1, 11],
      [-7, 1, -4],
    )
  }
  if (id === 'school') school()
  else if (id === 'market') market()
  else if (id === 'desert') outpost()
  else if (id === 'factory') factory()
  else if (id === 'ice') ice()
  else tunnel()
  const marketPaint = id === 'market' && new T.MeshLambertMaterial({ vertexColors: true })
  for (const [key, parts] of batches) {
    const mat =
      marketPaint && key < 0
        ? marketPaint
        : new T.MeshLambertMaterial(key < 0 ? { vertexColors: true } : { map: textures[key] })
    if (id === 'tunnel' && key === 1) mat.alphaTest = 0.5
    if (id === 'ice' && key === 0) {
      mat.customProgramCacheKey = () => 'ice'
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          '#include <map_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.49,.81,.94), .76);',
        )
      }
    }
    if ((id === 'market' && key === 0) || (desert && key === 1)) {
      const wash = desert ? 'vec3(.88,.51,.236)' : 'vec3(.774,.691,.56)'
      mat.customProgramCacheKey = () => id
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          '#include <map_fragment>\n diffuseColor.rgb = mix(diffuseColor.rgb, ' + wash + ', .68);',
        )
      }
    }
    if (id === 'school' && key === 0) {
      // Retain atlas colours but soften fine joints and wood grain.
      mat.onBeforeCompile = (shader) => {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 wash = vMapUv.x > .74 ? vec3(.64,.235,.152) :
            vMapUv.x < .19 ? vec3(.79,.673,.556) : diffuseColor.rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb,wash,.62);`,
        )
      }
    }
    const mesh = new T.Mesh(mergeGeometries(parts), mat)
    if (id === 'market' && key === 0) mesh.renderOrder = 1
    mesh.castShadow = mesh.receiveShadow = true
    scene.add(mesh)
    surfaces.push(mesh)
  }
  function walkable(x, z) {
    return (
      Math.abs(x) < X - 0.39 &&
      Math.abs(z) < Z - 0.39 &&
      !blocks.some(
        ({ min, max }) =>
          x > min.x - 0.26 && x < max.x + 0.26 && z > min.z - 0.26 && z < max.z + 0.26,
      )
    )
  }
  const ray = new T.Ray(),
    hit = new T.Vector3()
  function fitCamera(target, eye) {
    ray.origin.copy(target)
    ray.direction.subVectors(eye, target).normalize()
    let d = eye.distanceTo(target)
    for (const b of blocks) {
      if (ray.intersectBox(b, hit)) d = Math.min(d, Math.max(0.55, target.distanceTo(hit) - 0.12))
    }
    if (id !== 'desert') {
      for (const [axis, size] of [
        ['x', X],
        ['z', Z],
      ]) {
        const v = ray.direction[axis]
        if (Math.abs(v) > 0.0001)
          d = Math.min(d, Math.max(0.55, (Math.sign(v) * (size - 0.28) - target[axis]) / v))
      }
    }
    ray.at(d, eye)
  }
  return {
    spawn: [0, 0, 11],
    targets,
    surfaces,
    walkable,
    groundHeight: () => 0,
    time: { value: 0 },
    fitCamera,
  }
}
