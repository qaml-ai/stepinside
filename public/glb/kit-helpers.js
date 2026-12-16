// Generated catalog from public/kit/manifest.json (metres, XYZ).
export const catalog = {
  "sofa-modern": { bounds: [2.465,0.966,0.959], anchor: "floor" },
  "armchair-accent": { bounds: [0.904,0.765,0.759], anchor: "floor" },
  "coffee-table-marble": { bounds: [1.35,0.487,0.8], anchor: "floor" },
  "fireplace-mantel": { bounds: [2.02,1.451,0.678], anchor: "floor" },
  "console-mirror": { bounds: [1.42,2.047,0.472], anchor: "floor" },
  "dining-set-8": { bounds: [3.609,0.94,2.091], anchor: "floor" },
  "kitchen-island": { bounds: [2.8,1.301,1.109], anchor: "floor" },
  "barstool-leather": { bounds: [0.504,0.952,0.519], anchor: "floor" },
  "range-pro-hood": { bounds: [1.429,2.562,0.829], anchor: "floor" },
  "fridge-builtin": { bounds: [1.067,2.164,0.785], anchor: "floor" },
  "bed-king-luxury": { bounds: [2.261,1.434,2.296], anchor: "floor" },
  "nightstand-lamp": { bounds: [0.662,1.349,0.572], anchor: "floor" },
  "bathtub-freestanding": { bounds: [1.75,1.111,0.97], anchor: "floor" },
  "vanity-double": { bounds: [1.844,2.158,0.695], anchor: "floor" },
  "chandelier-brass": { bounds: [1.446,1.1,1.446], anchor: "ceiling" },
  "pendant-globe": { bounds: [0.422,0.85,0.422], anchor: "ceiling" },
  "pool-lounger-set": { bounds: [2.653,2.611,3.113], anchor: "floor" },
  "tree-live-oak": { bounds: [9.896,6.505,7.827], anchor: "floor" },
  "tree-cypress": { bounds: [1.146,5.58,1.144], anchor: "floor" },
  "hedge-boxwood": { bounds: [2.002,0.996,0.652], anchor: "floor" },
  "suv-luxury": { bounds: [2.329,1.805,4.97], anchor: "floor" },
}

// Shared by the Worker and viewer. DNS names only for downloadable images.
export function imageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return
  try {
    const u = new URL(value)
    if (u.protocol === 'https:' && !u.username && !u.password && !u.port &&
        /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|localhost)$/i.test(u.hostname))
      return u.href
  } catch {}
}

// Publish only unsigned raster URLs with image transformation parameters.
export function publicPhoto(url) {
  if (!imageUrl(url)) return false
  const u = new URL(url)
  if (u.hash || !/\.(?:jpe?g|png|webp|avif)$/i.test(u.pathname)) return false
  for (const [k,v] of u.searchParams)
    if (!/^(?:im_w|w|h|width|height|fit|crop|format|fm|q|quality|auto|dpr)$/i.test(k) || !/^[\w.,-]{1,32}$/.test(v)) return false
  return true
}

const warned = new Set()

export function createHelpers(T, loader, redraw = () => {}) {
  const cache = new Map()
  const base = new URL('../kit/', import.meta.url)
  const pbr = (color, roughness = .72, metalness = 0, options) =>
    new T.MeshStandardMaterial({ color, roughness, metalness, ...options })
  const materials = {
    wood: pbr(0x915937, .48), oakFloor: pbr(0xc49a70, .43), limestone: pbr(0xdacdb5),
    plaster: pbr(0xf6f2e9, .9), marble: pbr(0xe9e5df, .24), bronze: pbr(0x896144, .36, .65),
    darkMetal: pbr(0x353334, .4, .72), brass: pbr(0xdab16d, .3, .67), fabric: pbr(0xdccfbe, .94),
    glass: pbr(0xb3dded, .1, .12, { transparent: true, opacity: .22, depthWrite: false, side: T.DoubleSide }),
    warmGlow: pbr(0xffedcf, .5, 0, { emissive: 0xffc17a, emissiveIntensity: .18, userData: { fixture: true } }),
  }
  materials.fixture = materials.warmGlow
  function solid(geometry, material) {
    const mesh = new T.Mesh(geometry, material)
    mesh.castShadow = mesh.receiveShadow = true
    return mesh
  }
  function placeProp(id, { x=0, y=0, z=0, rotY=0, scale=1 } = {}) {
    const group = new T.Group()
    group.position.set(x,y,z)
    group.rotation.y = rotY
    group.scale.setScalar(scale)
    if (typeof id !== 'string' || !Object.hasOwn(catalog, id)) {
      if (!warned.has(id)) console.warn('Unknown kit prop', id)
      warned.add(id)
      return group
    }
    if (!cache.has(id)) {
      cache.set(id, loader.loadAsync(new URL(id + '.glb', base).href).then(({scene}) => {
        const bounds = new T.Box3().setFromObject(scene)
        scene.position.y -= catalog[id].anchor === 'ceiling' ? bounds.max.y : bounds.min.y
        scene.traverse(node => {
          if (!node.isMesh) return
          node.castShadow = node.receiveShadow = true
          // The car headlights share the lamps' milk glass material name.
          if (id === 'suv-luxury') return
          for (const m of [node.material].flat()) if (m?.name === 'Milk') m.userData.fixture = true
        })
        return scene
      }).catch(() => console.warn('Unable to load kit prop', id)))
    }
    cache.get(id).then(scene => {
      if (scene) group.add(scene.clone())
      redraw()
    })
    return group
  }
  function trim({length, height=.12, depth=.03, material=materials.plaster}) {
    const mesh = solid(new T.BoxGeometry(length,height,depth), material)
    mesh.position.y = height / 2
    return mesh
  }
  // Split at jambs, then fill the gaps between openings in each vertical strip.
  function wallWithOpening({width, height, thickness=.2, openings=[], material=materials.plaster}) {
    const group = new T.Group()
    const clamp = T.MathUtils.clamp
    const cuts = new Set([-width/2, width/2])
    for (const {x,w} of openings) for (const edge of [x-w/2,x+w/2])
      cuts.add(clamp(edge,-width/2,width/2))
    const edges = [...cuts].sort((a,b) => a-b)
    for (let i=1; i<edges.length; i++) {
      const left = edges[i-1], right = edges[i], mid = (left+right)/2
      let bottom = 0
      function fill(top) {
        if (top <= bottom) return
        const piece = trim({length:right-left, height:top-bottom, depth:thickness, material})
        piece.position.set(mid,(top+bottom)/2,0)
        group.add(piece)
      }
      for (const {y=0,h} of openings.filter(o => Math.abs(o.x-mid)<o.w/2).sort((a,b)=>a.y-b.y)) {
        fill(Math.min(y,height))
        bottom = Math.max(bottom,y+h)
      }
      fill(height)
    }
    return group
  }
  function stairs({steps, width, rise=.18, run=.28, material=materials.wood}) {
    const group = new T.Group()
    for (let i=0; i<steps; i++) {
      const tread = trim({length:width, height:rise*(i+1), depth:run, material})
      tread.position.z = -(i+.5)*run
      group.add(tread)
    }
    return group
  }
  let lights = 0
  function fixtureLight({x=0,y=0,z=0,intensity=4,color=0xffdaaa,distance=8} = {}) {
    const group = new T.Group()
    group.position.set(x,y,z)
    group.add(new T.Mesh(new T.SphereGeometry(.085,16,10), materials.fixture))
    if (lights++ < 12) group.add(new T.PointLight(color,intensity,distance))
    return group
  }
  return {cache, placeProp, materials, wallWithOpening, stairs, trim, fixtureLight}
}

// Make procedural variations repeatable across the offline and browser builds.
export function buildForBake(module, T, helpers) {
  const random = Math.random
  let seed = 12345
  try {
    Math.random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296
    return (module.buildScene ?? module.default)(T, helpers)
  } finally {
    Math.random = random
  }
}
