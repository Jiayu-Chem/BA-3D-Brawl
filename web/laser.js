import * as T from 'three'

// The marker and the column share the same centre, radius and EX clock.
export function createLaser(scene, arena, config, hostile, impact) {
  const radius = config.laserRadius
  const duration = config.laserDuration ?? 2
  const interval = config.laserInterval ?? 0.2
  const tail = 0.4
  const maxTicks = Math.floor((duration - 1e-6) / interval) + 1
  const root = new T.Group()
  root.name = 'ArisuLaser'
  root.visible = false
  scene.add(root)
  const uniforms = {
    charge: { value: 0 },
    age: { value: -1 },
    duration: { value: duration },
    tint: { value: new T.Color(hostile ? 0xff493c : 0x078aff) },
  }
  function layer(geometry, vertexShader, fragmentShader) {
    const mesh = new T.Mesh(
      geometry,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms,
        vertexShader,
        fragmentShader,
      }),
    )
    mesh.renderOrder = 3
    root.add(mesh)
    return mesh
  }
  const marker = layer(
    new T.PlaneGeometry(radius * 2.04, radius * 2.04, 40, 40).rotateX(-Math.PI / 2),
    `varying vec2 p;
    void main() {
      p = (uv - .5) * 2.04;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }`,
    `varying vec2 p;
    uniform vec3 tint;
    uniform float charge, age, duration;
    float line(float d, float width) {
      return 1. - smoothstep(width, width + max(.001, fwidth(d)), abs(d));
    }
    void main() {
      float r = length(p);
      if (r > 1.) discard;
      float a = atan(p.y, p.x);
      float ticks = step(.72, fract(a * 24. / 3.14159)) * line(r - .90, .034);
      float crosshair = line(min(abs(p.x), abs(p.y)), .006) * step(r, .26);
      float ring = max(line(r - .98, .016), line(r - .17, .009));
      float pulse = line(r - mix(.82, .17, charge), .012);
      float mark = max(max(ticks, crosshair), max(ring, pulse));
      vec3 color = mix(tint, vec3(.88, 1., 1.), mark * .84);
      float opacity = .32 + .25 * r * r + .15 * charge + .62 * mark;
      if (age >= 0.) {
        float shock = line(r - min(1., .18 + 2.6 * age), .045) * (1. - smoothstep(.1, .45, age));
        float wave = line(r - (.2 + .75 * fract(age * 1.5)), .018) * step(age, duration);
        color = mix(vec3(.02,.36,1.), vec3(.75,1.,1.), max(max(shock, wave), mark));
        opacity = (.6 + shock + wave * .7 + mark) * (1. - smoothstep(duration, duration + .4, age));
      }
      gl_FragColor = vec4(color, min(1., opacity));
      #include <colorspace_fragment>
    }`,
  )
  marker.position.y = 0.035
  const beam = layer(
    new T.CylinderGeometry(1, 1, 1, 64, 1, true).translate(0, 0.5, 0),
    `varying vec3 n, eye;
    varying vec2 coord;
    void main() {
      vec4 view = modelViewMatrix * vec4(position, 1.);
      eye = cameraPosition - (modelMatrix * vec4(position, 1.)).xyz;
      n = normal;
      coord = uv;
      gl_Position = projectionMatrix * view;
    }`,
    `varying vec3 n, eye;
    varying vec2 coord;
    uniform float age, duration;
    void main() {
      float facing = abs(dot(normalize(n.xz), normalize(eye.xz)));
      float d = sqrt(max(0., 1. - facing * facing));
      float streak = pow(.5 + .5 * cos(138.23 * coord.x + age * 6.), 12.);
      float wave = .5 + .5 * sin(coord.y * 70. + age * 42.);
      float core = 1. - smoothstep(.09, .38, d);
      vec3 blue = mix(vec3(.005,.08,1.), vec3(.02,.8,1.), 1.-smoothstep(.33,.72,d));
      vec3 color = mix(blue, vec3(.88,1.,1.), core);
      color += streak * (.16 + .5 * wave) + .6 * exp(-coord.y * 50.);
      float glow = 1. - smoothstep(.42, 1., d);
      float opacity = (glow + .55 * streak + .2 * wave) * (1.-smoothstep(duration, duration + .35, age));
      gl_FragColor = vec4(color, min(1., opacity));
      #include <colorspace_fragment>
    }`,
  )
  beam.material.side = T.DoubleSide
  beam.material.forceSinglePass = true
  beam.renderOrder = 4
  // A short burst of blue-white fragments traces the expanding shock front.
  const sparks = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({ transparent: true, depthWrite: false }),
    32,
  )
  sparks.frustumCulled = false
  sparks.renderOrder = 5
  root.add(sparks)
  const fragment = new T.Object3D()
  const velocities = Array.from({ length: sparks.count }, (_, i) => {
    const a = i * 2.4
    const speed = radius * (1.3 + 0.7 * Math.sin(7 * i))
    sparks.setColorAt(i, new T.Color(i % 3 ? 0xcaffff : 0x228aff))
    return new T.Vector3(speed * Math.cos(a), 3 + (i % 5), speed * Math.sin(a))
  })
  function splash(age) {
    sparks.visible = age >= 0 && age < duration + 0.35
    if (!sparks.visible) return
    const fade = 1 - T.MathUtils.smoothstep(age, duration, duration + 0.35)
    sparks.material.opacity = fade
    velocities.forEach((v, i) => {
      const t = (age + (i % 5) * 0.11) % 0.55
      fragment.position.copy(v).multiplyScalar(t)
      fragment.position.x += v.x * 0.24
      fragment.position.z += v.z * 0.24
      fragment.position.y = Math.max(0, fragment.position.y - 7 * t * t)
      fragment.scale.set(0.03, 0.03, 0.16 + 0.06 * (i % 4)).multiplyScalar(fade * (1 - t / 0.55))
      fragment.lookAt(
        fragment.position.x + v.x,
        fragment.position.y + v.y - 14 * t,
        fragment.position.z + v.z,
      )
      fragment.updateMatrix()
      sparks.setMatrixAt(i, fragment.matrix)
    })
    sparks.instanceMatrix.needsUpdate = true
  }
  let ticks = 0,
    placed = false,
    clock = 0,
    castId = 0
  function preview(point) {
    root.visible = true
    root.position.copy(point)
    root.position.y = arena?.groundHeight(point.x, point.z) ?? 0
    if (arena) {
      const positions = marker.geometry.attributes.position
      for (let i = 0; i < positions.count; i++) {
        const y = arena.groundHeight(point.x + positions.getX(i), point.z + positions.getZ(i))
        positions.setY(i, y - root.position.y)
      }
      positions.needsUpdate = true
    }
    uniforms.charge.value = 0
    uniforms.age.value = -1
    sparks.visible = beam.visible = placed = false
    ticks = clock = 0
  }
  function place(point) {
    preview(point)
    placed = true
    castId++
  }
  function update(elapsed) {
    if (!root.visible) return 1
    clock = elapsed
    const age = elapsed - config.laserDelay
    uniforms.age.value = age
    uniforms.charge.value = Math.min(1, elapsed / config.laserDelay)
    // Drop the leading edge to the floor just as damage resolves.
    beam.visible = age > -0.32
    beam.position.y = Math.max(0, -age * 34)
    const width =
      radius *
      (0.24 + 0.76 * T.MathUtils.smoothstep(age, -0.03, 0.07)) *
      (1 - 0.96 * T.MathUtils.smoothstep(age, duration, duration + 0.35))
    beam.scale.set(width, 36, width)
    splash(age)
    while (ticks < maxTicks && age >= ticks * interval) {
      ticks++
      impact(root.position)
    }
    if (age < duration + tail) return 0
    root.visible = false
    placed = false
    return 1
  }
  return {
    preview,
    place,
    get placed() {
      return placed
    },
    get castId() {
      return castId
    },
    get center() {
      return root.position
    },
    radius,
    get hazard() {
      return placed && clock < config.laserDelay + duration
    },
    get windup() {
      return placed ? Math.max(0, config.laserDelay - clock) : 0
    },
    get remaining() {
      return placed ? Math.max(0, config.laserDelay + duration - clock) : 0
    },
    get clock() {
      return clock
    },
    step(dt) {
      if (!placed) return 1
      clock += dt
      return update(clock)
    },
    clear() {
      root.visible = false
      placed = false
      ticks = clock = 0
    },
    update,
  }
}

// Ground circle target indicator for Hoshino 02 EX dash.
export function createDashMarker(scene, arena, radius = 0.65) {
  const uniforms = { time: { value: 0 } }
  const geometry = new T.PlaneGeometry(radius * 2.1, radius * 2.1, 20, 20).rotateX(-Math.PI / 2)
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: `varying vec2 p;
    void main() {
      p = (uv - .5) * 2.1;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }`,
    fragmentShader: `varying vec2 p;
    uniform float time;
    float line(float d, float width) {
      return 1. - smoothstep(width, width + max(.001, fwidth(d)), abs(d));
    }
    void main() {
      float r = length(p);
      if (r > 1.) discard;
      float ring = max(line(r - .95, .045), line(r - .16, .03));
      float pulse = line(r - (.25 + .65 * fract(time * 1.1)), .025);
      float a = atan(p.y, p.x);
      float ticks = step(.72, fract(a * 8. / 3.14159)) * line(r - .82, .04);
      float mark = max(max(ring, pulse * .65), ticks * .85);
      vec3 color = mix(vec3(.06, .66, 1.), vec3(.86, 1., 1.), mark * .85);
      float alpha = .22 + .18 * r * r + .68 * mark;
      gl_FragColor = vec4(color, min(1., alpha));
      #include <colorspace_fragment>
    }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'HoshinoDashMarker'
  mesh.visible = false
  mesh.renderOrder = 3
  mesh.position.y = 0.035
  scene.add(mesh)
  return {
    mesh,
    place(point) {
      mesh.visible = true
      mesh.position.x = point.x
      mesh.position.z = point.z
      const baseY = arena?.groundHeight(point.x, point.z) ?? 0
      mesh.position.y = baseY + 0.035
      if (arena) {
        const positions = geometry.attributes.position
        for (let i = 0; i < positions.count; i++) {
          const y = arena.groundHeight(point.x + positions.getX(i), point.z + positions.getZ(i))
          positions.setY(i, y - baseY)
        }
        positions.needsUpdate = true
      }
    },
    tick(dt) {
      if (mesh.visible) uniforms.time.value += dt
    },
    clear() {
      mesh.visible = false
      uniforms.time.value = 0
    },
  }
}
