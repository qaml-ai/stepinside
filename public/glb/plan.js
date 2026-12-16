// Offline preview only. The live viewer never needs the private plan.
function named(item) {
  return typeof item?.name === 'string' && item.name.trim()
}

function checkRect(rect, name) {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite) || rect[2] <= 0 || rect[3] <= 0)
    throw Error('Expected [minX,minZ,width,depth] for ' + name)
}

export function checkPlan({ floors, photos }, { levels, places }) {
  if (!Array.isArray(floors) || !floors.length || !floors.every(named) ||
      !Array.isArray(levels) || levels.length !== floors.length || !levels.every(named) ||
      new Set(floors.map(f => f.name)).size !== floors.length)
    throw Error('Provide one uniquely named plan floor per scene level')
  if (!Array.isArray(places) || !places.every(named)) throw Error('Expected an array of named places')
  for (const floor of floors) {
    const level = levels.find(l => l.name === floor.name)
    if (!level || !Number.isFinite(level.y) || !Number.isFinite(floor.y) ||
        Math.abs(level.y - floor.y) > .01 || !Array.isArray(level.hide))
      throw Error('Check level name, y and hide for ' + floor.name)
    if (!Array.isArray(floor.rooms) || !floor.rooms.length || !floor.rooms.every(named))
      throw Error('Expected named rooms for ' + floor.name)
    for (const room of floor.rooms) checkRect(room.rect, room.name)
    if (floor.stairs != null) checkRect(floor.stairs, floor.name + ' stairs')
  }
  const errors = []
  for (const { name, photo } of places) {
    if (photo && photos?.[photo] !== name)
      errors.push(name + ' uses ' + photo + ' labeled ' + (photos?.[photo] ?? 'unmapped'))
  }
  return errors
}

export async function prepare(plan) {
  const T = await import('./vendor/three.js')
  const { GLTFLoader } = await import('./vendor/GLTFLoader.js')
  const { createHelpers } = await import('./kit-helpers.js')
  const source = await import('./source.js')
  const helpers = createHelpers(T, new GLTFLoader())
  const tour = (source.buildScene ?? source.default)(T, helpers)
  const errors = checkPlan(plan, tour)
  await Promise.all(helpers.cache.values())

  const size = 1100
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(size, size)
  const overlay = document.createElement('canvas')
  overlay.width = overlay.height = size
  overlay.style.cssText = 'position:absolute;left:0;top:0'
  document.body.append(renderer.domElement, overlay)
  const ctx = overlay.getContext('2d')
  const scene = new T.Scene()
  scene.background = new T.Color(0xffffff)
  const sun = new T.DirectionalLight(0xffffff, 1)
  sun.position.set(5, 20, 8)
  scene.add(tour.root, sun, new T.HemisphereLight(0xffffff, 0x999999, 2.4))

  // Use the same scale and origin on all floors so shared walls and stairs line up.
  const bounds = new T.Box2()
  function include([x,z,w,d]) {
    bounds.expandByPoint(new T.Vector2(x,z))
    bounds.expandByPoint(new T.Vector2(x+w,z+d))
  }
  for (const floor of plan.floors) {
    for (const room of floor.rooms) include(room.rect)
    if (floor.stairs) include(floor.stairs)
  }
  const center = bounds.getCenter(new T.Vector2())
  const extent = bounds.getSize(new T.Vector2())
  const r = .6 * Math.max(extent.x, extent.y)
  const camera = new T.OrthographicCamera(-r,r,r,-r,.1,100)
  camera.up.set(0,0,-1)
  const scale = size / (2*r)
  window.drawFloor = index => {
    const floor = plan.floors[index]
    const level = tour.levels.find(l => l.name === floor.name)
    const visible = level.hide.map(o => o.visible)
    for (const object of level.hide) object.visible = false
    camera.position.set(center.x, level.y + 40, center.y)
    camera.lookAt(center.x, level.y, center.y)
    // Match the viewer: only level.hide removes geometry. Keep wall tops and missed ceilings visible.
    renderer.render(scene, camera)
    level.hide.forEach((o,i) => { o.visible = visible[i] })

    ctx.clearRect(0,0,size,size)
    ctx.font = 'bold 17px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#b00020'
    ctx.fillText(floor.name, size/2, 28)
    for (const { name, rect:[x,z,w,d] } of floor.rooms) {
      const left = (x-center.x+r)*scale, top = (z-center.y+r)*scale
      ctx.strokeStyle = '#d00030'
      ctx.lineWidth = 2
      ctx.strokeRect(left,top,w*scale,d*scale)
      const label = [name, left+w*scale/2, top+d*scale/2, w*scale]
      ctx.strokeStyle = 'white'
      ctx.lineWidth = 4
      ctx.strokeText(...label)
      ctx.fillText(...label)
    }
    if (floor.stairs) {
      const [x,z,w,d] = floor.stairs
      ctx.save()
      ctx.strokeStyle = '#0066ff'
      ctx.lineWidth = 4
      ctx.setLineDash([12,6])
      ctx.strokeRect((x-center.x+r)*scale,(z-center.y+r)*scale,w*scale,d*scale)
      ctx.restore()
    }
  }
  return errors
}
