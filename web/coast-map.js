import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
export async function buildCoast(scene, renderer) {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  scene.background = new T.Color(0x7ed4ff)
  scene.fog = new T.FogExp2(0xb9edff, 0.022)
  const sun = new T.DirectionalLight(0xfff4df, 2.1)
  sun.position.set(21, 36, 15)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {
    left: -34,
    right: 34,
    top: 34,
    bottom: -34,
    near: 0.1,
    far: 90,
  })
  sun.shadow.normalBias = 0.018
  sun.shadow.bias = -0.0002
  scene.add(sun, new T.HemisphereLight(0xfffaff, 0xb0c3ff, 1.65))
  const loader = new T.TextureLoader()
  const [beach, resort, leaf, water] = await Promise.all(
    [
      'sb_beach_01_altas_01',
      'sb_02_resort_01',
      'sb_02_resort_yaja_01',
      'sb_02_resort_01_water_01',
    ].map((n) => loader.loadAsync('/coast/' + n + '.png')),
  )
  // Mask the adjacent narrow leaf and fern before mipmaps are generated.
  const cutout = document.createElement('canvas')
  cutout.width = cutout.height = 512
  const ctx = cutout.getContext('2d')
  ctx.beginPath()
  for (const [x, y] of [
    [318, 281],
    [347, 253],
    [365, 238],
    [394, 243],
    [414, 289],
    [433, 350],
    [430, 432],
    [414, 511],
    [328, 511],
    [315, 406],
  ])
    ctx.lineTo(x, y)
  ctx.closePath()
  ctx.clip()
  ctx.drawImage(leaf.image, 0, 0)
  leaf.image = cutout

  water.wrapS = water.wrapT = T.RepeatWrapping
  // UV windows measured on 600px atlas previews, from the top left.
  function tile(tex, x, y, w, h) {
    const t = tex.clone()
    t.colorSpace = T.SRGBColorSpace
    t.offset.set(x / 600, 1 - (y + h) / 600)
    t.repeat.set(w / 600, h / 600)
    t.anisotropy = 4
    t.needsUpdate = true
    return new T.MeshLambertMaterial({
      map: t,
      side: T.DoubleSide,
      alphaTest: tex === leaf ? 0.45 : 0,
    })
  }
  const wood = tile(beach, 77, 4, 69, 41),
    siding = tile(resort, 153, 114, 81, 33),
    brick = tile(beach, 507, 302, 90, 90),
    floor = tile(resort, 1, 1, 147, 147),
    sign = tile(resort, 2, 314, 71, 59),
    palmLeaf = tile(leaf, 368, 278, 141, 322)
  const white = 0xfff9e7,
    coral = 0xff604e,
    blue = 0x139cbe,
    navy = 0x224d6a,
    yellow = 0xffc53d
  const batches = new Map(),
    colors = new Map()
  function add(g, m, x, y, z, rx = 0, ry = 0, rz = 0) {
    if (typeof m === 'number') {
      if (!colors.has(m)) colors.set(m, new T.MeshLambertMaterial({ color: m }))
      m = colors.get(m)
    }
    g.applyMatrix4(
      new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z),
    )
    if (!batches.has(m)) batches.set(m, [])
    batches.get(m).push(g.index ? g.toNonIndexed() : g)
  }
  function box(m, x, y, z, w, h, d, ...r) {
    add(new T.BoxGeometry(w, h, d), m, x, y, z, ...r)
  }
  function pole(m, x, y, z, r, h, rt = r) {
    add(new T.CylinderGeometry(rt, r, h, 12), m, x, y, z)
  }
  function ball(m, x, y, z, w, h = w, d = w) {
    add(new T.SphereGeometry(1, 12, 8).scale(w, h, d), m, x, y, z)
  }

  // A continuous sand and sea surface receives shadows from both shore and pier.
  const time = { value: 0 }
  const shore = new T.MeshLambertMaterial()
  shore.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { clock: time, caustics: { value: water } })
    s.vertexShader =
      'varying vec2 coast;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ncoast=position.xz;',
      )
    s.fragmentShader =
      'varying vec2 coast;uniform float clock;uniform sampler2D caustics;\n' +
      s.fragmentShader.replace(
        '#include <color_fragment>',
        `
 vec2 p=coast;
 // Skip animated water and sand detail beyond the playable perimeter.
 float outer=max(abs(p.y)-26.,abs(p.x)-24.);
 if(outer>6.){
   diffuseColor.rgb=vec3(.46,.82,.99);
 }else{
 float t=clock*.48;
 float f=texture2D(caustics,p*.14+vec2(t*.05,0.)).r;
 float g=texture2D(caustics,p*.25+vec2(0.,t*.045)).g;
 float d=p.x-9.4+.65*sin(p.y*.67)+.23*sin(p.y*1.7)+.19*sin(t*2.+p.y)+.10*f;
 vec3 sand=mix(vec3(1.,.795,.515),vec3(.91,.61,.33),smoothstep(-.68,-.22,d));
 sand*=.945+.09*texture2D(caustics,p*.38).b+.025*texture2D(caustics,p*1.2).r;
 vec3 sea=mix(vec3(.24,.98,.91),vec3(.008,.39,.82),smoothstep(-1.,8.,d));
 sea+=.32*smoothstep(.68,.94,f*g)+.09*f;
 sea+=.38*smoothstep(.91,.99,texture2D(caustics,p*vec2(.8,.23)+t*.06).r)*smoothstep(.55,.92,g);
 float foam=1.-smoothstep(.035,.16,abs(d-.08*g));
 foam+=smoothstep(.75,.94,f)*max(0.,1.-abs(d-.35));
 foam+=.55*(1.-smoothstep(.02,.06,abs(d-1.2-.25*sin(p.y*2.+t)+.13*f)))*g;
 diffuseColor.rgb=mix(mix(sand,sea,smoothstep(-.02,.04,d)),vec3(1.),min(1.,foam));
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.46,.82,.99),smoothstep(0.,6.,outer));
 }
 `,
      )
  }
  add(new T.PlaneGeometry(112, 112).rotateX(-Math.PI / 2), shore, 0, 0, 0)
  // Surf shop and terracotta terrace
  for (let i = 0; i < 5; i++)
    for (let j = 0; j < 4; j++) box(floor, -7 + i * 2, 0.08, -5 + j * 2, 2, 0.16, 2)
  for (let i = 0; i < 10; i++) box(brick, -7.5 + i, 0.085, 2.05, 1, 0.17, 0.18)
  box(blue, -3.5, 1.55, -3, 6, 2.8, 3.6)
  for (let i = 0; i < 11; i++) {
    box(siding, -3.5, 0.27 + i * 0.235, -1.19, 6, 0.22, 0.06)
    box(white, -0.49, 0.27 + i * 0.235, -3, 0.06, 0.22, 3.6)
  }
  for (const x of [-6.5, -0.5]) for (const z of [-1.16, -4.82]) box(blue, x, 1.63, z, 0.18, 3, 0.18)
  box(navy, -3.6, 1.83, -1.12, 4.7, 1.48, 0.12)
  for (let i = 0; i < 4; i++) {
    box(0x367996, -5.26 + i * 1.11, 1.85, -1.04, 1.04, 1.26, 0.05)
    box(white, -5.26 + i * 1.11, 2.45, -1, 1.1, 0.06, 0.06)
  }
  box(wood, -3.6, 1.13, -0.88, 5, 0.14, 0.75)
  for (let i = 0; i < 9; i++)
    pole([blue, coral, yellow][i % 3], -5.6 + i * 0.21, 1.34, -0.85, 0.075, 0.28, 0.096)
  for (let i = 0; i < 5; i++) {
    const x = -5.6 + i
    pole(navy, x, 0.49, 0.06, 0.05, 0.65)
    pole(navy, x, 0.2, 0.06, 0.22, 0.08)
    pole(coral, x, 0.84, 0.06, 0.3, 0.12)
    pole(white, x, 0.76, 0.06, 0.28, 0.055)
  }
  for (let i = 0; i < 15; i++) {
    const m = i % 2 ? white : blue,
      x = -6.3 + i * 0.4
    box(m, x, 2.86, -0.61, 0.4, 0.09, 1.4, 0.32)
    box(m, x, 2.53, 0.045, 0.4, 0.26, 0.08)
  }
  for (const side of [-1, 1]) {
    box(coral, -3.5, 3.5, -3 + side * 1.14, 6.8, 0.17, 2.57, side * 0.44)
    for (let i = 0; i < 35; i++)
      box(0xe64d39, -6.86 + i * 0.198, 3.59, -3 + side * 1.14, 0.045, 0.06, 2.57, side * 0.44)
    box(white, -3.5, 2.94, -3 + side * 2.3, 6.96, 0.16, 0.17)
  }
  box(white, -3.5, 4.08, -3, 7, 0.16, 0.18)
  for (let i = 0; i < 9; i++)
    for (let side of [-1, 1])
      box(blue, -3.5 + side * 3, 3 + i * 0.11, -3, 0.12, 0.12, 4.2 - i * 0.44)
  // Follow the curved sign silhouette instead of displaying adjacent atlas fragments.
  const badge = new T.Shape()
  badge.moveTo(0, 0)
  badge.lineTo(1, 0)
  badge.lineTo(1, 0.65)
  badge.lineTo(0.86, 0.65)
  badge.bezierCurveTo(0.72, 1.08, 0.28, 1.08, 0.14, 0.65)
  badge.lineTo(0, 0.65)
  badge.closePath()
  add(new T.ShapeGeometry(badge).scale(2, 1.65, 1), sign, -4.5, 2.98, -0.58)
  box(wood, -3.5, 3.38, -0.68, 2, 0.84, 0.18)
  for (const x of [-4.16, -2.84]) box(wood, x, 3.28, -0.92, 0.12, 0.13, 0.5)
  box(blue, -0.423, 1.7, -3, 0.12, 1.54, 2.14)
  for (let i = 0; i < 3; i++) {
    box(0x4489a7, -0.35, 1.7, -3 + (i - 1) * 0.68, 0.04, 1.36, 0.61)
    box(white, -0.31, 1.86, -3 + (i - 1) * 0.68, 0.04, 0.06, 0.65)
  }
  box(wood, -0.3, 0.94, -3, 0.32, 0.12, 2.38)
  for (let i = 0; i < 4; i++) {
    pole(coral, -0.25, 1.1, -3.8 + i * 0.5, 0.1, 0.2, 0.14)
    ball(0x7ebc4b, -0.25, 1.26, -3.8 + i * 0.5, 0.14, 0.17, 0.14)
  }
  for (let i = 0; i < 4; i++) {
    const x = -5.6 + i * 0.42
    pole(white, x, 1.495, -0.85, 0.099, 0.045)
    pole(coral, x, 1.58, -0.85, 0.012, 0.18)
  }
  // Bunting at the entry to the jetty
  for (let z of [-5.15, -2.85]) pole(wood, 6.35, 1.7, z, 0.055, 3.4)
  for (let i = 0; i < 9; i++) {
    const z = -5.15 + ((i + 0.5) * 2.3) / 9,
      y = 3.32 - 0.33 * Math.sin((Math.PI * (i + 0.5)) / 9)
    box(white, 6.35, y, z, 0.022, 0.022, 0.29, 0.45 * Math.cos((Math.PI * (i + 0.5)) / 9))
    const flag = new T.ConeGeometry(0.124, 0.32, 4)
    add(flag, [coral, yellow, blue, white][i % 4], 6.35, y - 0.16, z, Math.PI)
  }
  for (let i = 0; i < 4; i++) {
    let x = -0.03 + i * 0.53
    const uv = [
      [151, 320, 30, 95],
      [186, 307, 32, 109],
      [222, 307, 32, 108],
      [257, 305, 33, 110],
    ][i]
    const m = tile(beach, ...uv)
    const geom = new T.SphereGeometry(1, 24, 16)
    const pos = geom.attributes.position
    for (let j = 0; j < pos.count; j++)
      geom.attributes.uv.setXY(j, 0.5 + 0.49 * pos.getX(j), 0.5 + 0.49 * pos.getY(j))
    add(geom.scale(0.265, 1.02, 0.078), m, x, 1.18, -0.9, -0.22, 0.12, -0.12)
  }
  box(wood, 0.74, 1.4, -1.08, 2.3, 0.14, 0.18)
  for (let x of [-0.34, 1.85]) box(wood, x, 0.83, -1.08, 0.12, 1.45, 0.13)
  // The first five boards and the player share the same slope.
  const pierStart = 6,
    pierEnd = 22.91,
    deck = 0.385,
    ramp = 1.8
  function pierHeight(x) {
    return deck * T.MathUtils.clamp((x - pierStart) / ramp, 0, 1)
  }
  for (let i = 0; i < 47; i++) {
    const x = pierStart + (i + 0.5) * 0.36
    const tilt = i < 5 ? Math.atan(deck / ramp) : 0
    box(
      wood,
      x,
      pierHeight(x) - 0.075 / Math.cos(tilt),
      -4,
      0.355 / Math.cos(tilt),
      0.15,
      2.45,
      0,
      0,
      tilt,
    )
  }
  for (let i = 0; i < 9; i++)
    for (let z of [-5.15, -2.85]) {
      let x = 6.35 + i * 2.02
      pole(wood, x, 0.59, z, 0.13, 1.18)
      pole(white, x, 1.08, z, 0.14, 0.13)
      if (i < 8) box(white, x + 1.01, 0.85, z, 2, 0.06, 0.06)
    }
  for (let x of [10.39, 18.47]) {
    add(new T.TorusGeometry(0.36, 0.095, 10, 32), coral, x, 0.68, -2.68)
    for (let j of [-1, 1]) {
      box(white, x + j * 0.36, 0.68, -2.68, 0.207, 0.13, 0.21)
      box(white, x, 0.68 + j * 0.36, -2.68, 0.13, 0.207, 0.21)
    }
  }
  // Mark the playable perimeter. Keep the opening between the pier rails clear.
  const west = -21.4,
    limit = 25.4,
    clearance = 0.4
  function shoreline(z) {
    return 9.4 - 0.65 * Math.sin(z * 0.67) - 0.23 * Math.sin(z * 1.7)
  }
  function fence(points, rope = false) {
    for (const [i, [x, z]] of points.entries()) {
      pole(wood, x, 0.46, z, 0.085, 0.92)
      pole(rope ? coral : white, x, 0.85, z, 0.09, 0.1)
      if (!i) continue
      const [a, b] = points[i - 1]
      const length = Math.hypot(x - a, z - b),
        yaw = Math.atan2(b - z, x - a)
      for (const y of rope ? [0.65] : [0.35, 0.72]) {
        box(
          rope ? white : wood,
          (x + a) / 2,
          y,
          (z + b) / 2,
          length,
          rope ? 0.045 : 0.13,
          0.055,
          0,
          yaw,
        )
      }
    }
  }
  const row = (n, point) => Array.from({ length: n + 1 }, (_, i) => point(i / n))
  fence(row(26, (t) => [west, limit * (2 * t - 1)]))
  for (const side of [-1, 1]) {
    const end = side * limit
    fence(row(16, (t) => [T.MathUtils.lerp(west, shoreline(end), t), end]))
    fence(
      row(side < 0 ? 16 : 22, (t) => {
        const z = T.MathUtils.lerp(end, -4 + side * 1.15, t)
        return [shoreline(z), z]
      }),
      true,
    )
  }
  for (const z of [-5.15, -2.85]) pole(wood, pierEnd, 0.59, z, 0.11, 1.18)
  for (const y of [0.69, 1.03]) box(white, pierEnd, y, -4, 0.065, 0.065, 2.3)
  // Fronds bend over the crown, with the leaf mask cut out of the original atlas.
  const blocks = [
    [-6.91, -0.08, -5.2, -0.77, 4.3],
    [-6.2, -1, -1, 0.64, 1.4],
    [-0.7, 2.24, -1.52, -0.15, 2.2],
    [5.94, 23, -5.58, -4.72, 1.2],
    [5.94, 23, -3.28, -2.42, 1.2],
  ]
  function palm(x, z, h) {
    blocks.push([x - 0.52, x + 0.56, z - 0.52, z + 0.52, h])
    for (let i = 0; i < 16; i++)
      pole(
        i % 2 ? 0xad6742 : 0xbb7950,
        x + 0.46 * (i / 16) ** 2,
        ((i + 0.5) * h) / 16,
        z,
        0.22 - i * 0.005,
        h / 15,
        0.19 - i * 0.005,
      )
    for (let i = 0; i < 13; i++) {
      const a = i * 2.4,
        len = i < 8 ? 2.5 : 1.93
      const geom = new T.PlaneGeometry(1.02, len, 6, 16),
        v = geom.attributes.position
      for (let k = 0; k < v.count; k++) {
        const u = 0.5 + v.getY(k) / len
        v.setXYZ(
          k,
          v.getX(k),
          Math.sin(u * 2.9) * 0.76 - u * (i < 8 ? 0.89 : -0.32) - Math.abs(v.getX(k)) * 0.54,
          u * len,
        )
      }
      geom.computeVertexNormals()
      add(geom, palmLeaf, x + 0.46, h, z, 0, a)
    }
    for (let i = 0; i < 4; i++)
      ball(
        0x92552d,
        x + 0.46 + 0.25 * Math.cos(i * 1.57),
        h - 0.16,
        z + 0.25 * Math.sin(i * 1.57),
        0.19,
      )
  }
  for (const a of [
    [-7.36, 0.9, 5.1],
    [-9, -4, 6.3],
    [1, -6.8, 5.4],
    [-6.8, 7, 4.7],
    [-11, 5, 5.8],
    [2, -11, 5.1],
    [-4, -10, 6],
    [-10, -12, 5],
    [-2, 16, 5],
    [7.4, 15, 5.7],
    [6, -14, 5.4],
    [-7, -16, 6],
    [-18, -21, 5.4],
    [-12, -17, 5],
    [-19, -6, 5.7],
    [-16, 7, 5.6],
    [-10, 17, 5.4],
    [-18, 22, 6],
    [6, -22, 5.4],
    [1, 22, 5.8],
  ])
    palm(...a)
  function relax(x, z, color) {
    blocks.push([x - 1.66, x + 1.66, z - 1, z + 2.08, 2.85])
    pole(wood, x, 1.23, z, 0.045, 2.46)
    for (let i = 0; i < 12; i++)
      add(
        new T.ConeGeometry(1.62, 0.66, 1, 1, true, (i * Math.PI) / 6, Math.PI / 6),
        i % 2 ? white : color,
        x,
        2.45,
        z,
      )
    ball(color, x, 2.8, z, 0.085)
    for (let s of [-1, 1]) {
      const a = x + s * 0.86
      box(wood, a, 0.27, z + 0.93, 0.86, 0.13, 1.62)
      box(wood, a, 0.61, z - 0.18, 0.86, 0.13, 0.93, 0.8)
      for (let i = -2; i <= 2; i++) {
        box(i % 2 ? white : color, a + i * 0.155, 0.36, z + 0.93, 0.155, 0.075, 1.56)
        box(i % 2 ? white : color, a + i * 0.155, 0.68, z - 0.12, 0.155, 0.075, 0.92, 0.8)
      }
      for (let u of [-0.33, 0.33])
        for (let v of [0.3, 1.54]) box(wood, a + u, 0.13, z + v, 0.09, 0.26, 0.1)
    }
    pole(wood, x, 0.3, z + 0.98, 0.07, 0.6)
    pole(white, x, 0.61, z + 0.98, 0.32, 0.07)
    pole(coral, x, 0.75, z + 0.98, 0.064, 0.23, 0.09)
  }
  relax(-4.1, 9.8, coral)
  relax(5.6, 12.1, blue)
  relax(1, 13.2, yellow)
  relax(-3, -15, coral)
  // Low cover lines leave openings at both ends. Mesh and collision use the same footprint.
  const covers = []
  function cover(x, z, acrossZ = false) {
    const yaw = acrossZ ? Math.PI / 2 : 0
    const length = 2.46,
      depth = 1.2
    const halfX = (acrossZ ? depth : length) / 2 + 0.32,
      halfZ = (acrossZ ? length : depth) / 2 + 0.32
    const bounds = [x - halfX, x + halfX, z - halfZ, z + halfZ, 1.24]
    blocks.push(bounds)
    covers.push(bounds)
    function piece(m, u, y, v, w, h, d, tilt = 0) {
      box(m, x + (acrossZ ? v : u), y, z + (acrossZ ? -u : v), w, h, d, 0, yaw, tilt)
    }

    for (const u of [-0.62, 0.62]) {
      piece(wood, u, 0.59, 0, 1.19, 1.16, 1.16)
      for (const v of [-0.56, 0.56]) {
        for (const y of [0.095, 1.105]) piece(0x975735, u, y, v, 1.2, 0.15, 0.09)
        for (const side of [-1, 1]) piece(0xc08753, u + side * 0.515, 0.6, v, 0.13, 0.9, 0.095)
        piece(0xd69b61, u, 0.6, v, 1.22, 0.12, 0.11, 0.75)
      }
      for (const side of [-1, 1]) piece(navy, u + side * 0.34, 0.6, 0, 0.07, 1.21, 1.25)
      piece(u < 0 ? blue : coral, u, 1.19, 0, 0.45, 0.04, 1.19)
    }
  }
  cover(-13, 1)
  cover(-10, -9, true)
  cover(1, -18)
  cover(-17, 12, true)
  cover(-5, 19)
  const islands = new T.MeshLambertMaterial({ color: 0x529ea8 })
  for (let i = 0; i < 14; i++) {
    let a = i * 2.4,
      r = 38 + (i % 3) * 2
    ball(islands, Math.cos(a) * r, -1, Math.sin(a) * r, 5, 2 + (i % 5), 5)
  }
  for (let i = 0; i < 32; i++) {
    let x = west - 1.7 + Math.sin(i * 1.7) * 0.65,
      z = i * 1.55 - 24
    ball([0x72bc60, 0xa3cf55, 0x429d76][i % 3], x, 0.28, z, 1, 0.5 + (i % 4) * 0.25, 1)
  }

  for (let i = 0; i < 105; i++) {
    const x = 7.72 + 0.49 * Math.sin(i * 6.82) + 0.31 * Math.sin(i * 1.72),
      z = -10 + i * 0.22
    const r = 0.016 + 0.028 * (1 + Math.cos(i * 4.3))
    ball(i % 3 ? 0xf6c78f : white, x, 0.002, z, r, r * 0.32, r * 0.81)
  }
  const clouds = new T.MeshBasicMaterial({ color: white })
  for (let i = 0; i < 8; i++) {
    const x = 30 * Math.cos(i * 2.4),
      z = 30 * Math.sin(i * 2.4)
    for (let j = 0; j < 4; j++)
      ball(
        clouds,
        x + j * 1.65,
        7 + (i % 4) + 0.55 * Math.sin(j),
        z,
        2.5,
        1.1 + 0.44 * Math.sin(j),
        2.5,
      )
  }
  const surfaces = []
  for (const [m, parts] of batches) {
    const mesh = new T.Mesh(mergeGeometries(parts), m)
    mesh.castShadow = m !== shore && m !== clouds && m !== islands
    mesh.receiveShadow = true
    if (m !== clouds && m !== islands && m !== palmLeaf) surfaces.push(mesh)
    scene.add(mesh)
  }
  batches.clear()
  function walkable(x, z) {
    const onPier = x >= pierStart && x <= pierEnd - 0.32 && Math.abs(z + 4) < 0.73
    const beach =
      x >= west + clearance && x < shoreline(z) - clearance && Math.abs(z) < limit - clearance
    return (onPier || beach) && !blocks.some(([l, r, b, t]) => x > l && x < r && z > b && z < t)
  }
  function groundHeight(x, z) {
    return x >= pierStart && Math.abs(z + 4) < 0.74
      ? pierHeight(x)
      : x >= -8 && x <= 2 && z >= -6 && z <= 2.14
        ? 0.17
        : 0
  }
  const targets = [
    [4.05, 0.78, -4.5],
    [6.8, 1.35, -9],
    [1.85, 1.25, -5.6],
    ...covers.map(([l, r, b, t, h]) => [(l + r) / 2, h + 0.62, (b + t) / 2]),
  ]
  return {
    spawn: [3.5, 0, 4],
    targets,
    time,
    clouds,
    islands,
    walkable,
    groundHeight,
    pierHeight,
    covers,
    surfaces,
  }
}
