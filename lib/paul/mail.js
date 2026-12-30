// Paul — final email (signature, reason, one-click unsubscribe), send slots
// (Monday→Thursday, 8:30–11:30 Paris, randomized spacing) and sending through
// the single send point lib/resend-send.js (test mode honoured: while
// settings.test_mode is on, every email goes to NOTIFICATION_EMAIL instead).
// Emails are handed to Resend with a scheduled time (scheduled_at) and can be
// cancelled until then (a reply, an unsubscribe or a stop cancels them).
const { SENDER, SCHEDULE, ACTIVITIES, fromAddress, replyTo } = require('./config')

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function unsubscribeLink(email) {
  if (!process.env.UNSUBSCRIBE_SECRET) return `${process.env.SITE_URL || SENDER.site}/api/unsubscribe?email=${encodeURIComponent(email)}&token=(généré à l'envoi)`
  return require('../unsubscribe-token').unsubscribeUrl(email)
}

// Reason for the message (CNIL: B2B, link with the recipient's profession).
function reasonFor(activity, rge = false) {
  const metier = (ACTIVITIES[activity]?.label || 'entreprise du bâtiment').toLowerCase().replace(' (rge)', '')
  return `Vous recevez ce message à l'adresse professionnelle publiée par votre entreprise, en raison de votre activité (${metier}) : données publiques (répertoire SIRENE${rge ? ', annuaire RGE' : ''} et votre site).`
}
const REASON = reasonFor('couverture')


// Où l'adresse a été trouvée + politique de confidentialité (règle du 30/12/2026).
const PRIVACY_URL = 'https://exadrone-enterprise.com/politique-de-confidentialite.html'
function originLine(sourceUrl, contactRole) {
  const where = sourceUrl ? `Votre adresse figure sur cette page publique : ${sourceUrl}.` : ''
  const role = contactRole && contactRole !== 'à vérifier' ? ` Nous vous écrivons en votre qualité de ${contactRole}.` : ''
  return `${where}${role} Données traitées selon notre politique de confidentialité : ${PRIVACY_URL}`.trim()
}

function compose({ to, objet, texte, activity = null, rge = false, source_url = null, contact_role = null }) {
  const REASON = reasonFor(activity, rge)
  const origin = originLine(source_url, contact_role)
  const unsub = unsubscribeLink(to)
  const sig = `${SENDER.name}\n${SENDER.company} — nettoyage de toitures, façades, vitres et panneaux solaires par drone\n${SENDER.phone} · ${SENDER.site.replace(/^https?:\/\//, '')}`
  const text = `${texte.trim()}\n\n${sig}\n\n—\n${REASON}\n${origin}\nPour ne plus recevoir de message de notre part, en un clic : ${unsub}`
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222;max-width:600px">
${texte.trim().split(/\n{2,}/).map(p => `<p style="margin:0 0 12px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
<p style="margin:16px 0 0">${esc(SENDER.name)}<br>${esc(SENDER.company)} — nettoyage de toitures, façades, vitres et panneaux solaires par drone<br>${esc(SENDER.phone)} · <a href="${SENDER.site}" style="color:#222">${esc(SENDER.site.replace(/^https?:\/\//, ''))}</a></p>
<p style="margin:20px 0 0;font-size:11px;color:#777">${esc(REASON)}<br>${esc(origin).replace(`politique de confidentialité : ${PRIVACY_URL}`, `<a href="${PRIVACY_URL}" style="color:#777">politique de confidentialité</a>`)}<br>Pour ne plus recevoir de message de notre part : <a href="${esc(unsub)}" style="color:#777">se désinscrire en un clic</a>.</p>
</div>`
  const headers = {
    'List-Unsubscribe': `<${unsub}>, <mailto:contact@exadrone-enterprise.com?subject=desinscription>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
  }
  return { subject: objet, text, html, headers, unsubscribe: unsub }
}

// ── Time slots ─────────────────────────────────────────────────────────────────
const parisParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(d).map(p => [p.type, p.value]))
const parisDay = (d = new Date()) => { const p = parisParts(d); return `${p.year}-${p.month}-${p.day}` }
const WEEKDAY = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 }
const parisWeekday = (d = new Date()) => WEEKDAY[parisParts(d).weekday]

// UTC instant of a Paris wall-clock time on a Paris day.
function parisToUtc(day, hhmm) {
  const naive = new Date(`${day}T${hhmm}:00Z`).getTime()
  const offset = (ms) => { const p = parisParts(new Date(ms)); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(ms / 60000) * 60000 }
  return new Date(naive - offset(naive - offset(naive)))
}

const isSendDay = (d = new Date()) => SCHEDULE.days.includes(parisWeekday(d))

// Today's sending window still open (from now + 5 min), or null.
function windowToday(now = new Date()) {
  if (!isSendDay(now)) return null
  const day = parisDay(now)
  const start = Math.max(parisToUtc(day, SCHEDULE.start).getTime(), now.getTime() + 5 * 60000)
  const end = parisToUtc(day, SCHEDULE.end).getTime()
  return end - start >= 10 * 60000 ? { start, end, day } : null
}

// n random instants in the window, never closer than minGap to each other or to `taken`.
function pickSlots(n, win, taken = [], rnd = Math.random) {
  const gap = SCHEDULE.minGapMinutes * 60000
  const out = []
  for (let tries = 0; out.length < n && tries < n * 200; tries++) {
    const t = Math.floor(win.start + rnd() * (win.end - win.start))
    if ([...taken, ...out].every(x => Math.abs(x - t) >= gap)) out.push(t)
  }
  return out.sort((a, b) => a - b).map(t => new Date(t).toISOString())
}

// ── Sending / cancelling ────────────────────────────────────────────────────────
async function scheduleSend({ settings, to, objet, texte, scheduledAt, activity = null, rge = false, source_url = null, contact_role = null }) {
  const { sendManagedEmail } = require('../resend-send')
  // Règle 4 : sans PROSPECT_FROM (sous-domaine vérifié), seul le mode test (copie vers Nordine) est permis.
  if (!settings?.test_mode && !require('./config').prospectFrom()) throw new Error('PROSPECT_FROM non réglé : rien ne part vers un partenaire')
  const m = compose({ to, objet, texte, activity, rge, source_url, contact_role })
  const rt = replyTo()
  const r = await sendManagedEmail({
    settings, from: fromAddress(), to, subject: m.subject, html: m.html, text: m.text, headers: m.headers,
    scheduledAt, ...(rt && !fromAddress().includes(rt) ? { replyToAddress: rt } : {})
  })
  return { resend_id: r.messageId, redirected: r.redirected }
}

async function cancelScheduled(resendId) {
  if (!resendId || !process.env.RESEND_API_KEY) return { ok: false }
  const { Resend } = require('resend')
  const r = await new Resend(process.env.RESEND_API_KEY).post(`/emails/${resendId}/cancel`, {})
  return { ok: !r?.error, error: r?.error?.message || null }
}

async function lastEvent(resendId) {
  const { Resend } = require('resend')
  const r = await new Resend(process.env.RESEND_API_KEY).emails.get(resendId)
  return r?.data?.last_event || null
}

module.exports = { compose, reasonFor, unsubscribeLink, windowToday, pickSlots, isSendDay, parisDay, parisToUtc, parisWeekday, scheduleSend, cancelScheduled, lastEvent, REASON }
