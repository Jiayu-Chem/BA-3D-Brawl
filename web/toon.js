import * as T from 'three'

// 部分显卡驱动仅能在关闭多重采样时创建 WebGL 上下文。
export function createRenderer(options) {
  try {
    return new T.WebGLRenderer(options)
  } catch (error) {
    if (!options.antialias) throw error
    return new T.WebGLRenderer({ ...options, antialias: false })
  }
}

export function createToon(toon, pixel) {
  function outline(o) {
    const mat = new T.MeshBasicMaterial({ color: 0x473445, side: T.BackSide })
    mat.onBeforeCompile = (s) => {
      s.uniforms.pixel = pixel
      s.vertexShader =
        'uniform vec2 pixel;\n' +
        s.vertexShader
          .replace('#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )', '#if 1')
          .replace(
            '#include <project_vertex>',
            `#include <project_vertex>
    gl_Position.xy-=transformedNormal.xy * pixel * gl_Position.w;
    gl_Position.z+=0.00008*gl_Position.w;`,
          )
    }
    const line = o.clone(false)
    line.name = ''
    line.material = mat
    line.position.setScalar(0)
    line.rotation.set(0, 0, 0)
    line.scale.setScalar(1)
    line.morphTargetInfluences = o.morphTargetInfluences
    line.visible = !!toon.value
    line.userData = { outline: true }
    o.add(line)
  }
  function shade(m) {
    const mat = new T.MeshBasicMaterial({
      map: m.map,
      color: m.color,
      side: m.side,
      alphaTest: m.alphaTest,
      transparent: m.transparent,
      opacity: m.opacity,
    })
    const halo = /halo/i.test(m.name),
      face = /face|eye|mouth/i.test(m.name)
    mat.customProgramCacheKey = () => [halo, face].join()
    mat.onBeforeCompile = (s) => {
      s.uniforms.toon = toon
      s.vertexShader =
        'varying vec3 vN;\n' +
        s.vertexShader
          .replace('#if defined ( USE_ENVMAP ) || defined ( USE_SKINNING )', '#if 1')
          .replace(
            '#include <defaultnormal_vertex>',
            '#include <defaultnormal_vertex>\nvN=transformedNormal;',
          )
      s.fragmentShader =
        'varying vec3 vN; uniform float toon;\n' +
        s.fragmentShader.replace(
          '#include <opaque_fragment>',
          `
   vec3 n=normalize(vN)*(gl_FrontFacing?1.:-1.);
   float lit=smoothstep(-.12,-.04,dot(n,normalize(vec3(-.42,.78,.65))));
   vec3 cel=mix(vec3(.70,.72,.84),vec3(1.035),lit);
   cel*=mix(.70,1.,smoothstep(.04,.22,abs(n.z)));
   outgoingLight=mix(outgoingLight,${halo ? 'outgoingLight*1.45+vec3(.09)' : face ? 'outgoingLight' : 'outgoingLight*cel'},toon);
   #include <opaque_fragment>`,
        )
    }
    m.dispose()
    return mat
  }
  return { outline, shade }
}
