const $ = (id) => document.getElementById(id)
const form = $('create')
const labels = {
  starting: 'Start agent',
  modeling: 'Design the 3D walkthrough',
  collecting: 'Collect walkthrough files',
  publishing: 'Publish the scene',
}
const duration = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')
const seconds = (ms) => (ms / 1000).toFixed(2) + ' s'
const storage = 'stepinside.jobs.v1'
let historyItems = []
try {
  const legacyKey = '\u0066orma.jobs.v1'
  const current = localStorage.getItem(storage)
  const saved = current ?? localStorage.getItem(legacyKey)
  historyItems = JSON.parse(saved || '[]')
  if (current === null && saved) {
    localStorage.setItem(storage, saved)
    localStorage.removeItem(legacyKey)
  }
} catch {}
let selected,
  submitting = false
const pending = new Set()
const matchesTour = (j) => j.url === canonical()

function store(job) {
  historyItems = [job, ...historyItems.filter((j) => j.id !== job.id)].sort((a, b) => b.createdAt - a.createdAt)
  try {
    localStorage.setItem(storage, JSON.stringify(historyItems))
  } catch {}
}
function text(tag, value) {
  const el = document.createElement(tag)
  el.textContent = value
  return el
}
function dialog(id) {
  $(id).showModal()
  $(id).querySelector('.close').onclick = () => $(id).close()
}
$('explain').onclick = () => dialog('help')
$('history').onclick = () => {
  const list = $('list')
  list.replaceChildren()
  if (!historyItems.length) list.append(text('p', 'Tours you generate will appear here.'))
  for (const job of historyItems) {
    const row = text(job.status === 'ready' ? 'a' : 'button', job.address || job.url)
    row.append(text('small', job.status + ' · ' + duration(job.elapsedMs)))
    if (job.status === 'ready') row.href = '/house/' + job.id
    else
      row.onclick = () => {
        $('recent').close()
        $('url').value = job.url
        select(job)
        $('progress').scrollIntoView({ block: 'center' })
      }
    list.append(row)
  }
  dialog('recent')
}

const busy = () => submitting || historyItems.some((j) => j.status === 'running' && matchesTour(j))
function refresh() {
  const job = historyItems.find((j) => j.id === selected)
  $('go').disabled = busy()
  $('progress').hidden = !job
  if (!job) return
  $('view').hidden = job.status !== 'ready'
  $('view').href = '/house/' + job.id
  $('camelTime').textContent =
    job.status === 'running'
      ? duration(job.elapsedMs + Math.max(0, Date.now() - job.checked))
      : (job.status === 'failed' ? 'Failed · ' : '') + seconds(job.elapsedMs)
  const message =
    job.error ||
    (job.status === 'ready'
      ? 'Your walkthrough is ready.'
      : job.offline
        ? 'Reconnecting to your tour…'
        : 'camelRun is working on your tour…')
  if ($('state').textContent !== message) $('state').textContent = message
  const names = [...job.steps.map(({ name }) => name), ...Object.keys(labels).filter((key) => !job.steps.some((s) => s.name === key))]
  $('steps').replaceChildren(
    ...names.map((key, index) => {
      const row = text('li', labels[key] || key)
      const step = job.steps[index]
      if (step) {
        const end = job.steps[index + 1]?.at || job.finishedAt
        row.className = end ? 'done' : 'current'
        row.append(text('span', end ? seconds(end - step.at) : job.status === 'running' ? 'In progress' : 'Stopped'))
      }
      return row
    }),
  )
}

function select(job) {
  selected = job?.id
  $('alert').textContent = ''
  refresh()
  if (job?.status === 'running') poll(job)
}
async function api(path, options) {
  const res = await fetch(path, options)
  const data = await res.json()
  if (!res.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { status: res.status, limit: data.limit })
  return data
}
async function poll(job) {
  if (pending.has(job.id)) return
  pending.add(job.id)
  while (job.status === 'running') {
    try {
      job = { ...(await api('/api/jobs/' + job.id)), url: job.url, checked: Date.now() }
    } catch (e) {
      job = e.status === 404 ? { ...job, status: 'failed', error: e.message } : { ...job, offline: true }
    }
    store(job)
    refresh()
    if (job.status === 'running') await new Promise((resolve) => setTimeout(resolve, job.offline ? 6500 : 2000))
  }
  pending.delete(job.id)
}
function canonical() {
  const raw = $('url').value.trim()
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw)
      if (/^(www\.)?zillow\.com$/i.test(u.hostname) && u.pathname.startsWith('/homedetails/'))
        return 'https://www.zillow.com' + u.pathname
      return raw
    } catch {
      return ''
    }
  }
  return !/[:/]/.test(raw) && (/^\d+\S*\s+.+/.test(raw) || /[a-z].+\s+[a-z]/i.test(raw)) ? raw : ''
}
// Ignore a late result if the visitor edits, pastes or submits in the meantime.
let addressRevision = 0
$('url').oninput = () => {
  addressRevision++
  $('osm').hidden = true
  select(historyItems.find(matchesTour))
}
form.addEventListener('submit', () => addressRevision++)

let lastLookup
async function streetAddress({ latitude, longitude }) {
  const params = new URLSearchParams({
    format: 'jsonv2', lat: latitude.toFixed(5), lon: longitude.toFixed(5), zoom: 18, addressdetails: 1,
  })
  const url = 'https://nominatim.openstreetmap.org/reverse?' + params
  if (lastLookup?.url === url) return lastLookup.value
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw Error()
  const { address } = await response.json()
  if (typeof address?.road !== 'string' || !address.road.trim()) throw Error()
  const street = [address.house_number, address.road.trim()].filter(Boolean).join(' ')
  const city = address.city || address.town || address.village
  const region = [address.state, address.postcode].filter(Boolean).join(' ')
  const value = [street, city, region].filter(Boolean).join(', ')
  lastLookup = { url, value }
  return value
}

const locate = $('locate')
locate.onclick = async () => {
  const revision = addressRevision
  const original = $('url').value
  const unchanged = () => revision === addressRevision && $('url').value === original
  locate.disabled = true
  locate.setAttribute('aria-busy', 'true')
  $('alert').textContent = ''
  let failure = "Couldn't get your location. You can type the address instead."
  try {
    if (!window.isSecureContext || !navigator.geolocation) throw Error()
    const { coords } = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000, maximumAge: 60000 })
    })
    if (!unchanged()) return
    failure = "Couldn't find an address for your location. You can type it instead."
    const address = await streetAddress(coords)
    if (!unchanged()) return
    $('url').value = address
    $('url').oninput()
    $('osm').hidden = false
  } catch (error) {
    if (unchanged()) $('alert').textContent = error.code === 1
      ? 'Location access was denied. You can type the address instead.'
      : failure
  } finally {
    locate.disabled = false
    locate.removeAttribute('aria-busy')
  }
}
$('paste').onclick = async () => {
  try {
    $('url').value = (await navigator.clipboard.readText()).trim()
    $('url').oninput()
  } catch {
    $('url').focus()
    $('alert').textContent = 'Paste directly into the URL field using your keyboard or touch menu.'
  }
}
const running = historyItems.filter((j) => j.status === 'running')
if (running[0]) {
  $('url').value = running[0].url
  select(running[0])
}
running.forEach(poll)
setInterval(() => {
  if (pending.size) refresh()
}, 1000)

const slides = [
  ['day', 'Poolside exterior'],
  ['inside', 'Living room'],
  ['cutaway', 'Cutaway floor plan'],
  ['golden', 'Exterior at golden hour'],
]
let slide = 0
function show(index) {
  slide = (index + slides.length) % slides.length
  $('shot').src = '/' + slides[slide][0] + '.jpg'
  $('shot').alt = slides[slide][1] + ' of the Roscomare model'
  Array.from($('slides').children).forEach((dot, i) => dot.setAttribute('aria-pressed', i === slide))
}
slides.forEach(([, name], i) => {
  const dot = document.createElement('button')
  dot.setAttribute('aria-label', name)
  dot.onclick = () => show(i)
  $('slides').append(dot)
})
$('next').onclick = () => show(slide + 1)
$('prev').onclick = () => show(slide - 1)
show(0)

const post = (path, data) => api('/api/' + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})

function login(title, property, instructions) {
  removeChallenge()
  $('loginTitle').textContent = title
  $('property').textContent = property
  $('instructions').textContent = instructions
  $('problem').textContent = ''
  $('confirm').hidden = true
  $('send').hidden = true
  if (!$('login').open) dialog('login')
}

let turnstileReady
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve()
  return turnstileReady ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.onload = resolve
    script.onerror = () => {
      turnstileReady = null
      reject(new Error('Could not load verification. Please reopen this window to retry.'))
    }
    document.head.append(script)
  })
}

const sendButton = $('send').querySelector('button')
let widget
let loginScreen = 0
function removeChallenge() {
  loginScreen++
  if (widget != null) turnstile.remove(widget)
  widget = null
  $('challengeError').textContent = ''
}
function current(view) {
  return view === loginScreen && $('login').open
}

async function challenge(view) {
  sendButton.disabled = true
  try {
    const [{ turnstileSitekey }] = await Promise.all([api('/api/config'), loadTurnstile()])
    if (!current(view)) return
    if (!turnstileSitekey) throw new Error('Verification is unavailable. Please try again later.')
    widget = turnstile.render('#challenge', {
      sitekey: turnstileSitekey,
      size: 'flexible',
      callback() {
        if (!current(view)) return
        $('challengeError').textContent = ''
        sendButton.disabled = false
      },
      'expired-callback'() { if (current(view)) sendButton.disabled = true },
      'error-callback'() {
        if (!current(view)) return
        sendButton.disabled = true
        $('challengeError').textContent = 'Verification failed. Please try again.'
      },
    })
  } catch (error) {
    if (current(view)) $('challengeError').textContent = error.message
  }
}

$('login').addEventListener('close', () => {
  if (!$('login').open) removeChallenge()
})

function showProblem(error) {
  if (error.limit) {
    login(error.limit === 'daily' ? 'You’re on the waitlist' : 'Free tour limit reached', '', error.message)
    if (error.limit === 'email') {
      const link = text('a', 'miguel@camelai.com')
      link.href = 'mailto:miguel@camelai.com'
      $('instructions').append(document.createElement('br'), 'Want more tours? Email Miguel at ', link, '.')
    }
  } else {
    $('problem').textContent = error.message
  }
}

function account(email) {
  $('accountEmail').textContent = email
  $('account').hidden = !email
}
async function loadAccount() {
  try {
    account((await api('/api/me')).email)
  } catch {
    account('')
  }
}
const initialAccount = loadAccount()
$('logout').onclick = async () => {
  $('logout').disabled = true
  try {
    await post('logout', {})
    account('')
    $('email').value = ''
  } catch (e) {
    $('alert').textContent = e.message
  } finally {
    $('logout').disabled = false
  }
}

async function startJob(input) {
  const state = await post('jobs', input)
  const job = { ...state, checked: Date.now() }
  store(job)
  select(job)
  $('progress').scrollIntoView({ block: 'center' })
}

form.onsubmit = async event => {
  event.preventDefault()
  await initialAccount
  if (busy()) return
  if (!canonical()) return ($('alert').textContent = 'Paste a public listing link or enter a street address.')
  const url = $('url').value.trim()
  if (!$('account').hidden) {
    submitting = true
    refresh()
    try {
      return await startJob({ url })
    } catch (e) {
      if (e.limit) return showProblem(e)
      if (e.status !== 401) return ($('alert').textContent = e.message)
      account('')
    } finally {
      submitting = false
      refresh()
    }
  }
  login('Sign in to create', url, 'We’ll email a one-time link to start your public walkthrough.')
  $('send').hidden = false
  $('email').focus()
  const view = loginScreen
  challenge(view)
  $('send').onsubmit = async event => {
    event.preventDefault()
    if (!current(view) || sendButton.disabled) return
    sendButton.disabled = true
    $('problem').textContent = ''
    try {
      const email = $('email').value.trim()
      const { localLink } = await post('login', { url, email, turnstileToken: turnstile.getResponse(widget) })
      if (!current(view)) return
      login('Check your email', email, 'Open your link within 15 minutes and confirm the listing to start your tour.')
      if (localLink) {
        const a = text('a', 'Open simulated email')
        a.href = localLink
        $('instructions').append(document.createElement('br'), a)
      }
    } catch (e) {
      if (!current(view)) return
      showProblem(e)
      if (widget != null && !e.limit) turnstile.reset(widget)
    }
  }
}

async function verify() {
  if (!location.hash.startsWith('#verify=')) return
  const token = location.hash.slice(8)
  history.replaceState(null, '', '/')
  login('Confirm your listing', '', 'Checking your sign-in link…')
  const view = loginScreen
  try {
    const { url } = await post('preview', { token })
    if (!current(view)) return
    $('url').value = url
    $('property').textContent = url
    $('instructions').textContent = 'This tour and its address will be public. Generation usually takes several minutes.'
    $('confirm').hidden = false
    $('confirm').onclick = async () => {
      $('confirm').disabled = submitting = true
      try {
        await startJob({ token })
        if (current(view)) $('login').close()
        await initialAccount
        await loadAccount()
      } catch (e) {
        if (current(view)) showProblem(e)
      } finally {
        $('confirm').disabled = submitting = false
        refresh()
      }
    }
  } catch (e) {
    if (!current(view)) return
    $('instructions').textContent = ''
    $('problem').textContent = e.message
  }
}
window.addEventListener('hashchange', verify)
verify()

async function gallery() {
  const tours = await api('/api/gallery')
  for (const tour of tours) {
    const card = document.createElement('a')
    card.href = '/house/' + tour.id
    const image = document.createElement('img')
    image.alt = ''
    image.loading = 'lazy'
    image.src = '/mark.svg'
    card.append(image, text('strong', tour.address), text('small', tour.details.join(' · ') || '3D walkthrough'))
    $('houses').append(card)
  }
  $('latest').hidden = !tours.length
}
gallery().catch(() => {}) // The built-in featured tour is always available.
