// Run from the repo root with node tests/plan-render.mjs (Playwright + Chromium).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd()] }))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})

// FrontSide boxes viewed straight down show only their top faces. Clipping
// above 1.35 m would remove all three landmarks from the ground floor.
const source = `
export function buildScene(T) {
  const root = new T.Group()
  function box(x,y,z,w,h,d,color) {
    const mesh = new T.Mesh(new T.BoxGeometry(w,h,d), new T.MeshBasicMaterial({color}))
    mesh.position.set(x,y+h/2,z)
    root.add(mesh)
    return mesh
  }
  box(-3,0,0,.3,3,8,0xff0000)
  for (let i=0; i<10; i++) box(0,0,2.25-i*.5,1,(i+1)*.3,.5,0x00ff00)
  box(3,3,0,2,.1,2,0x0000ff) // A forgotten ceiling must remain visible.
  const upper = box(0,6,0,10,.1,10,0xffff00)
  return {root, places:[], levels:[
    {name:'Ground', y:0, hide:[upper]}, {name:'Upper', y:3, hide:[]}
  ]}
}`
try {
  const page = await browser.newPage({offline:true, viewport:{width:1100,height:1100}})
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== 'http://preview.local') return route.abort()
    if (url.pathname === '/glb/plan.html') return route.fulfill({contentType:'text/html', body:'<!doctype html><body>'})
    if (url.pathname === '/glb/source.js') return route.fulfill({contentType:'text/javascript', body:source})
    return route.fulfill({path:'public' + url.pathname})
  })
  await page.goto('http://preview.local/glb/plan.html')
  const pixels = await page.evaluate(async () => {
    const {prepare} = await import('./plan.js')
    const rooms = [{name:'Hall', rect:[-5,-5,10,10]}]
    await prepare({floors:[{name:'Ground', y:0, rooms, stairs:[-.5,-2.5,1,5]}, {name:'Upper', y:3, rooms}]})
    const [view, overlay] = document.querySelectorAll('canvas')
    const sample = document.createElement('canvas').getContext('2d')
    // 10 m floor plus 10% margin on either side.
    const pixel = (x,z) => {
      sample.drawImage(view, Math.round((x+6)*1100/12), Math.round((z+6)*1100/12), 1,1,0,0,1,1)
      return [...sample.getImageData(0,0,1,1).data].slice(0,3)
    }
    window.drawFloor(0)
    const ground = [pixel(-3,0), pixel(0,-2.25), pixel(3,0)]
    const stairs = [...overlay.getContext('2d').getImageData(510,321,1,1).data]
    window.drawFloor(1)
    return {ground, stairs, upper:pixel(-3,0)}
  })
  assert.deepEqual(pixels.ground, [[255,0,0],[0,255,0],[0,0,255]])
  assert.deepEqual(pixels.stairs, [0,102,255,255])
  assert.deepEqual(pixels.upper, [255,255,0])
  console.log('PASS plan wall tops, stairs, overlay, missed ceiling and level visibility restoration')
} finally {
  await browser.close()
}
