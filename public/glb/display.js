import { atmosphere, screen, lighting, blur, meter, finish } from './shaders.js'

// Linear sunlight, shared by the sky, atmospheric scattering and Pecos direct light.
export const solar = [[3.48,3.01,2.47],[4.02,2.05,.86],[.04,.07,.16]]

const scans = {
  brick: [1.16, .94, .74], oak: [1.6, 1.6, 1.3], shingle: [3, 3, 1],
  grass: [1.65, 1.65, .48], tile: [2, 2, 1.3], rug: [1, 1, 0],
}

export async function loadScans(T) {
  const loader = new T.TextureLoader()
  const maps = {}
  async function load(name) {
    try {
      const t = await loader.loadAsync(new URL('./textures/' + name + '.webp', import.meta.url).href)
      t.wrapS = t.wrapT = T.RepeatWrapping
      t.anisotropy = 4
      if (!name.endsWith('-n')) t.colorSpace = T.SRGBColorSpace
      maps[name] = t
    } catch {
      console.warn('Missing display texture', name)
    }
  }
  await Promise.all([load('sky'), ...Object.entries(scans).flatMap(([name, [, , power]]) =>
    power ? [load(name), load(name + '-n')] : [load(name)])])
  return maps
}

export function surface(mesh, m) {
  if (m.map || m.normalMap || m.bumpMap || m.transparent || m.vertexColors || m.metalness > .25 ||
      m.emissive?.getHex() || !mesh.geometry.attributes.normal) return
  const name = m.name || mesh.name
  const label = name.toLowerCase()
  // Match short finish names as words, including in camelCase and snake_case.
  const words = name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[\d_-]+/g, ' ').toLowerCase()
  if (/marble|granite|quartz|counter/.test(label)) return 'marble'
  if (/walnut|stain|mahogany|cherry|maple|beam|cabinet|ebony/.test(label)) return 'walnut'
  if (/foliage|leaf|leaves|shrub|bush|hedge|plant|grass2/.test(label)) return 'foliage'
  if (/\b(water|pool|poolwater)\b/.test(words) && !/deck|tile|coping|patio|lounger|house|wall/.test(label)) return 'water'
  if (/fabric|linen|velvet|drape|curtain/.test(label)) return 'fabric'
  if (/\b(art|artwork|painting|canvas)\b/.test(words) && mesh.geometry.attributes.uv) return 'art'
  if (/cast\s+stone|concrete|mortar|stucco/.test(words)) return 'stone'
  if (/ashlar|masonry|rock|stone/.test(label) && !/limestone|sandstone/.test(label)) return 'ashlar'
  if (/\b(paint|painted|plaster|drywall|ivory|cream|wall|walls)\b/.test(words) && !/brick|tile|limestone|sandstone|rug|carpet|oak|wood|parquet|teak/.test(label)) return 'paint'
  if (/brick/.test(label)) return 'brick'
  if (/shingle|slate|roof/.test(label)) return 'shingle'
  if (/grass|lawn|turf/.test(label)) return 'grass'
  if (/tile|limestone|pav(e|ing)|sandstone/.test(label)) return 'tile'
  if (/rug|carpet/.test(label) && mesh.geometry.attributes.uv) return 'rug'
  if (/oak|wood|parquet|teak/.test(label) || m.color.getHex() === 0xc49a70) return 'oak'
  // Older generated tours often have no material names. Restrict inference
  // to broad slabs so a green chair or a tan wall keeps its original finish.
  const g = mesh.geometry
  if (!g.boundingBox) g.computeBoundingBox()
  const b = g.boundingBox
  const width = (b.max.x-b.min.x)*Math.abs(mesh.scale.x)
  const depth = (b.max.z-b.min.z)*Math.abs(mesh.scale.z)
  const fallback = !label && m.roughness > .4 && m.metalness < .1 ? 'paint' : undefined
  if (Math.min(width,depth) < 1.2 || (b.max.y-b.min.y)*Math.abs(mesh.scale.y) > .45) return fallback
  const {r,g:green,b:blue} = m.color
  if (green > r*1.12 && green > blue*1.3) return 'grass'
  if (r > green*1.32 && green > blue*1.38) return 'oak'
  if (/floor|slab|patio|terrace/.test(label) && m.roughness > .4) return 'tile'
  return fallback
}

// Project in metres after instancing/skinning. Three derives the tangent
// frame from these same UVs for the normal map, even on UV-less boxes.
const project = `
  vec3 pScan = (inverse(viewMatrix) * mvPosition).xyz;
  vec3 nScan = inverseTransformDirection(transformedNormal, viewMatrix);
  vec2 uvScan = pScan.xz;
  if (abs(nScan.y) < .96) {
    vec3 t = normalize(cross(vec3(0.,1.,0.), nScan));
    uvScan = vec2(dot(pScan,t), dot(pScan,cross(nScan,t)));
  }
  vMapUv = (scanScale.z > .5 ? uvScan.yx : uvScan) / scanScale.xy;
  #ifdef USE_NORMALMAP
    vNormalMapUv = vMapUv;
  #endif
`

// Only compile the selected finish. Metre-scale grain and wear fade to their
// mean below pixel resolution, including in the lower-resolution moving pass.
const noise = `
float surfaceHash(vec2 p) {
  vec3 v = fract(p.xyx*.1031);
  v += dot(v,v.yzx+33.33);
  return fract((v.x+v.y)*v.z);
}
float noise2(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(surfaceHash(i),surfaceHash(i+vec2(1,0)),f.x),
             mix(surfaceHash(i+vec2(0,1)),surfaceHash(i+1.),f.x),f.y);
}
`
const plane = `
  vec3 P = (inverse(viewMatrix)*vec4(-vViewPosition,1.)).xyz;
  vec3 N = inverseTransformDirection(normal,viewMatrix);
  vec3 axis = abs(N.y) > .96 ? vec3(1,0,0) : normalize(cross(vec3(0,1,0),N));
  vec2 st = abs(N.y) > .96 ? P.xz : vec2(dot(P,axis),dot(P,cross(N,axis)));
  vec2 footprint = fwidth(st);
  float span = max(footprint.x,footprint.y);
`
const patina = plane + `
  float wear=(noise2(st*37.)-.5)*(1.-smoothstep(.009,.032,span));
  float stain=noise2(st*4.+.35*noise2(st*12.))-.5;
`
const finishes = {
  brick: `
    #ifdef USE_NORMALMAP
      float clay=smoothstep(.41,.56,texture2D(normalMap,vNormalMapUv).b);
      diffuseColor.rgb*=mix(vec3(1.08,1.19,1.37),vec3(.96,.72,.62),clay);
    #endif
  `,
  grass: 'diffuseColor.rgb *= .78 + .40 * noise2(vMapUv*.62);',
  rug: `
    vec3 rug=sampledDiffuseColor.rgb;
    diffuseColor.rgb=diffuse*mix(vec3(.32,.31,.28),vec3(.93,.84,.69),dot(rug,vec3(.4,.45,.15)));
  `,
  walnut: plane + `
    vec2 grain=st*vec2(12.,.63);
    vec2 extent=fwidth(grain);
    float width=max(extent.x,extent.y);
    float w=mix(noise2(grain*3.+noise2(grain)),.5,smoothstep(.14,.42,width));
    float pore=mix(noise2(grain*14.+w),.5,smoothstep(.025,.09,width));
    diffuseColor.rgb*=.58+.67*w+.23*pore;
    normal=normalize(normal+mat3(viewMatrix)*axis*(w-.5)*.088);
  `,
  marble: plane + `
    float mineral=noise2(st*21.);
    float vein=abs(sin(dot(st,vec2(3.,7.))+noise2(st*3.)*3.+mineral*.69));
    diffuseColor.rgb*=.90+mineral*.15-.19*pow(vein,17.);
  `,
  stone: patina + `
    diffuseColor.rgb*=.98+.14*stain+.06*wear+.09*(noise2(st*vec2(2.3,3.6))-.5);
  `,
  ashlar: patina + `
    // Jitter shared grid lines. Start at the earliest possible boundary,
    // then step back if the actual boundary still lies ahead.
    float row=floor(st.y/.25);
    if (st.y < row*.25+.03*surfaceHash(vec2(row,17.))) row-=1.;
    float x=st.x+.29*mod(row,2.)+.14*surfaceHash(vec2(row,31.));
    float col=floor(x/.58);
    if (x < col*.58+.20*surfaceHash(vec2(col,row))) col-=1.;
    vec2 id=vec2(col,row);
    vec2 lo=id*vec2(.58,.25)+vec2(.20*surfaceHash(id),.03*surfaceHash(vec2(row,17.)));
    vec2 hi=(id+1.)*vec2(.58,.25)+vec2(.20*surfaceHash(id+vec2(1,0)),.03*surfaceHash(vec2(row+1.,17.)));
    vec2 p=vec2(x,st.y);
    vec2 edge=min(p-lo,hi-p);

    // Filter both sides of each 14 mm joint so distant seams lose contrast.
    vec2 aa=max(.5*footprint,vec2(.001));
    vec2 joint=smoothstep(-aa,aa,edge+.007)-smoothstep(-aa,aa,edge-.007);
    float face=(1.-joint.x)*(1.-joint.y);
    float tone=.84+.30*surfaceHash(id+12.4);
    float warmth=surfaceHash(id+6.7)-.5;
    vec3 block=vec3(tone+.18*stain+.12*wear)+vec3(.11,.015,-.13)*warmth;
    diffuseColor.rgb*=mix(vec3(.52),block,face);

    // Gradient of a smooth bevel rising from the recessed mortar bed.
    vec2 t=clamp((edge-.003)/.014,0.,1.);
    vec2 slope=6.*t*(1.-t)*.42*sign(lo+hi-2.*p);
    slope*=smoothstep(.003,.017,edge.yx)*(1.-smoothstep(.008,.04,footprint));
    vec3 bitangent=abs(N.y) > .96 ? vec3(0,0,1) : cross(N,axis);
    normal=normalize(normal-mat3(viewMatrix)*(axis*slope.x+bitangent*slope.y));
  `,
  paint: patina + 'diffuseColor.rgb*=1.+.064*stain+.015*wear;',
  fabric: plane + `
    float weave=1.-smoothstep(1.,3.,span*650.);
    diffuseColor.rgb*=.97+.064*weave*sin(st.x*650.)*sin(st.y*630.);
    diffuseColor.rgb+=vec3(.055,.05,.045)*pow(1.-saturate(dot(normal,normalize(vViewPosition))),4.);
  `,
  water: plane + `
    vec2 ripple=vec2(noise2(P.xz*vec2(5.,13.)),noise2(P.zx*vec2(7.,16.)))-.5;
    normal=normalize(normal+mat3(viewMatrix)*vec3(ripple.x,0.,ripple.y)*.22);
    float glint=smoothstep(.85,1.,noise2(P.xz*4.+noise2(P.xz*13.)));
    diffuseColor.rgb+=vec3(.052,.21,.16)*glint;
  `,
  foliage: plane + 'diffuseColor.rgb*=.63+.72*noise2((P.xy+P.z*.8)*13.);',
  art: `
    vec2 q=vCanvas;
    float v=q.y+.13*noise2(q*5.)+.048*noise2(q*vec2(31.,78.));
    vec3 coast=mix(vec3(.014,.06,.15),vec3(.14,.47,.63),smoothstep(.1,.56,v));
    coast=mix(coast,vec3(.94,.59,.2),smoothstep(.53,.61,v));
    coast=mix(coast,vec3(.76,.84,.84),smoothstep(.61,.65,v));
    coast=mix(coast,vec3(.032,.24,.55),smoothstep(.67,1.12,v));
    diffuseColor.rgb=coast*(.81+.36*noise2(q*vec2(23.,154.)))*(.86+.38*diffuse);
  `,
}

const liveReflection = `
  vec3 reflected = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
  float grazing = pow(1. - saturate(dot(normal, geometryViewDir)), 5.);
  vec3 fresnel = mix(material.specularColor, max(vec3(1.-roughnessFactor), material.specularColor), grazing);
  vec3 skySample = min(skyLight(reflected), vec3(4.));
  float visibilitySky = smoothstep(.04,.48,reflected.y) * (1.-.97*smoothstep(.25,.42,roughnessFactor));
  reflectedLight.indirectSpecular += visibilitySky * liveSky * mix(skySample, ambient*.25, roughnessFactor)
    * fresnel * (1. - .7*roughnessFactor);
`

function finishMaterial(T, mesh, m, maps, uniforms, baked) {
  if (!m.isMeshStandardMaterial) return
  const key = m.map ? 'custom' : surface(mesh, m)
  const reflectSky = !baked && maps.sky && !m.envMap
  if (key === 'marble') m.roughness = Math.min(.24,m.roughness)
  const detail = scans[key] && !maps[key] ? undefined : finishes[key]
  let scale
  if (m.map) {
    const { tileMeters, normalKey } = m.userData ?? {}
    if (Array.isArray(tileMeters) && tileMeters.length === 2) {
      const [sx,sy] = tileMeters
      if (Number.isFinite(sx) && sx > 0 && Number.isFinite(sy) && sy > 0)
        scale = new T.Vector3(sx,sy,0)
    }
    if (!m.normalMap && ['brick','oak','shingle','grass','tile'].includes(normalKey) && maps[normalKey + '-n']) {
      m.normalMap = maps[normalKey + '-n']
      m.normalScale.setScalar(scans[normalKey][2])
      m.needsUpdate = true
    }
  } else if (maps[key]) {
    const [x,y,power] = scans[key]
    m.map = maps[key]
    if (power) scale = new T.Vector3(x,y,+(key === 'oak'))
    if (maps[key + '-n']) {
      m.normalMap = maps[key + '-n']
      m.normalScale.setScalar(power)
    }
    // Keep some of the listing's paint/stain while letting the scan supply its own albedo.
    if (key !== 'rug') m.color.lerp(new T.Color(1,1,1), key === 'brick' ? .45 : .72)
    if (key === 'oak') {
      m.color.multiply(new T.Color(1.39,1.34,1.13))
      m.roughness = Math.min(.32,m.roughness)
    }
    if (key === 'tile') m.roughness = Math.min(.49,m.roughness)
  }
  if (!scale && !detail && !reflectSky) return
  const previous = m.onBeforeCompile
  const cacheKey = m.customProgramCacheKey()
  m.customProgramCacheKey = () => cacheKey + '/display/' + (key || 'plain') + '/' + !!scale + '/' + !!reflectSky
  m.onBeforeCompile = function(shader, renderer) {
    previous.call(this, shader, renderer)
    if (scale) {
      shader.uniforms.scanScale = { value: scale }
      shader.vertexShader = 'uniform vec3 scanScale;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\n' + project)
    }
    if (detail) {
      if (key === 'art') {
        const canvas = 'varying vec2 vCanvas;\n'
        shader.vertexShader = canvas + shader.vertexShader.replace(
          '#include <uv_vertex>', '#include <uv_vertex>\nvCanvas = uv;')
        shader.fragmentShader = canvas + shader.fragmentShader
      }
      const hook = '#include <normal_fragment_maps>'
      shader.fragmentShader = noise + shader.fragmentShader.replace(hook, hook + '\n{\n' + detail + '\n}')
    }
    if (reflectSky) {
      for (const name of ['env','ambient','solar','sun','liveSky']) shader.uniforms[name] = uniforms[name]
      shader.fragmentShader = atmosphere + '\nuniform float liveSky;\n' + shader.fragmentShader.replace(
        '#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + liveReflection)
    }
  }
  m.needsUpdate = true
}

export function createDisplay(T, renderer, scene, model, sunLight, camera, maps, baked, mobile, pecos = false) {
  const uniform = value => ({ value })
  const U = {
    env: uniform(maps.sky), liveSky: uniform(1), solar: uniform(new T.Vector3()), ambient: uniform(new T.Vector3()),
    sun: uniform(new T.Vector3()), eye: uniform(camera.position), invVP: uniform(new T.Matrix4()),
    shadowMatrix: uniform(sunLight.shadow.matrix), shadowTex: uniform(null),
    quality: uniform(1), exposure: uniform(1), isPlan: uniform(0), phase: uniform(0),
  }
  const seen = new WeakSet(), fixtures = []
  function prepare() {
    model.traverse(mesh => {
      if (!mesh.isMesh) return
      const materials = [mesh.material].flat()
      // Glass should admit the sun even when the source mesh casts shadows.
      mesh.castShadow = materials.some(m => !m.transparent || m.alphaTest > 0)
      mesh.receiveShadow = true
      for (const m of materials) {
        if (seen.has(m)) continue
        seen.add(m)
        if (m.userData.fixture) fixtures.push(m)
        finishMaterial(T, mesh, m, maps, U, baked)
      }
    })
  }
  prepare()
  const skyDome=new T.Mesh(new T.SphereGeometry(camera.far*.85,32,16),new T.ShaderMaterial({
    uniforms:U,side:T.BackSide,depthWrite:false,
    vertexShader:'varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:maps.sky ? atmosphere+'\nvarying vec3 dir;void main(){gl_FragColor=vec4(skyLight(normalize(dir)),1.);}' : 'uniform vec3 ambient;void main(){gl_FragColor=vec4(ambient,1.);}'
  }))
  skyDome.renderOrder=10
  const hdr=renderer.extensions.has('EXT_color_buffer_float')
  const type=hdr?T.HalfFloatType:T.UnsignedByteType
  const frame=new T.WebGLRenderTarget(1,1,{type,depthTexture:new T.DepthTexture(1,1)})
  // Half-resolution visibility and distance. Keep the shaded HDR frame sharp.
  const visibility=new T.WebGLRenderTarget(1,1,{depthBuffer:false,minFilter:T.NearestFilter,magFilter:T.NearestFilter})
  const glow=[0,1].map(()=>new T.WebGLRenderTarget(1,1,{type,depthBuffer:false}))
  const quad=new T.PlaneGeometry(2,2),flat=new T.Camera()
  function pass(shader){
    const mesh=new T.Mesh(quad,new T.ShaderMaterial({vertexShader:screen,fragmentShader:shader,uniforms:U,depthTest:false,depthWrite:false}))
    mesh.frustumCulled=false
    return mesh
  }
  const illuminate=pass(lighting),filter=pass(blur),grade=pass(finish)
  Object.assign(U,{frame:uniform(frame.texture),zMap:uniform(frame.depthTexture),bloom:uniform(glow[1].texture),
    visibility:uniform(visibility.texture),
    source:uniform(null),axis:uniform(new T.Vector2()),pixel:uniform(new T.Vector2())})
  // Ping-pong camera exposure on the GPU. No frame readback or CPU stall.
  let measure, history
  if (pecos) {
    history = [0,1].map(() => new T.WebGLRenderTarget(1,1,{depthBuffer:false,type}))
    measure = pass(meter)
    grade.material.defines = { PECOS_LIGHTING: 1 }
    // The sky sphere starts at .85 * far. Use the perspective depth at half far.
    Object.assign(U, { previous:uniform(null), metered:uniform(null), adapt:uniform(1),
      daylightExterior:uniform(false), skyDepth:uniform((camera.far-2*camera.near)/(camera.far-camera.near)) })
  }
  scene.add(skyDome)
  function render(time, plan, inside, moving) {
    for (const m of fixtures) m.emissiveIntensity = [.18,1,2.4][time]
    skyDome.visible = !plan
    skyDome.position.copy(camera.position)
    U.sun.value.subVectors(sunLight.position, sunLight.target.position).normalize()
    U.liveSky.value = inside ? .035 : 1
    U.isPlan.value = +plan
    U.phase.value = time
    U.quality.value = moving ? 0 : 1
    U.solar.value.set(...solar[time])
    U.ambient.value.set(...[[1,1,1],[.75,.58,.53],[.023,.045,.105]][time])
    if (pecos) {
      U.exposure.value = plan ? 1 : inside ? [1.58,1.56,1.55][time] : [.59,.74,1.05][time]
      U.daylightExterior.value = !plan && !inside && time === 0
    } else U.exposure.value = plan ? 1 : inside ? [1.48,1.2,.94][time] : [.76,.62,.88][time]
    const scale=moving?(mobile?.65:.77):1
    const w=Math.max(1,Math.floor(renderer.domElement.width*scale)),h=Math.max(1,Math.floor(renderer.domElement.height*scale))
    frame.setSize(w,h)
    visibility.setSize(Math.ceil(w/2),Math.ceil(h/2))
    for(const rt of glow)rt.setSize(Math.ceil(w/4),Math.ceil(h/4))
    U.pixel.value.set(1/w,1/h)
    renderer.setRenderTarget(frame)
    renderer.render(scene,camera)
    U.shadowTex.value = sunLight.shadow.map.texture
    U.invVP.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse)
    renderer.setRenderTarget(visibility)
    renderer.render(illuminate,flat)
    for(let i=0;i<2;i++){
      renderer.setRenderTarget(glow[i])
      U.axis.value.set(i?0:4/w,i?4/h:0)
      U.source.value=i?glow[0].texture:frame.texture
      renderer.render(filter,flat)
    }
    if (pecos) {
      U.adapt.value = moving && U.metered.value ? .18 : 1
      U.previous.value = history[0].texture
      renderer.setRenderTarget(history[1])
      renderer.render(measure,flat)
      U.metered.value = history[1].texture
      history.reverse()
    }
    renderer.setRenderTarget(null)
    renderer.render(grade,flat)
  }
  return { prepare, render }
}
