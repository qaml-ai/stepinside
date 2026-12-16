// Run against wrangler dev --local --port 8787. Set SCREENSHOTS to save the form states.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd()] }))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
})
const origin = 'http://127.0.0.1:' + (process.env.LOCATION_PORT || 8787)
const folder = process.env.SCREENSHOTS
const address = { house_number: '1508', road: 'Roscomare Rd', city: 'Los Angeles', state: 'CA', postcode: '90077' }
const expected = '1508 Roscomare Rd, Los Angeles, CA 90077'

async function check(width) {
  const mobile = width < 600
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile,
    geolocation: { latitude: 34.1, longitude: -118.45 }, permissions: ['geolocation'],
  })
  const page = await context.newPage()
  const unexpected = []
  let reverse, requests = 0
  page.on('pageerror', error => unexpected.push(error.message))
  await page.route('**/*', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === origin && req.method() === 'GET') return route.continue()
    if (url.origin === 'https://nominatim.openstreetmap.org' && url.pathname === '/reverse') {
      requests++
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        format:'jsonv2', lat:requests === 1 ? '34.10000' : '34.20000', lon:'-118.45000', zoom:'18', addressdetails:'1',
      })
      return reverse(route)
    }
    unexpected.push(req.url())
    return route.abort()
  })
  await page.goto(origin)
  await page.evaluate(async () => {
    await document.fonts.ready
    window.actions = []
    for (const [selector, event] of [['#create','submit'], ['#go','click']]) {
      document.querySelector(selector).addEventListener(event, e => {
        window.actions.push(event)
        e.preventDefault()
        e.stopImmediatePropagation()
      }, true)
    }
  })
  const field = page.locator('#url')
  const locate = page.getByRole('button', { name: 'Use my current location' })
  const alert = page.locator('#alert')
  const shot = async name => {
    if (folder) await page.screenshot({ path: folder + '/' + width + '-' + name + '.png' })
  }
  assert.equal(await locate.getAttribute('type'), 'button')
  assert.ok(await page.evaluate(() => {
    const [row, input, button, paste] = ['.input','#url','#locate','#paste'].map(s => document.querySelector(s).getBoundingClientRect())
    return row.left >= 0 && row.right <= innerWidth && input.width >= 110 && input.right <= button.left &&
      button.width >= 44 && button.height >= 44 && button.right <= paste.left && paste.right <= row.right &&
      button.top === paste.top && input.top >= row.top && input.bottom <= row.bottom
  }), 'input and buttons fit at ' + width)
  await shot('before')
  async function delayedLookup() {
    const pending = page.waitForRequest('https://nominatim.openstreetmap.org/**')
    const { promise, resolve } = Promise.withResolvers()
    reverse = async route => {
      await promise
      await route.fulfill({ json: { address } })
    }
    await locate.click()
    await pending
    assert.ok(await locate.isDisabled())
    assert.equal(await locate.getAttribute('aria-busy'), 'true')
    return resolve
  }
  const release = await delayedLookup()
  await shot('busy')
  release()
  await page.waitForSelector('#locate:enabled')
  assert.equal(await field.inputValue(), expected)
  assert.equal(await alert.textContent(), '')
  assert.ok(await page.locator('#osm').isVisible())
  await shot('after')
  await context.clearPermissions()
  for (const [state, message, code] of [
    ['denied', /access was denied/, 1], ['unavailable', /get your location/, 2],
    ['timeout', /get your location/, 3], ['unsupported', /get your location/],
    ['network', /find an address/], ['non-ok', /find an address/], ['no-road', /find an address/],
  ]) {
    await field.fill('42 Main Street')
    await page.evaluate(({code, state}) => {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: state === 'unsupported' ? undefined : {
        getCurrentPosition(ok, fail) {
          if (code) fail({code})
          else ok({coords:{latitude:34.2, longitude:-118.45}})
        },
      }})
    }, {code, state})
    reverse = route => state === 'network' ? route.abort() : state === 'non-ok'
      ? route.fulfill({status:503}) : route.fulfill({json:{address:{city:'Los Angeles'}}})
    await locate.click()
    await page.waitForSelector('#locate:enabled')
    assert.match(await alert.textContent(), message)
    assert.equal(await field.inputValue(), '42 Main Street')
    await shot(state)
    await field.press('End')
    await field.press('A')
    assert.equal(await field.inputValue(), '42 Main StreetA')
    assert.equal(await alert.textContent(), '')
  }
  const finish = await delayedLookup()
  await field.fill('123 My New Address')
  finish()
  await page.waitForSelector('#locate:enabled')
  assert.equal(await field.inputValue(), '123 My New Address')
  assert.equal(await alert.textContent(), '')
  assert.equal(requests, 5)
  assert.deepEqual(await page.evaluate(() => window.actions), [])
  assert.equal(page.url(), origin + '/')
  assert.deepEqual(unexpected, [])
  await context.close()
  console.log('PASS location', width)
}

try {
  if (folder) await mkdir(folder, {recursive:true})
  for (const width of [1440,320,375,390]) await check(width)
} finally {
  await browser.close()
}
