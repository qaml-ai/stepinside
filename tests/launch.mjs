// Run from the repo root with node tests/launch.mjs. Siteverify is simulated locally.
// Use a clean temporary Worker copy with local bindings and Cloudflare test keys.
import './login-ui.mjs'
import { surface } from '../public/glb/display.js'
import { checkPlan } from '../public/glb/plan.js'
import { createServer } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'

const mesh = {
  geometry: {attributes:{normal:{}, uv:{}}, boundingBox:{min:{x:0,y:0,z:0}, max:{x:1,y:1,z:1}}},
  scale: {x:1,y:1,z:1},
}
for (const [name, expected] of Object.entries({
  art1:'art', TVWall:'paint', wall1:'paint', paint2:'paint', water1:'water', pool1:'water',
  castStone:'stone', cast_stone:'stone', limestone_wall:'tile', sandstoneWall:'tile',
  poolHouse:undefined, poolWall:'paint',
  hearth:undefined, earth:undefined, partition:undefined, barCart:undefined,
  hearthStone:'ashlar', hearthBrick:'brick', partitionWall:'paint',
  pool_deck:undefined, pool_tile:'tile', pool_coping:undefined, poolPatio:undefined,
  ivory_rug:'rug', cream_carpet:'rug', oak_wall:'oak', wood_wall:'oak',
  stone:'ashlar', 'cast stone':'stone', brick:'brick', oak:'oak', walnut:'walnut',
  marble:'marble', tile:'tile', shingle:'shingle', grass:'grass', rug:'rug', paint:'paint',
  fabric:'fabric', water:'water', poolWater:'water', foliage:'foliage', art:'art', wall_art:'art',
})) {
  const material = {name, color:{getHex:()=>0}}
  assert.equal(surface(mesh, material), expected, name)
  assert.equal(surface({...mesh, name}, {...material, name:''}), expected, 'mesh ' + name)
}
console.log('PASS named material and mesh finishes')

const floor = { name:'Ground', y:0, rooms:[{name:'Living', rect:[-4,-3,4,6]}] }
const plan = { floors:[floor], photos:{'photo-01':'Living'} }
const tour = { levels:[{name:'Ground', y:0, hide:[]}], places:[{name:'Living', photo:'photo-01'}] }
assert.deepEqual(checkPlan(plan, tour), [])
assert.deepEqual(checkPlan({...plan, photos:{'photo-01':'Kitchen'}}, tour), ['Living uses photo-01 labeled Kitchen'])
assert.deepEqual(checkPlan({...plan, photos:{}}, tour), ['Living uses photo-01 labeled unmapped'])
assert.throws(() => checkPlan(plan, {...tour, levels:[]}), /one uniquely named/)
assert.throws(() => checkPlan({...plan, floors:[{...floor, y:3}]}, tour), /level name/)
assert.throws(() => checkPlan({...plan, floors:[{...floor, rooms:[{name:'Living', rect:[0,0,0,4]}]}]}, tour), /width,depth/)

const withFloor = patch => checkPlan({...plan, floors:[{...floor, ...patch}]}, tour)
assert.deepEqual(withFloor({y:.01, stairs:[0,0,1,3]}), [])
assert.throws(() => withFloor({y:.011}), /level name/)
assert.throws(() => withFloor({stairs:[0,0,-1,2]}), /stairs/)
assert.throws(() => withFloor({name:' '}), /uniquely named/)
assert.throws(() => withFloor({rooms:[{name:' '}]}), /named rooms/)
assert.throws(() => checkPlan(plan, {...tour, places:{}}), /named places/)
assert.throws(() => checkPlan(plan, {...tour, places:[{name:''}]}), /named places/)

const cwd = mkdtempSync(tmpdir() + '/stepinside-')
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = String(probe.address().port)
probe.close()
await once(probe, 'close')
const origin = 'http://127.0.0.1:' + port
const read = path => readFileSync(path, 'utf8')
assert.deepEqual(JSON.parse(read('wrangler.jsonc')).assets.run_worker_first,
  ['/', '/index.html', '/api/*', '/house/*', '/scenes/*', '/glb', '/glb/*', '/kit/*', '/_headers', '/*/_headers'])
const write = (path, data) => writeFileSync(cwd + '/' + path, data)
for (const path of ['public', 'launch.js', 'previews.js', 'worker.js', 'wrangler.jsonc'])
  cpSync(path, cwd + '/' + path, { recursive: true })
write('.dev.vars', `CAMELRUN_API_KEY=dummy
TURNSTILE_SITEKEY=" 1x00000000000000000000AA "
TURNSTILE_SECRET=" 1x0000000000000000000000000000000AA "`)

// Stub only the paid generation step, capture email locally, and seed local state.
write('index.js', read('index.js')
  .replace('await session.saveSession(result.email);', `
    if (result.email === "unsaved@example.com") throw Error("fixture failure: " + result.email);
    await session.saveSession(result.email);`)
  .replace('new CamelRunner(this.env).start(resume)', 'this.env.testRunner?.start(resume) ?? new CamelRunner(this.env).fixtureStart(resume)')
  .replace('async *start(job) {', `async *fixtureStart(job) {
    if (job.email === "fail@example.com") throw new UserError("fixture failure");
    job.facts = {address: '123 "Main" & <Elm> O\\'Brien'};
    job.approved = {"photo-01":"https://example.com/main.jpg"};
    yield {scene: "export function buildScene() {}"};
  }
  async *start(job) {`)
  .replace('async admit(email, id) {', `async sessionFixture(expire) {
    const session = await this.ctx.storage.get("session");
    if (expire) await this.ctx.storage.put("session", {...session, expires: 1});
    return session || null;
  }
  async fixture(seed) {
    if (seed) await this.ctx.storage.put("daily", seed);
    return this.ctx.storage.sql.exec("SELECT email, day, createdAt FROM waitlist ORDER BY createdAt, rowid").toArray();
  }
  async admit(email, id) {`)
  .replace('await notifyReady(this.env, job)', `await notifyReady({...this.env, EMAIL:{send: async mail => {
    if (mail.to === "broken@example.com") throw Error("recipient rejected: " + mail.to);
    await this.env.SCENES.put("mail/"+job.id, JSON.stringify(mail));
  }}}, job)`)
  .replace('const { pathname, origin } = new URL(request.url);', `const { pathname, origin } = new URL(request.url);
    if (pathname === "/runner") {
      const runner = new CamelRunner({...env, CAMELRUN_MODEL:"openai/gpt-6.3-astra"});
      const calls = [];
      let saved = {id:"test", url:"123 Main", status:"running", stage:"starting", steps:[]};
      const storage = {
        get: async () => structuredClone(saved),
        put: async (_, value) => { saved = structuredClone(value); },
        setAlarm: async () => {},
      };
      const runAlarm = () => TourJob.prototype.alarm.call({ctx:{storage}, env:{testRunner:runner}});
      runner.request = async (path, method, body, timeoutMs) => {
        calls.push({path, method:method ?? "GET", body, timeoutMs, saved});
        if (path.endsWith("/repo")) return {repoId:"test-repo"};
        if (path.endsWith("/runs")) {
          if (!saved.retries) throw Error("lost run response");
          return {id:"test-run", status:"running"};
        }
        if (path.endsWith("/runs/test-run")) return {id:"test-run", status:"completed"};
        if (path.endsWith("/read-all?path=out/")) return {files:[
          {path:"out/plan.json", content:"{}", size:2},
          {path:"out/scene.js", content:"scene", size:5},
          {path:"out/listing.json", content:"{}", size:2},
        ]};
        return {};
      };
      await runAlarm(); // Save seed, then lose the run response.
      await runAlarm(); // Retry the same idempotency key.
      await runAlarm(); // Poll the saved run and checkpoint collection.
      const events = [];
      for await (const event of runner.start(saved)) events.push(event);
      return json({calls, events});
    }
    if (pathname === "/session") return json(await (await currentSession(request, env)).sessionFixture(request.method === "POST"));
    if (pathname === "/fixture") return json(await admissions(env).fixture(await request.json()));
    if (pathname.startsWith("/mail/")) return json(await (await env.SCENES.get(pathname.slice(1)))?.json() || null);
    if (pathname === "/seed") {
      for (const id of hiddenTours) {
        await env.SCENES.put("scenes/"+id+"/meta.json", JSON.stringify({address:"Hidden"}));
        await env.SCENES.put("scenes/"+id+"/scene.js", "fixture");
      }
      const legacy = "scenes/11111111-1111-1111-1111-111111111111/";
      await env.SCENES.put(legacy+"meta.json", JSON.stringify({address:"Legacy"}));
      await env.SCENES.put(legacy+"index.html", "<html>Old</html>");
      const example = "scenes/32bdb4aa-d98e-41aa-8cec-5eba1e8d3020/";
      await env.SCENES.put(example+"meta.json", JSON.stringify({viewer:"unified", address:"1508 Roscomare fixture", baked:true}));
      await env.SCENES.put(example+"scene.js", "export function buildScene() {}");
      await env.SCENES.put(example+"house.json", "{}");
      return json(true);
    }
    if (pathname === "/api/login" || pathname === "/api/jobs") {
      let message;
      const limits = [];
      const copy = {...env, LOGIN_LIMIT:{limit:({key})=>{limits.push(key.split(":")[0]); return {success:!request.headers.has("throttle")}}}, EMAIL:{send:mail=>{message=mail}}};
      if (request.headers.has("reject")) copy.TURNSTILE_SECRET="2x0000000000000000000000000000000AA";
      if (request.headers.has("no-secret")) delete copy.TURNSTILE_SECRET;
      if (request.headers.has("no-sitekey")) delete copy.TURNSTILE_SITEKEY;
      let response;
      try {
        response = await login(request, copy, pathname);
      } finally {
        if (request.headers.has("limits") && limits.join(",") !== request.headers.get("limits")) throw Error("Unexpected rate limits");
      }
      if (pathname === "/api/jobs") {
        if (message) throw Error("Unexpected login email");
        return response;
      }
      return response.ok ? json({message, token:message.text.split("#verify=")[1].slice(0,36)}) : response;
    }`))

write('launch.js', read('launch.js').replace('export async function verified(env, token, ip) {', `export async function verified(env, token, ip) {
  const fetch = async (_, {body}) => Response.json({success: body.get('secret').startsWith('1x') && body.get('response') === 'XXXX.DUMMY.TOKEN.XXXX'});
`))
write('worker.js', read('worker.js').replace('async fetch(request, env, ctx) {', `async fetch(request, env, ctx) {
    if (request.headers.has('test-www')) request = new Request('https://www.stepinside.app' + new URL(request.url).pathname + new URL(request.url).search);
`))

let log = ''
const server = spawn(resolve('node_modules/.bin/wrangler'), ['dev','--local','--port',port], {cwd, detached:true, env:{...process.env, WRANGLER_SEND_METRICS:'false', WRANGLER_LOG_PATH:cwd+'/logs'}})
for (const stream of [server.stdout, server.stderr]) stream.on('data', b => log += b)
const get = async path => (await fetch(origin + path)).text()
async function post(path, data, headers = {}) {
  const res = await fetch(origin + path, {method:'POST', headers:{'Content-Type':'application/json', ...headers}, body:JSON.stringify(data)})
  if (path.startsWith('/api/')) assert.equal(res.headers.get('cache-control'), 'no-store')
  const body = await res.json()
  return Array.isArray(body) ? body : {statusCode:res.status, cookie:res.headers.get('set-cookie'), ...body}
}
const login = (email, token = 'XXXX.DUMMY.TOKEN.XXXX', headers) =>
  post('/api/login', {email, url:'1508 Roscomare Rd, Los Angeles, CA 90077', turnstileToken:token}, headers)
const start = token => post('/api/jobs', {token})
async function waitFor(job, status) {
  for (let i=0; i<60; i++) {
    const state = JSON.parse(await get('/api/jobs/'+job.id))
    if (state.status === status) return
    await sleep(150)
  }
  assert.fail('Expected '+status+' for '+job.id)
}
try {
  for (let i=0; i<100 && !log.includes('Ready on'); i++) await sleep(150)
  assert.ok(log.includes('Ready on'))
  const { calls, events: runnerEvents } = JSON.parse(await get('/runner'))
  assert.deepEqual(runnerEvents.at(-1), {scene:'scene', listing:'{}'})
  assert.deepEqual(calls.map(({method,path}) => [method,path]), [
    ['PUT','/agents/tour-test'], ['PUT','/agents/tour-test/repo'],
    ['POST','/repos/test-repo/write'], ['POST','/agents/tour-test/runs'],
    ['POST','/agents/tour-test/runs'], ['GET','/agents/tour-test/runs/test-run'],
    ['GET','/repos/test-repo/read-all?path=out/'],
  ])
  assert.ok(calls[2].timeoutMs > 30_000)
  assert.equal(calls[2].saved.seeded, undefined)
  for (const call of calls.slice(3,5)) {
    assert.equal(call.saved.seeded, true)
    assert.equal(call.saved.repoId, 'test-repo')
    assert.equal(call.saved.model, 'openai/gpt-6.3-astra')
    assert.equal(call.body.idempotencyKey, 'test')
  }
  assert.equal(calls[4].saved.retries, 1)
  assert.deepEqual(calls[4].body, calls[3].body)
  assert.equal(calls[5].saved.runId, 'test-run')
  assert.equal(calls[6].saved.stage, 'collecting')
  const config = calls[0].body
  assert.equal(config.thinkingLevel, 'medium')
  assert.ok(config.builtins.includes('delegate'))
  assert.deepEqual(config.sandbox.packages, {system:['chromium'], pip:['playwright']})
  assert.match(config.instructions, /shots.py with 4 key 1-based indices/)
  assert.match(config.instructions, /inspect 10–14 key photos/)
  assert.match(config.instructions, /delegate with model "openai\/gpt-6.3-astra" only/)
  assert.match(config.instructions, /Before geometry write .*plan.json/)
  assert.match(config.instructions, /python3 shots.py plan/)
  assert.match(config.instructions, /plan.json rectangles and stair position/)
  const files = new Map(calls[2].body.puts.map(file => [file.path, file]))
  assert.match(files.get('shots.py').content, /from playwright.sync_api/)
  assert.match(files.get('shots.py').content, /window.drawFloor/)
  for (const path of ['starter.js', 'preview/glb/plan.js', 'preview/glb/index.html', 'preview/glb/viewer.js',
    'preview/glb/display.js', 'preview/glb/shaders.js', 'preview/glb/kit-helpers.js',
    'preview/glb/vendor/three.js', 'preview/glb/textures/oak.webp', 'preview/kit/sofa-modern.glb'])
    assert.ok(files.has(path), path)
  for (const [path,file] of files) {
    if (path === 'shots.py') continue
    const asset = path === 'starter.js' ? 'glb/starter.js' : path.replace(/^preview\//, '')
    assert.ok(path === 'starter.js' || path.startsWith('preview/'), path)
    assert.ok(file.base64 && Buffer.from(file.base64, 'base64').equals(readFileSync('public/'+asset)), path)
  }
  console.log('PASS b3s seeded retry, run resume, plan checks and collection excluding plan.json')
  for (const path of ['/_headers','/foo/_headers','/glb/_headers','/a/b/_headers'])
    assert.equal((await fetch(origin+path)).status,404,path)
  const landing = await get('/')
  assert.match(landing, /twitter:image/)
  assert.ok(landing.includes('href="/house/roscomare"'))
  assert.ok(landing.includes('href="https://github.com/qaml-ai/stepinside"><span>Star on</span> GitHub</a>'))
  await get('/seed')
  const legacy = '11111111-1111-1111-1111-111111111111'
  for (const path of ['/glb', '/glb/', '/glb/index', '/glb/index.html', '/scenes/'+legacy+'/index.html'])
    assert.equal((await fetch(origin+path,{redirect:'manual'})).status,404,path)
  for (const id of ['missing','00000000-0000-0000-0000-000000000000', legacy]) {
    const res = await fetch(origin+'/house/'+id)
    assert.equal(res.status,404)
    assert.match(res.headers.get('content-type'),/^text\/html/)
    const html = await res.text()
    assert.ok(html.includes('<link rel="icon" href="/mark.svg">'))
    assert.match(html, /class="brand" href="\/">.*stepinside<\/a>/)
    assert.match(html, /<h1>Tour not found<\/h1>[\s\S]*href="\/"/)
  }
  assert.equal((await fetch(origin+'/glb/viewer.js')).headers.get('content-type'), 'application/javascript')
  assert.equal((await fetch(origin+'/house/roscomare',{method:'HEAD'})).status,200)
  const example = await get('/house/roscomare')
  const prefix = '/scenes/32bdb4aa-d98e-41aa-8cec-5eba1e8d3020/'
  assert.match(example, /og:title" content="1508 Roscomare fixture/)
  assert.ok(example.includes('<base href="'+prefix+'">'))
  assert.equal(await get(prefix+'house.json'), '{}')
  for (const path of ['viewer.js','vendor/three.js','vendor/orbit.js','vendor/GLTFLoader.js','vendor/BufferGeometryUtils.js'])
    assert.ok(await get(prefix+path) === read('public/glb/'+path), path)
  assert.deepEqual(JSON.parse(await get('/api/config')), {turnstileSitekey:'1x00000000000000000000AA'})
  for (const token of ['', ' ', null, 123, [], 'a'.repeat(2049)])
    assert.equal((await login('a@example.com',token,{limits:'ip'})).statusCode,403)
  for (const key of ['no-sitekey','no-secret','reject'])
    assert.equal((await login('a@example.com',undefined,{[key]:'1',limits:'ip'})).statusCode,403)
  assert.ok((await login('a@example.com',' XXXX.DUMMY.TOKEN.XXXX ',{limits:'ip,email'})).token)
  const links = await Promise.all(['A','a','A','a'].map(name=>login(name+'@example.com')))
  assert.ok(links.every(l=>l.token), JSON.stringify(links))
  console.log('PASS wrapper, landing, example, Siteverify pass/fail')
  assert.equal((await post('/api/preview',links[0])).statusCode,200)
  const jobs = await Promise.all(links.map(l=>start(l.token)))
  assert.equal(jobs.filter(j=>j.statusCode===202).length,3,JSON.stringify(jobs))
  assert.equal(jobs.filter(j=>j.limit==='email').length,1)
  assert.equal((await login('a@example.com')).limit,'email')
  const job = jobs.find(j=>j.id)
  assert.equal((await start(links[jobs.indexOf(job)].token)).statusCode,410)
  await waitFor(job,'ready')
  const mail = JSON.parse(await get('/mail/'+job.id))
  for (const message of [mail, links[0].message]) {
    assert.deepEqual(message.from,{email:'noreply@mail.stepinside.app',name:'stepinside'})
    assert.equal(message.replyTo,'miguel@camelai.com')
    assert.ok(message.html.includes(message.text.split('\n\n')[2]))
  }
  assert.match(mail.html,/123 &quot;Main&quot; &amp; &lt;Elm&gt; O&#39;Brien/)
  assert.match(links[0].message.html,/15 minutes/)
  assert.equal(mail.to.toLowerCase(),'a@example.com')
  assert.ok(mail.text.includes(origin+'/house/'+job.id))
  assert.equal((await fetch(origin+'/scenes/'+job.id+'/scene.js')).headers.get('content-type'),'application/javascript')
  const page = await get('/house/'+job.id)
  assert.match(page,/og:title" content="123 &quot;Main&quot; &amp; &lt;Elm&gt;/)
  assert.match(page,/twitter:image" content="https:\/\/example.com\/main.jpg/)
  assert.ok(page.includes('/mark.svg') && !page.includes('href="data:,"'))
  assert.match(await get('/house/845b1014-fb2a-4dbe-ae63-4a21669226b6'),/og:title" content="Hidden/)
  const gallery = JSON.parse(await get('/api/gallery'))
  assert.ok(gallery.some(t=>t.id===job.id) && gallery.every(t=>!['Hidden','Legacy'].includes(t.address)))
  console.log('PASS concurrent lifetime cap, replay, email, previews and gallery')
  await waitFor(await start((await login('broken@example.com')).token),'ready')
  await waitFor(await start((await login('fail@example.com')).token),'failed')
  const day = new Date().toISOString().slice(0,10)
  await post('/fixture',{day,count:99})
  const pair = await Promise.all(['x','y'].map(n=>login(n+'@example.com')))
  const results = await Promise.all(pair.map(l=>start(l.token)))
  assert.equal(results.filter(r=>r.statusCode===202).length,1)
  assert.equal(results.filter(r=>r.limit==='daily').length,1)
  assert.equal((await login('last@example.com')).limit,'daily')
  const waiting = await post('/fixture',null)
  const rejected = results[0].limit ? 'x' : 'y'
  assert.deepEqual(waiting.map(w=>w.email), [rejected+'@example.com','last@example.com'])
  assert.ok(waiting.every(w=>w.createdAt>0 && w.day===day))
  assert.equal((await login('LAST@example.com')).limit,'daily')
  assert.deepEqual(await post('/fixture',null), waiting)
  await post('/fixture',{day:'2000-01-01',count:100})
  const last = await login('last@example.com')
  assert.ok(last.token)
  assert.equal((await start(last.token)).statusCode,202)
  assert.deepEqual(await post('/fixture',null),waiting.slice(0,1))
  assert.equal((await login('a@example.com')).limit,'email')
  const events = [...log.matchAll(/event: ['"](\w+)['"]/g)].map(match=>match[1])
  const count = name => events.filter(e=>e===name).length
  assert.equal(count('signup'),5) // a, broken, fail, final slot, last
  assert.equal(count('tour_started'),7)
  assert.equal(count('tour_view'),3) // example, generated, hidden
  assert.equal(count('waitlist_joined'),2)
  assert.equal(count('tour_failed'),1)
  assert.equal(count('ready_email_failed'),1)
  assert.ok(count('tour_finished')>=4)
  assert.match(log,/reason: 'rejected'/)
  assert.ok(!log.includes('broken@example.com'))
  console.log('PASS email failure, analytics, last slot race, waitlist and UTC rollover')
  for (const path of ['/?a=b%20c', '/index.html?a=b%20c']) {
    const redirect = await fetch(origin+path,{headers:{'test-www':'1'},redirect:'manual'})
    assert.equal(redirect.status,301)
    assert.equal(redirect.headers.get('location'),'https://stepinside.app'+path)
  }
  const unsaved = await start((await login('unsaved@example.com')).token)
  assert.equal(unsaved.statusCode,202)
  assert.equal(unsaved.cookie,null)
  await waitFor(unsaved,'ready')
  assert.match(log,/session_save_failed/)
  assert.ok(!log.includes('unsaved@example.com'))
  async function me(cookie, status) {
    const res = await fetch(origin+'/api/me',{headers:{cookie}})
    assert.equal(res.status,status)
    assert.equal(res.headers.get('cache-control'),'no-store')
    return res.json()
  }
  await me('',401)
  const email = 'session@example.com'
  const first = await start((await login(email)).token)
  assert.match(first.cookie,/^stepinside_session=[a-f0-9]{64}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
  const cookie = first.cookie.split(';')[0]
  assert.deepEqual(await me('other=1; '+cookie,200),{email})
  const direct = (headers={}) => post('/api/jobs',{url:'123 Main St',email:'ignored@example.com'}, {cookie,...headers})
  assert.equal((await direct({throttle:'1'})).statusCode,429)
  const second = await direct({limits:'ip,email'})
  assert.equal(second.statusCode,202)
  assert.equal(second.cookie,null)
  await waitFor(second,'ready')
  assert.equal(JSON.parse(await get('/mail/'+second.id)).to,email)
  await post('/fixture',{day,count:100})
  assert.equal((await direct()).limit,'daily')
  assert.ok((await post('/fixture',null)).some(row=>row.email===email))
  await post('/fixture',{day,count:99})
  assert.equal((await direct()).statusCode,202)
  assert.equal((await direct()).limit,'email')
  const logout = await post('/api/logout',{}, {cookie})
  assert.equal(logout.cookie,'stepinside_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax')
  await me(cookie,401)
  assert.equal((await direct()).statusCode,401)
  const old = results.find(r=>r.cookie).cookie.split(';')[0]
  const session = await post('/session',{}, {cookie:old})
  assert.ok(Math.abs(session.expires-Date.now()-2592000000)<60000)
  await me(old,401)
  assert.equal(await (await fetch(origin+'/session',{headers:{cookie:old}})).json(),null)
  console.log('PASS www redirect, session cookie, me, direct tours, limits, logout and expiry cleanup')
} catch (error) {
  console.error(log.slice(-3000))
  throw error
} finally {
  if (server.exitCode == null) process.kill(-server.pid,'SIGTERM')
  rmSync(cwd,{recursive:true,force:true})
}
