import { createDisplay, loadScans, solar } from '../../glb/display.js'
import { buildForBake, createHelpers, publicPhoto } from '../../glb/kit-helpers.js'
import * as T from './vendor/three.js'
import { OrbitControls } from './vendor/orbit.js'

const $ = selector => document.querySelector(selector)
const canvas = $('canvas')
const status = $('[role=status]')
const vec = (...args) => new T.Vector3(...args)
const clamp = T.MathUtils.clamp

const touch = matchMedia('(any-pointer: coarse)')
const mobile = matchMedia('(pointer: coarse), (max-width: 640px)').matches
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const eye = 1.65

function header(meta, title) {
  const { address, price, beds, baths, sqft } = { ...meta.facts, ...meta }
  const [street, ...city] = (address || '').split(/,\s*/)
  document.title = $('h1').textContent = (meta.mode === 'agent' && street) || title || meta.title || street || 'Property tour'
  // "Name • street" sets as a title with the street on its own line.
  const splitAt = document.title.indexOf(' • ')
  if (splitAt > 0) {
    const divider = document.createElement('span')
    divider.textContent = ' • '
    const subtitle = document.createElement('span')
    subtitle.textContent = document.title.slice(splitAt + divider.textContent.length)
    $('h1').replaceChildren(document.title.slice(0, splitAt), divider, subtitle)
  }
  $('#address').textContent = city.join(', ')
  const number = v => Number(v).toLocaleString('en-US')
  const facts = $('#facts')
  facts.replaceChildren()
  const parts = [
    price != null && '$' + number(price), beds != null && beds + ' beds',
    baths != null && baths + ' baths', sqft != null && number(sqft) + ' sqft',
  ].filter(Boolean)
  for (const part of parts) {
    if (facts.childNodes.length) {
      const separator = document.createElement('i')
      separator.textContent = ' · '
      facts.append(separator)
    }
    const value = document.createElement('span')
    value.textContent = part
    facts.append(value)
  }
}

function active(button, on) {
  button.classList.toggle('active', on)
  button.setAttribute('aria-pressed', on)
}

async function loadTour(redraw, baked) {
  const module = await import('./scene.js')
  const { GLTFLoader } = await import('./vendor/GLTFLoader.js')
  const helpers = createHelpers(T, new GLTFLoader(), redraw)
  if (!baked) return (module.buildScene ?? module.default)(T, helpers)
  return { ...buildForBake(module, T, helpers), cache: helpers.cache }
}

async function start() {
  const meta = JSON.parse(decodeURIComponent(document.head.dataset.meta || '%7B%7D'))
  header(meta)
  const scans = loadScans(T)
  let propReady = () => {}
  const { cache, root: model, places: curated, levels = [], ground, clear, lamps = [], initialPlace, title } = await loadTour(() => propReady(), meta.baked)
  header(meta, title)
  const renderer = new T.WebGLRenderer({ canvas, antialias: false })
  let bakedLighting
  let pecos = false
  if (meta.baked) {
    try {
      const { applyBake } = await import('../../glb/baked.js')
      const requested = new URLSearchParams(location.search).get('lighting') === 'pecos'
      bakedLighting = await applyBake(T, model, cache, import.meta.url, renderer, requested)
      pecos = requested
    } catch {
      console.warn('Using live lighting')
    }
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65))
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  // The Pecos film curve runs once on the HDR composite in shaders.js.
  renderer.toneMapping = pecos ? T.NoToneMapping : T.ACESFilmicToneMapping
  const scene = new T.Scene()
  scene.add(model)
  const box = new T.Box3().setFromObject(model)
  const size = box.getSize(vec()), center = box.getCenter(vec())
  const span = size.length()
  if (box.isEmpty() || !Number.isFinite(span) || span === 0) throw Error('Empty model')
  const floor = box.min.y <= 0 && box.max.y > 0 ? 0 : box.min.y
  const camera = new T.PerspectiveCamera(52, innerWidth / innerHeight, .035, span * 12 + 100)
  camera.rotation.order = 'YXZ'
  const orbit = new OrbitControls(camera, canvas)
  orbit.enableDamping = true
  orbit.target.copy(center)
  orbit.maxPolarAngle = Math.PI * .495
  orbit.minDistance = .5
  orbit.maxDistance = camera.far * .8
  const hemi = new T.HemisphereLight(0xffffff, 0x92867c)
  const sun = new T.DirectionalLight()
  const fill = new T.PointLight(0xffe2b8, 0, 12, 1.8)
  camera.add(fill)
  scene.add(camera, hemi, sun, sun.target)
  const bulbs = bakedLighting ? [] : lamps.slice(0, 5).map(() => {
    const bulb = new T.PointLight(0xffbc76, 0, 9, 1.68)
    scene.add(bulb)
    return bulb
  })
  // Cutaway groups cover the house without the surrounding landscaping.
  const house = new T.Box3()
  for (const node of new Set(levels.flatMap(level => level.hide))) house.expandByObject(node)
  if (house.isEmpty()) house.copy(box)
  house.min.y = box.min.y
  const houseCenter = house.getCenter(vec())
  sun.castShadow = true
  const shadowSize = pecos && !mobile ? Math.min(4096, renderer.capabilities.maxTextureSize) : 2048
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  const radius = span / 2
  const houseRadius = Math.min(radius, house.getSize(vec()).length() / 2 + 3)
  let time = 0
  function updateSun() {
    // Only tighten shadows while walking. Orbit and plan show the whole lot.
    const extent = walking ? houseRadius : radius
    sun.target.position.copy(walking ? houseCenter : center)
    const direction = pecos ? (time === 1 ? [-.82,.24,.39] : [-.54,.61,.81])
      : [[-49,41,29], [48,12,37], [-18,38,-28]][time]
    sun.position.set(...direction).normalize().multiplyScalar(span).add(sun.target.position)
    Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent,
      near: .01, far: 2 * span })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = extent * .0009
    renderer.shadowMap.needsUpdate = true
  }
  const times = document.querySelectorAll('#time button')
  function lighting(i) {
    time = i
    updateBake()
    times.forEach((button, j) => active(button, i === j))
    if (pecos) {
      hemi.intensity = 0
      sun.color.setRGB(...solar[i])
    } else {
      hemi.color.set([0xe8f0ff, 0xffe4d4, 0x7c96da][i])
      hemi.groundColor.set([0x92867c, 0x996f55, 0x394667][i])
      hemi.intensity = [1.45, 1.15, .55][i]
      sun.color.set([0xfff4e6, 0xffb063, 0x8faeff][i])
      sun.intensity = [3.04, 2.5, .39][i]
    }
    updateSun()
    draw()
  }
  function updateBake() {
    bakedLighting?.(time, plan)
    if (pecos) sun.intensity = plan ? 0 : Math.PI
  }
  times.forEach((button, i) => { button.onclick = () => lighting(i) })

  const places = new Map()
  const focus = center.clone()
  focus.y = floor + Math.min(size.y * .4, 4)
  function place(name, position, target = focus, category = 'exterior') {
    places.set(name, { name, position, target, category, walk: category === 'interior' })
  }
  const street = (x, z) => vec(center.x + x * size.x, floor + eye, center.z + z * size.z)
  place('Front', street(0, .43))
  place('Rear', street(0, -.48))
  place('Aerial', center.clone().add(vec(0, span, span * .25)), center)
  place('Left', street(-.48, 0))
  place('Right', street(.48, 0))
  const meshes = []
  model.traverse(node => {
    if (node.isMesh && !/ceiling|roof/i.test(node.name)) meshes.push(node)
    if (curated.length) return
    const name = node.name.replaceAll('_', ' ').trim()
    if (!/room|kitchen|living|bed|bath|pool|garage|dining|patio|terrace|foyer|lounge|office/i.test(name)) return
    const bounds = new T.Box3().setFromObject(node)
    const point = bounds.isEmpty() ? node.getWorldPosition(vec()) : bounds.getCenter(vec())
    if (bounds.isEmpty()) {
      place(name, point, point.clone().add(vec(0, 0, -1).transformDirection(node.matrixWorld)), 'interior')
    } else {
      const view = point.clone()
      view.y = Math.max(floor, bounds.min.y) + eye
      view.z += /pool/i.test(name) ? bounds.getSize(vec()).z / 2 + 2 : 1
      place(name, view, point, /pool|patio|terrace/i.test(name) ? 'exterior' : 'interior')
    }
  })
  if (curated.length) {
    places.clear()
    for (const { name, category, pos, target, mode, photo } of curated) {
      let key = name
      while (places.has(key)) key += '*'
      places.set(key, { name, category, position: vec(...pos), target: vec(...target),
        photo: typeof photo === 'string' && /^photo-\d{2}$/.test(photo) &&
          publicPhoto(meta.photos?.[photo]) ? meta.photos[photo] : null,
        walk: category === 'interior' || mode === 'walk' })
    }
  } else if (Array.isArray(meta.places)) {
    const valid = a => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite)
    for (const p of meta.places)
      if (p?.name && valid(p.position) && valid(p.target))
        place(p.name, vec(...p.position), vec(...p.target), p.category || places.get(p.name)?.category || 'interior')
  }
  const views = [...places.values()]
  const hero = places.get(initialPlace) || views[0]
  const exterior = views.find(view => view.category === 'exterior') || hero
  const interiors = views.filter(p => p.category === 'interior')
  const entrance = interiors.find(p => /foyer|entry|entrance/i.test(p.name)) || interiors[0] || hero
  // Start at the entry, then preserve the tour author's room order.
  const route = interiors.length ? [entrance, ...interiors.filter(view => view !== entrance)] : []
  let current = exterior
  const compare = $('#compare'), thumb = $('#compare img')
  thumb.referrerPolicy = 'no-referrer'
  thumb.onload = () => { thumb.hidden = false }
  thumb.onerror = () => { thumb.hidden = true }
  const dialog = document.createElement('dialog')
  const photo = document.createElement('img')
  const photoStatus = document.createElement('p')
  photoStatus.setAttribute('aria-live', 'polite')
  photo.onload = () => {
    photoStatus.hidden = true
    photo.hidden = false
  }
  photo.onerror = () => { photoStatus.textContent = 'Listing photo unavailable' }
  const close = document.createElement('button')
  close.textContent = 'Close'
  close.onclick = () => dialog.close()
  dialog.append(photoStatus,photo,close)
  canvas.after(dialog)
  compare.onclick = () => {
    resetInput()
    photo.hidden = true
    photoStatus.hidden = false
    photoStatus.textContent = 'Loading listing photo…'
    photo.alt = current.name + ' listing photo'
    dialog.setAttribute('aria-label', photo.alt)
    photo.referrerPolicy = 'no-referrer'
    photo.src = current.photo
    dialog.showModal()
  }
  dialog.onclick = e => {
    // The sheet has a paper margin, so only a click outside its box is the backdrop.
    const r = dialog.getBoundingClientRect()
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close()
  }
  function cancelMotion() {
    if (glide && orbit.enabled) {
      // Start a manual orbit where the camera is looking right now.
      camera.getWorldDirection(orbit.target).multiplyScalar(Math.max(1, camera.position.distanceTo(center))).add(camera.position)
    }
    glide = null
    pins.hidden = true
    settledAt = performance.now()+180
    draw()
  }
  const menu = $('aside'), hint = $('#hint'), levelsBar = $('#levels')
  const visibility = new Map()
  for (const level of levels) for (const object of level.hide) visibility.set(object, object.visible)
  let level = levels.find(l => l.y === 0) || levels[0]
  let walking = false, plan = false, glide, timer, dirty = true
  // Hints are separate phrases. A leading [key] renders as a keycap.
  function say(phrases, ms) {
    hint.replaceChildren(...phrases.map(phrase => {
      const item = document.createElement('span')
      const [key, text] = Array.isArray(phrase) ? phrase : [null, phrase]
      if (key) item.append(Object.assign(document.createElement('kbd'), { textContent: key }))
      item.append(text)
      return item
    }))
    hint.hidden = false
    clearTimeout(timer)
    timer = setTimeout(() => { hint.hidden = true }, ms)
  }
  const keys = new Set()
  const ring = new T.Mesh(new T.RingGeometry(.259, .299, 50),
    new T.MeshBasicMaterial({ color: 0xfffbec, transparent: true, opacity: .9, depthWrite: false }))
  ring.rotation.x = -Math.PI / 2
  ring.visible = false
  scene.add(ring)
  function draw() { dirty = true }
  orbit.addEventListener('change', draw)
  const display = createDisplay(T, renderer, scene, model, sun, camera, await scans, !!bakedLighting, mobile, pecos)
  let propsChanged = false
  propReady = () => { propsChanged = true; renderer.shadowMap.needsUpdate = true; draw() }
  orbit.addEventListener('start', () => cancelMotion())
  const viewMenu = $('#viewMenu'), viewsButton = $('#views')
  function showViews(open) {
    viewMenu.hidden = !open
    viewsButton.setAttribute('aria-expanded', open)
  }
  viewsButton.onclick = () => {
    if (!menu.inert) drawer(false)
    resetInput()
    showViews(viewMenu.hidden)
  }
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest('#viewControls')) showViews(false)
  })
  function drawer(open) {
    showViews(false)
    menu.inert = !open
    menu.setAttribute('aria-hidden', !open)
    $('#places').setAttribute('aria-expanded', open)
    levelsBar.hidden = !plan || open
    hint.hidden = true
    if (open) pins.hidden = true
    if (open) for (const [view, item] of placeButtons) {
      if (view === current && !plan) item.setAttribute('aria-current', 'location')
      else item.removeAttribute('aria-current')
    }
    if (open) resetInput()
    stick.hidden = open || !walking
  }
  function mode(id, explain = true) {
    walking = id === 'walk'
    plan = id === 'plan'
    if (pecos) updateBake()
    drawer(false)
    for (const [object, visible] of visibility) object.visible = visible
    if (plan) for (const object of level.hide) object.visible = false
    updateSun()
    orbit.enabled = !walking
    orbit.enableRotate = !plan
    fill.intensity = walking && !bakedLighting ? 3.5 : 0
    resetInput()
    ring.visible = false
    navigation()
    compare.hidden = true
    for (const name of ['walk', 'orbit', 'plan']) active($('#' + name), name === id)
    clearTimeout(timer)
    if (explain && !plan) {
      say(walking ? [touch.matches ? 'Joystick to move' : ['WASD', 'to move'], 'Drag to look', 'Tap room name to reset']
        : ['Drag to orbit', touch.matches ? 'Pinch to zoom' : 'Scroll to zoom'], 5200)
    }
    draw()
    return walking ? (mobile ? 82 : 70) :
      clamp(T.MathUtils.radToDeg(2 * Math.atan((plan ? .51 : .745) / camera.aspect)), 48, 107)
  }

  // One continuous move from the rendered pose, including when redirected.
  function move(position, target, fov, instant = false) {
    cancelMotion()
    if (orbit.enabled) orbit.target.copy(target)
    if (instant || reduced.matches) {
      camera.position.copy(position)
      camera.lookAt(target)
      camera.fov = fov
      camera.updateProjectionMatrix()
      return
    }
    const from = camera.position.clone()
    const end = new T.Euler().setFromRotationMatrix(new T.Matrix4().lookAt(position, target, camera.up), 'YXZ')
    const yaw = end.y - camera.rotation.y
    const path = [from, position]
    // Try a clear corner around a wall. Disconnected levels still get a
    // continuous fly-through when there is no walkable route.
    if (walking && Math.abs(from.y - position.y) < maxStep && !openSegment(from, position)) {
      for (const bend of [vec(from.x, from.y, position.z), vec(position.x, from.y, from.z)]) {
        if (openSegment(from, bend) && openSegment(bend, position)) {
          path.splice(1, 0, bend)
          break
        }
      }
    }
    glide = { path, started: performance.now(), duration: clamp(.85 + from.distanceTo(position) * .045, .85, 1.8),
      rotation: camera.rotation.clone(), end, yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
      fromFov: camera.fov, fov }
  }

  function frame(instant = false) {
    current = exterior
    const fov = mode('orbit')
    const half = T.MathUtils.degToRad(fov / 2)
    const distance = radius / Math.sin(Math.min(half, Math.atan(camera.aspect * Math.tan(half))))
    move(vec(.27, .52, 1).normalize().multiplyScalar(distance).add(center), center, fov, instant)
  }
  const walkButton = $('#walk'), previous = $('#previous'), next = $('#next')
  function navigation() {
    const index = route.indexOf(current)
    const reset = walking && (index >= 0 || !interiors.length)
    previous.hidden = next.hidden = !walking || index < 0 || route.length < 2
    if (!next.hidden) {
      previous.title = route[(index + route.length - 1) % route.length].name
      next.title = route[(index + 1) % route.length].name
    }
    walkButton.classList.toggle('reset', reset)
    if (reset && index >= 0 && route.length > 1) walkButton.dataset.count = (index + 1) + ' of ' + route.length
    else delete walkButton.dataset.count
    if (current.photo && thumb.dataset.photo !== current.photo) {
      thumb.hidden = true
      thumb.dataset.photo = thumb.src = current.photo
    }
    $('#walk span').textContent = reset ? current.name : interiors.length ? 'Enter house' : 'Walk'
    walkButton.title = reset ? 'Reset view in ' + current.name : entrance.name
    walkButton.setAttribute('aria-label', reset ? walkButton.title : $('#walk span').textContent)
    walkButton.onclick = () => visit(reset ? current : entrance, false, true, !reset)
  }
  function visit(view, instant = false, walk = view.walk, explain = false) {
    current = view
    move(view.position, view.target, mode(walk ? 'walk' : 'orbit', explain), instant)
  }
  function cutaway(selected) {
    level = selected
    const fov = mode('plan')
    levels.forEach((item, i) => active(levelsBar.children[i], item === level))
    const target = vec(center.x, level.y, center.z)
    const height = Math.max(size.x / camera.aspect, size.z) * .61 / Math.tan(fov * Math.PI / 360)
    move(target.clone().add(vec(0, height, height * .16)), target, fov)
  }
  function button(parent, name, action) {
    const element = document.createElement('button')
    element.textContent = name
    element.onclick = action
    parent.append(element)
    return element
  }
  const groups = new Map(), placeButtons = new Map()
  for (const view of views) {
    const category = view.category || 'Places'
    if (!groups.has(category)) {
      const heading = document.createElement('small'), grid = document.createElement('div')
      heading.textContent = category
      menu.append(heading, grid)
      groups.set(category, grid)
    }
    placeButtons.set(view, button(groups.get(category), view.name, () => visit(view)))
  }
  for (const item of levels) button(levelsBar, item.name, () => cutaway(item))
  $('#plan').hidden = !levels.length
  $('#plan').onclick = () => cutaway(level)
  $('#orbit').onclick = () => curated.length ? visit(exterior, false, false, true) : frame()
  previous.onclick = () => visit(route[(route.indexOf(current) + route.length - 1) % route.length])
  next.onclick = () => visit(route[(route.indexOf(current) + 1) % route.length])
  $('#places').onclick = () => drawer(menu.inert)

  const pins = document.createElement('div')
  pins.id = 'pins'
  canvas.after(pins)
  const markers = [...new Set([entrance,...interiors,...views])].map(view => {
    const pin = document.createElement('button')
    pin.setAttribute('aria-label', view.name)
    pin.onclick = () => visit(view)
    pins.append(pin)
    return {view,pin}
  })
  const lastPosition = vec(), lastRotation = new T.Quaternion()
  let settledAt = 0, lastFov
  // Keep markers and the place directory clear of the address plate.
  let hudBottom = 0
  const hud = $('header')
  new ResizeObserver(() => {
    hudBottom = hud.getBoundingClientRect().bottom
    document.body.style.setProperty('--hud-bottom', hudBottom + 'px')
    pins.hidden = true
  }).observe(hud, { box: 'border-box' })
  function projectPins() {
    const shown = []
    for (const {view,pin} of markers) {
      pin.hidden = true
      if (walking || view === current || shown.length >= 6) continue
      const point = view.position.clone().project(camera)
      const x = (point.x+1)*innerWidth/2, y = (1-point.y)*innerHeight/2
      if (!(Math.abs(point.z)<1 && x>24 && x<innerWidth-24 && y>Math.max(135, hudBottom+22) && y<innerHeight-160) ||
          shown.some(p => Math.hypot(x-p.x,y-p.y)<54)) continue
      if (current.photo && x>innerWidth-150 && y>innerHeight-(innerWidth<=880 ? 225 : 170)) continue
      shown.push({x,y})
      pin.style.left = x+'px'
      pin.style.top = y+'px'
      pin.classList.toggle('flip', x > innerWidth-220)
      pin.hidden = false
    }
    pins.hidden = false
  }
  const ray = new T.Raycaster()
  // A street viewpoint can start beyond the edge of the authored landscaping.
  const area = box.clone()
  for (const view of views) area.expandByPoint(view.position)
  area.expandByScalar(2)
  // Local walking stays near the selected viewpoint. Use room controls for
  // longer trips, where the scene may have gaps or disconnected floors.
  const reach = 4, maxStep = .32
  // Guided travel can exceed local walking reach, but must stay on a
  // continuous floor. Check eye-level geometry even without scene callbacks.
  function openSegment(from, to) {
    const delta = to.clone().sub(from), distance = delta.length()
    if (distance > 16 || Math.abs(delta.y) > maxStep) return false
    if (distance && new T.Raycaster(from, delta.clone().normalize(), 0, distance)
      .intersectObjects(meshes, false).length) return false
    const count = Math.ceil(distance / .08)
    for (let i = 0; i <= count; i++) {
      const t = count ? i/count : 0
      const x = from.x + delta.x*t, z = from.z + delta.z*t, y = from.y + delta.y*t - eye
      if (walkableHeight(x, z, y) === undefined) return false
    }
    return true
  }
  function floorAt(x, z, y) {
    const anchor = current.position
    if (current.category === 'interior' && Math.hypot(x-anchor.x, z-anchor.z) > reach) return
    return walkableHeight(x, z, y)
  }
  function walkableHeight(x, z, y) {
    const height = ground ? ground(x, z, y) : y
    if (!Number.isFinite(height) || Math.abs(height-y) > maxStep ||
        (clear && !clear(x, z, height))) return
    return height
  }
  // Validate the entire segment before moving, even with reduced motion or
  // a slow frame. Stop on the near side of an obstruction.
  function pathTo(point) {
    const from = camera.position, dx = point.x-from.x, dz = point.z-from.z
    const distance = Math.hypot(dx, dz)
    const count = Math.ceil(Math.min(distance, reach) / .08)
    const path = [from.clone()]
    let y = from.y-eye
    if (!ground && Math.abs(point.y-y) > maxStep) return []
    for (let i = 1; i <= count; i++) {
      const t = i/count * Math.min(1, reach/distance)
      const x = from.x + dx*t, z = from.z + dz*t
      const height = floorAt(x, z, y)
      if (height === undefined) break
      y = ground ? height : T.MathUtils.lerp(from.y-eye, point.y, t)
      path.push(vec(x, y+eye, z))
    }
    return path
  }
  function targetAt(x, y) {
    ray.setFromCamera({ x: x / innerWidth * 2 - 1, y: 1 - y / innerHeight * 2 }, camera)
    const [hit] = ray.intersectObjects(meshes, false)
    if (hit) {
      const world = new T.Matrix4(), normal = new T.Matrix3()
      if (!hit.face || hit.point.y > camera.position.y + .05) return
      world.copy(hit.object.matrixWorld)
      if (hit.instanceId != null) {
        hit.object.getMatrixAt(hit.instanceId, world)
        world.premultiply(hit.object.matrixWorld)
      }
      const up = hit.face.normal.clone().applyNormalMatrix(normal.getNormalMatrix(world))
      if (up.y > .7 && area.containsPoint(hit.point)) {
        return pathTo(hit.point)
      }
      return
    }
  }
  function mark(path) {
    const point = path?.length > 1 && path.at(-1)
    ring.visible = !!point
    if (point) ring.position.copy(point).y += .035-eye
    draw()
  }
  const pointers = new Map()
  const gap = () => {
    const [a,b] = pointers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  function zoom(delta) {
    camera.fov = clamp(camera.fov * delta, 25, 95)
    camera.updateProjectionMatrix()
    draw()
  }
  canvas.onwheel = e => {
    if (!walking) return
    cancelMotion()
    e.preventDefault()
    zoom(Math.exp(e.deltaY * .001))
  }
  canvas.onpointerdown = e => {
    cancelMotion()
    drawer(false)
    if (!walking) return
    canvas.setPointerCapture(e.pointerId)
    const { clientX: x, clientY: y } = e
    pointers.set(e.pointerId, { x, y, x0: x, y0: y, start: performance.now(), tap: true })
    if (pointers.size > 1) for (const p of pointers.values()) p.tap = false
  }
  canvas.onpointermove = e => {
    if (!walking) return
    const { clientX: x, clientY: y } = e
    const p = pointers.get(e.pointerId)
    if (!p) {
      if (!glide) mark(targetAt(x, y))
      return
    }
    const dx = x - (p.tap ? p.x0 : p.x), dy = y - (p.tap ? p.y0 : p.y)
    const distance = pointers.size === 2 && gap()
    p.x = x
    p.y = y
    if (Math.hypot(x - p.x0, y - p.y0) >= 8) p.tap = false
    if (distance) {
      mark(null)
      zoom(distance / Math.max(1, gap()))
    } else if (!p.tap) {
      glide = null
      camera.rotation.y += dx * .003
      camera.rotation.x = clamp(camera.rotation.x + dy * .003, -1.45, 1.45)
      camera.rotation.z = 0
      mark(null)
    }
  }
  canvas.onpointercancel = e => pointers.delete(e.pointerId)
  canvas.onpointerleave = () => { if (!glide) mark(null) }
  canvas.onpointerup = e => {
    const p = pointers.get(e.pointerId)
    pointers.delete(e.pointerId)
    if (!walking || !p?.tap || performance.now() - p.start >= 250 ||
        Math.hypot(e.clientX - p.x0, e.clientY - p.y0) >= 8) return
    const path = targetAt(e.clientX, e.clientY)
    if (!path || path.length < 2) return mark(null)
    if (reduced.matches) {
      camera.position.copy(path.at(-1))
      mark(null)
    } else {
      mark(path)
      glide = { started: performance.now(), duration: .65, path }
    }
  }
  const stick = $('#stick')
  const input = vec()
  let stickId = null, sprint = false
  function releaseStick() {
    stickId = null
    input.set(0, 0, 0)
    stick.firstChild.style.transform = ''
  }
  function resetKeys() {
    keys.clear()
    sprint = false
  }
  function resetInput() {
    resetKeys()
    pointers.clear()
    releaseStick()
  }
  function steer(e) {
    if (e.pointerId !== stickId) return
    const r = stick.getBoundingClientRect()
    input.set(e.clientX - r.left - r.width / 2, 0, e.clientY - r.top - r.height / 2)
      .divideScalar(31).clampLength(0, 1)
    stick.firstChild.style.transform = 'translate(' + input.x * 24 + 'px,' + input.z * 24 + 'px)'
  }
  stick.onpointerdown = e => {
    if (stickId !== null) return
    cancelMotion()
    stickId = e.pointerId
    stick.setPointerCapture(stickId)
    steer(e)
  }
  stick.onpointermove = steer
  stick.onpointerup = stick.onpointercancel = stick.onlostpointercapture = e => {
    if (e.pointerId === stickId) releaseStick()
  }
  // macOS can swallow a shortcut's letter keyup while Command is down.
  function shortcut(e) {
    return e.metaKey || e.ctrlKey || e.key === 'Meta' || e.key === 'Control'
  }
  addEventListener('keydown', e => {
    if (shortcut(e)) return resetKeys()
    if (dialog.open) return
    if (e.key === 'Escape') {
      if (!viewMenu.hidden) viewsButton.focus()
      if (!menu.inert) $('#places').focus()
      drawer(false)
    }
    if (!walking || !menu.inert || !viewMenu.hidden) return
    if (e.target.isContentEditable || e.target.matches?.('input, textarea')) return
    sprint = e.shiftKey
    if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) {
      e.preventDefault()
      cancelMotion()
      keys.add(e.code)
    }
  })
  addEventListener('keyup', e => {
    if (shortcut(e)) return resetKeys()
    sprint = e.shiftKey
    keys.delete(e.code)
  })
  addEventListener('blur', resetInput)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetInput()
  })
  document.addEventListener('pointerlockchange', () => {
    if (!document.pointerLockElement) resetInput()
  })

  function step(x, z) {
    const p = camera.position, y = p.y - eye
    if (!area.containsPoint(vec(x, p.y, z))) return
    const height = floorAt(x, z, y)
    if (height !== undefined) p.set(x, height + eye, z)
  }
  function walk(dt) {
    const delta = input.clone()
    delta.x += (keys.has('KeyD') || keys.has('ArrowRight')) - (keys.has('KeyA') || keys.has('ArrowLeft'))
    delta.z += (keys.has('KeyS') || keys.has('ArrowDown')) - (keys.has('KeyW') || keys.has('ArrowUp'))
    if (!delta.lengthSq()) return
    glide = null
    delta.clampLength(0, 1).applyAxisAngle(camera.up, camera.rotation.y)
      .multiplyScalar(dt * (sprint ? 4.6 : 2.67) / 3)
    // Resolve axes separately to slide along walls, sampling the floor after each step.
    const p = camera.position, x = p.x, z = p.z
    for (let i = 0; i < 3; i++) {
      if (delta.x) step(p.x + delta.x, p.z)
      if (delta.z) step(p.x, p.z + delta.z)
    }
    if (p.x === x && p.z === z && hint.hidden) {
      say([next.hidden ? 'Choose another view in Places' : 'Use ‹ › to change rooms or tap the room name to reset'], 3500)
    }
    mark(null)
  }
  function resize() {
    renderer.setSize(innerWidth, innerHeight, false)
    camera.aspect = innerWidth / innerHeight
    if (orbit.enabled && !plan) camera.fov = clamp(T.MathUtils.radToDeg(2 * Math.atan(.745 / camera.aspect)), 48, 107)
    camera.updateProjectionMatrix()
    if (plan) cutaway(level)
    pins.hidden = true
    draw()
  }
  addEventListener('resize', resize)
  resize()
  if (mobile && curated.length) visit(exterior, true, false, true)
  else if (curated.length) visit(hero, true, hero.walk, true)
  else frame(true)
  lighting(0)
  const clock = new T.Clock()
  function tick() {
    const dt = Math.min(clock.getDelta(), .058)
    if (dialog.open) return requestAnimationFrame(tick)
    if (walking && (keys.size || stickId !== null)) walk(dt)
    if (orbit.enabled && !glide) orbit.update()
    if (glide) {
      const { path } = glide
      const t = T.MathUtils.smoothstep((performance.now() - glide.started) / 1000, 0, glide.duration)
      const sample = t * (path.length - 1)
      const i = Math.min(Math.floor(sample), path.length - 2)
      camera.position.lerpVectors(path[i], path[i + 1], sample-i)
      if (glide.end) {
        const { rotation, end, yaw, fromFov, fov } = glide
        camera.rotation.set(T.MathUtils.lerp(rotation.x, end.x, t), rotation.y + yaw*t, 0)
        camera.fov = T.MathUtils.lerp(fromFov, fov, t)
        camera.updateProjectionMatrix()
      }
      if (t === 1) {
        camera.position.copy(path.at(-1))
        glide = null
        ring.visible = false
      }
      draw()
    }
    const moving = glide || pointers.size || stickId !== null || keys.size || !lastPosition.equals(camera.position) ||
      !lastRotation.equals(camera.quaternion) || lastFov !== camera.fov
    if (moving || plan || !menu.inert) {
      lastPosition.copy(camera.position)
      lastRotation.copy(camera.quaternion)
      lastFov = camera.fov
      pins.hidden = true
      settledAt = performance.now()+180
    } else if (pins.hidden && performance.now() >= settledAt) projectPins()
    compare.hidden = !current.photo || !!glide || plan || !menu.inert || pins.hidden
    if (dirty) {
      if (propsChanged) {
        display.prepare()
        propsChanged = false
      }
      const anchor = walking ? camera.position : orbit.target
      const nearest = [...lamps].sort((a,b) => anchor.distanceToSquared(a) - anchor.distanceToSquared(b))
      bulbs.forEach((bulb, i) => {
        const lamp = nearest[i]
        bulb.position.copy(lamp)
        bulb.intensity = (lamp.intensity ?? 4) * [0, .86, 1.68][time]
      })
      display.render(time, plan, pecos ? current.category === 'interior' : walking, !!moving)
      // Re-render at full resolution with contact shadows once motion stops.
      dirty = !!moving
    }
    requestAnimationFrame(tick)
  }
  tick()
  status.hidden = true
  $('#viewControls').hidden = false
  $('nav').hidden = false
}

start().catch(error => {
  console.error('Could not initialize the tour', error)
  status.textContent = 'Unable to display this scene. Check WebGL support.'
})
