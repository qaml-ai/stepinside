// Gemini maps are numeric data, top row first. Sample unrelated prop texels
// before interpolation, but interpolate chart UVs across each broad surface.
const shared = `
uniform sampler2D giDay, giLamps;
varying vec4 giVertex;
varying vec2 giUv;
varying vec3 giWorld;
vec4 giRead(vec2 uv) {
  return vec4(texture2D(giDay, uv).rgb, texture2D(giLamps, uv).r);
}
`
const vertex = `
  ivec2 size = textureSize(giDay, 0);
  vec2 pixel = giCoord.xy;
  #ifdef USE_INSTANCING
    int offset = int(giCoord.x) + gl_InstanceID * int(giCoord.y);
    pixel = vec2(offset % size.x, offset / size.x);
  #endif
  giUv = (pixel + .5) / vec2(size);
  giVertex = giRead(giUv);
  if (giCoord.z == 0.) giUv.x = -1.;
  giWorld = (inverse(viewMatrix) * mvPosition).xyz;
`
const fragment = `
uniform vec3 giSky;
uniform float giPower;
#ifdef PECOS_LIGHTING
uniform vec3 giLampTint;
uniform float giPlan;
#endif
uniform sampler2D giReflections;
uniform vec3 giProbes[16];
const vec3 tungsten = vec3(1.,.61,.32);
vec3 giDiffuse() {
  vec4 s = giUv.x < 0. ? giVertex : giRead(giUv);
  #ifdef PECOS_LIGHTING
  vec3 day = s.rgb*s.rgb*2.*giSky*vec3(.94,1.,1.08);
  return day + s.a*s.a*4.*giPower*giLampTint + vec3(.33*giPlan);
  #else
  // Lift dim sky samples smoothly, limiting gain near black (8-bit maps).
  // Keep sunlit surfaces near their baked level and soften WebP chroma noise.
  vec3 day = s.rgb*s.rgb*2.;
  float y = dot(day,vec3(.2126,.7152,.0722));
  vec3 bounce = .08 + .32*day + .60*mix(vec3(y),day,.35)/(y+.055);
  // Roll off overlapping lamp pools without dimming the fixtures themselves.
  float lamps = s.a*s.a*4.*giPower;
  return giSky*bounce + tungsten*lamps*inversesqrt(1.+1.65*lamps*lamps);
  #endif
}
vec3 giSpecular(vec3 n, float r) {
  float best = 1.e20;
  float tile = 0.;
  for (int i=0;i<16;i++) {
    vec3 delta = giWorld - giProbes[i];
    float d = dot(delta,delta);
    if (d < best) { best = d; tile = float(i); }
  }
  vec3 dir = reflect(normalize(giWorld-cameraPosition), inverseTransformDirection(n, viewMatrix));
  vec2 uv = vec2(atan(dir.z,dir.x)*.15915494, asin(clamp(dir.y,-1.,1.))*.31831)+.5;
  float lod = clamp(r*7.,.2,4.);
  vec2 pad = exp2(lod)*vec2(.003,.005);
  vec2 origin = vec2(mod(tile,4.),floor(tile*.25));
  vec3 s = textureLod(giReflections,(origin+clamp(uv,pad,1.-pad))*.25,lod).rgb;
  #ifdef PECOS_LIGHTING
  return s*s*s*8.*mix(giSky,vec3(giPower),.25);
  #else
  return s*s*s*8.*mix(giSky,giPower*tungsten,.25);
  #endif
}
`

function patchMaterial(material, uniforms, pecos) {
  if (!(material.isMeshStandardMaterial || material.isMeshPhongMaterial ||
        material.isMeshLambertMaterial || material.isMeshBasicMaterial)) return
  if (pecos) material.defines = { ...material.defines, PECOS_LIGHTING: 1 }
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shared + 'attribute vec3 giCoord;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', '#include <project_vertex>\n' + vertex)
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + shared + fragment)
      .replace('#include <lights_fragment_maps>', `
        #include <lights_fragment_maps>
        vec3 giBounce = giDiffuse();
        irradiance = PI * giBounce;
      `)
      .replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        #ifdef STANDARD
          float grazing = pow(1. - saturate(dot(normal, geometryViewDir)), 5.);
          vec3 fresnel = mix(material.specularColor, max(vec3(1.-roughnessFactor), material.specularColor), grazing);
          #ifdef PECOS_LIGHTING
            vec3 reflection = giBounce;
            if (roughnessFactor < .54 || metalnessFactor > .1) {
              reflection = mix(giBounce, giSpecular(normal, roughnessFactor), .89);
              if (metalnessFactor > .38)
                reflection = mix(reflection, vec3(dot(reflection, vec3(.2126,.7152,.0722))), .78);
            }
          #else
            vec3 reflection = giSpecular(normal, roughnessFactor);
          #endif
          reflectedLight.indirectSpecular += reflection * fresnel * (1. - .7*roughnessFactor);
        #endif
      `)
      .replace('vec3 outgoingLight = reflectedLight.indirectDiffuse;', 'vec3 outgoingLight = reflectedLight.indirectDiffuse * giDiffuse();')
  }
  material.needsUpdate = true
}

function coordinates(T, mesh, span, width, height) {
  if (mesh.geometry.attributes.position.count !== span.n ||
      (mesh.isInstancedMesh ? mesh.count : 1) !== span.count) throw Error('Mesh mismatch')
  const attr = new T.BufferAttribute(new Float32Array(span.n*3), 3)
  for (let j = 0; j < span.rects.length; j += 5) {
    const [i,x,y,w,h] = span.rects.slice(j,j+5)
    if (i+4 > span.n || x+w > width || y+h > height) throw Error('Invalid chart')
    for (let k = 0; k < 4; k++) attr.setXYZ(i+k, x+(k%2)*(w-1), y+(k>>1)*(h-1), 1)
  }
  let sample = span.base
  for (let i = 0; i < span.n; i++) {
    if (mesh.isInstancedMesh) attr.setXYZ(i, sample++, span.n, 0)
    else if (!attr.getZ(i)) {
      attr.setXYZ(i, sample%width, Math.floor(sample/width), 0)
      sample++
    }
  }
  if (sample > width*height) throw Error('Missing samples')
  // A kit clone may share all geometry except its lighting.
  const g = new T.BufferGeometry()
  g.index = mesh.geometry.index
  g.attributes = { ...mesh.geometry.attributes, giCoord: attr }
  g.groups = mesh.geometry.groups
  g.drawRange = mesh.geometry.drawRange
  g.morphAttributes = mesh.geometry.morphAttributes
  g.morphTargetsRelative = mesh.geometry.morphTargetsRelative
  return g
}

export async function applyBake(T, root, cache, base, renderer, pecos = false) {
  const signal = AbortSignal.timeout(15000)
  async function file(name) {
    const response = await fetch(new URL(name, base), { signal })
    if (!response.ok) throw Error('Missing bake')
    return response
  }
  async function texture(name) {
    const blob = await (await file(name + '.webp')).blob()
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' })
    const t = new T.Texture(bitmap)
    t.flipY = false
    if (name !== 'reflections') {
      t.generateMipmaps = false
      t.minFilter = T.LinearFilter
    }
    t.needsUpdate = true
    return t
  }
  const [{ W, height, spans, probes }, day, lamps, reflections, props] = await Promise.all([
    file('house.json').then(r => r.json()), texture('indirect'), texture('lamps'), texture('reflections'),
    Promise.race([
      Promise.all(cache.values()),
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
    ]),
  ])
  if (props.includes(undefined) || Math.max(W,height) > renderer.capabilities.maxTextureSize ||
      [day, lamps].some(t => t.image.width !== W || t.image.height !== height) ||
      reflections.image.width !== 1536 || reflections.image.height !== 768 ||
      !probes.length || probes.length > 16 || probes.some(p => p.length !== 3 || !p.every(Number.isFinite)))
    throw Error('Invalid bake')
  const uniforms = {
    giDay: { value: day }, giLamps: { value: lamps }, giReflections: { value: reflections },
    giSky: { value: new T.Vector3() }, giPower: { value: 0 },
    giProbes: { value: Array.from({length:16}, (_,i) => new T.Vector3(...probes[i%probes.length])) },
  }
  if (pecos) {
    uniforms.giLampTint = { value: new T.Vector3() }
    uniforms.giPlan = { value: 0 }
  }
  const meshes = [], lights = [], materials = new Set()
  root.traverse(o => {
    if (o.isPointLight) lights.push(o)
    if (!o.isMesh) return
    meshes.push([o, coordinates(T, o, spans[meshes.length], W, height)])
    for (const m of [o.material].flat()) materials.add(m)
  })
  if (meshes.length !== spans.length) throw Error('Scene mismatch')
  // Commit only after the complete scene and all maps validate.
  for (const [mesh, geometry] of meshes) mesh.geometry = geometry
  for (const material of materials) patchMaterial(material, uniforms, pecos)
  for (const light of lights) light.visible = false
  return (time, plan = false) => {
    if (!pecos) {
      uniforms.giSky.value.set(...[[.93,1,1.09],[.85,.55,.34],[.045,.083,.16]][time])
      uniforms.giPower.value = [.07,.21,.43][time]
      return
    }
    uniforms.giSky.value.set(...[[1,1,1],[.75,.58,.53],[.023,.045,.105]][time])
    uniforms.giPower.value = [.36,.53,.68][time]
    uniforms.giLampTint.value.set(...(time ? [1,.635,.37] : [1,.85,.71]))
    uniforms.giPlan.value = +plan
  }
}
