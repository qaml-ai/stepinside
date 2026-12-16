// Serve the instrumented tour locally on port 8876, or set VIEWER_PORT.
// From the repo root, run node tests/viewer-controls.mjs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd()] }))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
})
const url = 'http://127.0.0.1:' + (process.env.VIEWER_PORT || 8876) + '/house/577dbe28-54e7-4ae0-99de-8c32865987cc'

async function checkViewer(mobile) {
  const viewport = mobile ? {width:390, height:844} : {width:1024, height:720}
  const page = await browser.newPage({viewport, isMobile:mobile, hasTouch:mobile, reducedMotion:'reduce'})
  page.on('pageerror', console.error)
  await page.route('**/*', route => route.request().url().startsWith(new URL(url).origin + '/') ? route.continue() : route.abort())
  await page.goto(url)
  await page.locator('#walk').click({timeout:90000})
  await page.waitForFunction(() => window.__dbg.walking)

  const x = viewport.width / 2, y = viewport.height / 2
  const rotation = () => page.evaluate(() => {
    const {x, y} = window.__dbg.camera.rotation
    return {pitch:x, yaw:y}
  })
  const before = await rotation()
  if (mobile) {
    const session = await page.context().newCDPSession(page)
    const touch = (type, ...touchPoints) => session.send('Input.dispatchTouchEvent', {type, touchPoints})
    await touch('touchStart', {x, y})
    await touch('touchMove', {x:x+100, y:y+80})
    await touch('touchEnd')
  } else {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x+100, y+80)
    await page.mouse.up()
  }
  const after = await rotation()
  console.log(mobile ? 'touch' : 'mouse', {yaw:after.yaw-before.yaw, pitch:after.pitch-before.pitch})
  assert.ok(after.yaw > before.yaw, 'drag right turns the camera left')
  assert.ok(after.pitch > before.pitch, 'drag down turns the camera up')
  if (!mobile) await checkKeyboard(page)
  await page.close()
}

try {
  await checkViewer(false)
  await checkViewer(true)
} finally {
  await browser.close()
}

async function checkKeyboard(page) {
  const keyboard = page.keyboard
  const held = () => page.evaluate(() => window.__dbg.keys)
  const position = () => page.evaluate(() => window.__dbg.camera.position.toArray())
  const frames = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))

  const start = await position()
  await keyboard.down('w')
  assert.deepEqual(await held(), ['KeyW'])
  await frames()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  assert.deepEqual(await held(), [])
  const stopped = await position()
  assert.notDeepEqual(stopped, start, 'W moved the camera')
  await frames()
  assert.deepEqual(await position(), stopped, 'blur stopped the camera')
  await keyboard.up('w')

  await keyboard.down('Shift')
  await keyboard.down('w')
  assert.deepEqual(await held(), ['KeyW'])
  await keyboard.up('w')
  assert.deepEqual(await held(), [])
  await keyboard.up('Shift')

  for (const event of ['visibilitychange', 'pointerlockchange']) {
    await keyboard.down('w')
    assert.deepEqual(await held(), ['KeyW'])
    await page.evaluate(type => {
      if (type === 'visibilitychange') Object.defineProperty(document, 'hidden', {value:true, configurable:true})
      document.dispatchEvent(new Event(type))
      if (type === 'visibilitychange') delete document.hidden
    }, event)
    assert.deepEqual(await held(), [], event)
    await keyboard.up('w')
  }

  // Simulate the missing letter keyup without triggering browser shortcuts.
  for (const key of ['Meta', 'Control']) {
    await keyboard.down('w')
    await page.evaluate(key => {
      window.dispatchEvent(new KeyboardEvent('keyup', {key, code:key+'Left'}))
    }, key)
    assert.deepEqual(await held(), [], key + ' release')
    await keyboard.up('w')
    await keyboard.down(key)
    await keyboard.down('d')
    assert.deepEqual(await held(), [], key + '+D')
    await keyboard.up(key)
    await keyboard.up('d')
  }

  for (const tag of ['input', 'textarea', 'div']) {
    await page.evaluate(tag => {
      const field = document.body.appendChild(document.createElement(tag))
      if (tag === 'div') field.contentEditable = 'true'
      field.focus()
    }, tag)
    await keyboard.down('w')
    assert.deepEqual(await held(), [], tag)
    await keyboard.up('w')
    await page.evaluate(() => document.activeElement.remove())
  }
  console.log('keyboard checks passed')
}
