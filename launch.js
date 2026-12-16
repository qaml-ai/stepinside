import { escapeHtml } from './previews.js'

// One named instance in the existing JOBS namespace coordinates all admissions.
// A login only checks availability. A confirmed job consumes both allowances.
export function admissions(env) {
  return env.JOBS.getByName('tour-admissions')
}

export async function admit(storage, email, id) {
  email = email.trim().toLowerCase()
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email))
  const account = 'email:' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('')
  const { kv, sql } = storage
  const result = storage.transactionSync(() => {
    const day = new Date().toISOString().slice(0, 10)
    const jobs = kv.get(account) || []
    if (id && jobs.includes(id)) return { allowed: true }
    if (jobs.length >= 3) return { limit: 'email' }
    const daily = kv.get('daily')
    const count = daily?.day === day ? daily.count : 0
    // Operators can inspect this table in Data Studio without a public admin route.
    if (id || count >= 100) {
      sql.exec('CREATE TABLE IF NOT EXISTS waitlist (email TEXT PRIMARY KEY, day TEXT NOT NULL, createdAt INTEGER NOT NULL)')
    }
    if (count >= 100) {
      const insert = sql.exec('INSERT OR IGNORE INTO waitlist VALUES (?, ?, ?)', email, day, Date.now())
      return { limit: 'daily', joined: insert.rowsWritten > 0 }
    }
    if (id) {
      kv.put(account, [...jobs, id])
      kv.put('daily', { day, count: count + 1 })
      sql.exec('DELETE FROM waitlist WHERE email = ?', email)
    }
    return { allowed: true, first: !jobs.length }
  })
  if (result.joined) console.log({ event: 'waitlist_joined' })
  return result
}

export function limitResponse(limit) {
  const error = limit === 'daily'
    ? 'All 100 tours for today are taken. You’re on the waitlist! We’ll reach out soon.'
    : 'You’ve used all three free tours for this email. You can still explore and share your existing tours.'
  return Response.json({ error, limit }, { status: 429, headers: { 'Cache-Control': 'no-store' } })
}

export async function verified(env, token, ip) {
  if (!env.TURNSTILE_SITEKEY?.trim() || !env.TURNSTILE_SECRET?.trim() ||
      typeof token !== 'string' || !token.trim() || token.length > 2048) return false
  try {
    const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET.trim(), response: token.trim() })
    if (ip) body.set('remoteip', ip)
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(10000),
      redirect: 'manual',
    })
    return response.ok && (await response.json()).success === true
  } catch {
    return false
  }
}

export function track(event, id) {
  console.log({ event, tourId: id })
}

function sendEmail(env, to, subject, intro, action, link, footer) {
  return env.EMAIL.send({
    from: { email: env.NOTIFY_FROM, name: 'stepinside' },
    replyTo: 'miguel@camelai.com',
    to, subject,
    text: [intro, action, link, footer].join('\n\n'),
    html: `<p>${escapeHtml(intro)}</p>
      <p><a href="${escapeHtml(link)}">${escapeHtml(action)}</a></p>
      <p><small>${escapeHtml(footer)}</small></p>`,
  })
}

export function sendLogin(env, email, link) {
  return sendEmail(env, email, 'Sign in to stepinside',
    'Hi! We turn Zillow listings into 3D walkthroughs. Use the link below to sign in to stepinside and check the listing. Once you confirm it, we’ll start building your public tour and email you when it’s ready. The link expires in 15 minutes.',
    'Sign in and review your listing', link,
    'You got this email because someone entered your address on stepinside. If that wasn’t you, you can ignore it.')
}

export async function notifyReady(env, job) {
  try {
    await sendEmail(env, job.email, 'Your stepinside tour is ready',
      `Your 3D walkthrough of ${job.scene.address} is ready. You can explore it now or share the link with anyone you’d like to show around.`,
      'Open your tour', (job.origin || 'https://stepinside.app') + '/house/' + job.id,
      'You got this email because you requested a tour on stepinside. If you didn’t request it, you can ignore this message.')
  } catch (error) {
    // Only log recognized diagnostics. Provider text can include the recipient or message body.
    const reason = String(error?.message).match(/rate limit|quota|timeout|timed out|unverified|unauthorized|invalid recipient|rejected|blocked|suppressed|not allowed|not verified|\b[45]\d{2}\b/i)?.[0]
    console.warn({ event: 'ready_email_failed', tourId: job.id, reason: reason || 'unknown delivery error' })
  }
}
