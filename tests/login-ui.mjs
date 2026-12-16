// Exercise the actual home.js handlers with deterministic Turnstile callbacks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate as tick } from 'node:timers/promises'

const elements = {}
function element() {
  return {
    children: [], value: '', textContent: '',
    append(...children) { this.children.push(...children) },
    querySelector(key) { return this[key] ??= element() },
    setAttribute() {}, focus() {},
    showModal() { this.open = true },
    close() { this.open = false; this.onclose() },
    addEventListener(name, fn) { this['on'+name] = fn },
  }
}
const $ = id => elements[id] ??= element()
let callbacks, reply, removed = 0
const turnstile = {
  render(selector, options) { callbacks = options; return 'widget' },
  getResponse() { return 'token' },
  reset() { callbacks['error-callback'](); callbacks.callback() },
  remove() { removed++ },
}
const window = {turnstile, addEventListener() {}}
runInNewContext(readFileSync('public/home.js','utf8'), {
  window, turnstile, location: { hash: '' }, setInterval() {},
  document: {getElementById: $, createElement: element},
  fetch(path) {
    if (path === '/api/login') return reply
    return Response.json(path === '/api/config' ? {turnstileSitekey:'test'} : [])
  },
})
const event = { preventDefault() {} }
$('url').value = '123 Main St'
$('email').value = 'a@example.com'
async function open() {
  $('create').onsubmit(event)
  await tick()
  callbacks.callback()
}
const submit = () => $('send').onsubmit(event)
await open()
for (const status of [400,403,429,503]) {
  reply = Response.json({error:'Server error '+status}, {status})
  await submit()
  assert.equal($('problem').textContent, 'Server error '+status)
  assert.equal($('challengeError').textContent, '')
  assert.equal($('send').querySelector('button').disabled, false)
}
reply = Response.json({sent:true})
await submit()
assert.equal(removed, 1)
callbacks['error-callback']()
assert.equal($('loginTitle').textContent, 'Check your email')
assert.equal($('problem').textContent + $('challengeError').textContent, '')
$('login').close()
const limit = () => Response.json({limit:'daily',error:'Full'}, {status:429})
await open()
reply = limit()
await submit()
assert.equal(removed, 2)
assert.match($('loginTitle').textContent, /waitlist/)
assert.equal($('instructions').children.length, 0)
$('login').close()
await open()
reply = Response.json({limit:'email',error:'Free tours used'}, {status:429})
await submit()
const contact = $('instructions').children.find(child => child.href)
assert.equal(contact.href, 'mailto:miguel@camelai.com')
assert.equal(contact.textContent, 'miguel@camelai.com')
$('login').close()
for (const reopen of [false,true]) {
  await open()
  const pending = Promise.withResolvers()
  reply = pending.promise
  const request = submit()
  $('login').close()
  if (reopen) await open()
  pending.resolve(limit())
  await request
  assert.equal($('login').open, reopen)
  assert.equal($('loginTitle').textContent, 'Sign in to create')
}
console.log('PASS login error persistence, widget teardown, late responses')

const signedIn = {}
const find = id => signedIn[id] ??= element()
const requests = []
let expired = false
runInNewContext(readFileSync('public/home.js','utf8'), {
  window, turnstile, location: {hash:''}, setInterval() {},
  document: {getElementById:find, createElement:element},
  fetch(path, options) {
    requests.push([path, options?.body])
    if (path === '/api/me') return Response.json({email:'signed@example.com'})
    if (path === '/api/jobs') return expired ? Response.json({}, {status:401}) :
      Response.json({id:'tour',url:'123 Main St',status:'ready',steps:[],elapsedMs:1})
    if (path === '/api/config') return Response.json({turnstileSitekey:'test'})
    return Response.json([])
  },
})
find('steps').replaceChildren = () => {}
find('progress').scrollIntoView = () => {}
find('url').value = '123 Main St'
await find('create').onsubmit(event)
assert.equal(find('accountEmail').textContent,'signed@example.com')
assert.equal(find('account').hidden,false)
assert.equal(find('view').href,'/house/tour')
assert.deepEqual(requests.map(([path])=>path),['/api/me','/api/gallery','/api/jobs'])
assert.deepEqual(JSON.parse(requests.at(-1)[1]),{url:'123 Main St'})
expired = true
find('url').value = '456 Main St'
await find('create').onsubmit(event)
assert.equal(find('account').hidden,true)
assert.equal(find('loginTitle').textContent,'Sign in to create')
assert.equal(find('send').hidden,false)
console.log('PASS signed-in submit and expired-session fallback')
