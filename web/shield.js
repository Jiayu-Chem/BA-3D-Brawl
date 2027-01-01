import * as T from 'three'

// Sky-blue Fresnel energy sphere wrapping a shielded character.
export function createShieldBubble() {
  const uniforms = {
    time: { value: 0 },
    ratio: { value: 1 },
  }
  const geometry = new T.SphereGeometry(0.76, 36, 24)
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: T.FrontSide,
    uniforms,
    vertexShader: `
      varying vec3 vNormal, vEye;
      varying vec2 vUv;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vEye = normalize(cameraPosition - worldPos.xyz);
        vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float time, ratio;
      varying vec3 vNormal, vEye;
      varying vec2 vUv;
      void main() {
        float fresnel = pow(1.0 - max(0.0, abs(dot(normalize(vNormal), normalize(vEye)))), 2.1);
        float scan = 0.06 * (0.5 + 0.5 * sin(vUv.y * 42.0 - time * 3.0));
        float band = smoothstep(0.0, 0.15, abs(sin((vUv.y * 9.0 + vUv.x * 6.0) * 3.14159)));
        float lattice = (1.0 - band) * 0.10;
        vec3 base = vec3(0.32, 0.80, 1.0);
        vec3 rim = vec3(0.72, 0.94, 1.0);
        vec3 color = mix(base, rim, fresnel);
        float alpha = (0.11 + 0.52 * fresnel + scan + lattice) * (0.55 + 0.45 * ratio);
        gl_FragColor = vec4(color, min(0.78, alpha));
        #include <colorspace_fragment>
      }
    `,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'ShieldBubble'
  mesh.visible = false
  mesh.renderOrder = 6
  return {
    mesh,
    update(unit, dt = 0, kneel = false) {
      const active = (unit.armorPoints ?? 0) > 0
      mesh.visible = active
      if (!active) return
      uniforms.time.value += dt
      const max = Math.max(unit.armorMax || 0, unit.armorPoints)
      uniforms.ratio.value = max > 0 ? unit.armorPoints / max : 0
      const pulse = 1 + 0.015 * Math.sin(uniforms.time.value * 4)
      mesh.position.y = kneel ? 0.56 : 0.72
      mesh.scale.set(pulse, (kneel ? 0.92 : 1.16) * pulse, pulse)
    },
  }
}
