// Rose — final email: greeting, body, Google review link (review emails),
// optional referral line, signature, unsubscribe link. Sent immediately after
// Nordine's approval through the single send point lib/resend-send.js (test
// mode honoured: while settings.test_mode is on, it goes to NOTIFICATION_EMAIL).
const { SENDER, fromAddress, replyTo, reviewUrl, REFERRAL_LINE } = require('./config')

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

function unsubscribeLink(email) {
  if (!process.env.UNSUBSCRIBE_SECRET) return `${process.env.SITE_URL || SENDER.site}/api/unsubscribe?email=${encodeURIComponent(email)}&token=(généré à l'envoi)`
  return require('../unsubscribe-token').unsubscribeUrl(email)
}

// « Bonjour Madame Martin, » only from the name Nordine entered; otherwise « Bonjour, ».
const greeting = (c) => c?.greeting_name ? `Bonjour ${String(c.greeting_name).trim()},` : 'Bonjour,'

function compose({ client, kind, objet, texte, referral = false }) {
  const to = client.email
  const unsub = unsubscribeLink(to)
  const link = kind === 'entretien' ? null : (reviewUrl() || '(lien d\'avis Google : variable GOOGLE_REVIEW_URL à régler)')
  const paras = [greeting(client), ...String(texte).trim().split(/\n{2,}/)]
  if (link) paras.push(`Laisser un avis sur Google : ${link}`)
  if (referral) paras.push(REFERRAL_LINE)
  const sig = `${SENDER.name}\n${SENDER.company}\n${SENDER.phone} · ${SENDER.site.replace(/^https?:\/\//, '')}`
  const reason = 'Vous recevez ce message car nous sommes intervenus pour vous.'
  const text = `${paras.join('\n\n')}\n\n${sig}\n\n—\n${reason} Pour ne plus recevoir de message de notre part, en un clic : ${unsub}`
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222;max-width:600px">
${paras.map(p => p.startsWith('Laisser un avis sur Google : ') && reviewUrl() ? `<p style="margin:0 0 12px"><a href="${esc(reviewUrl())}" style="color:#1a56db">Laisser un avis sur Google</a></p>` : `<p style="margin:0 0 12px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n')}
<p style="margin:16px 0 0">${esc(SENDER.name)}<br>${esc(SENDER.company)}<br>${esc(SENDER.phone)} · <a href="${SENDER.site}" style="color:#222">${esc(SENDER.site.replace(/^https?:\/\//, ''))}</a></p>
<p style="margin:20px 0 0;font-size:11px;color:#777">${esc(reason)} Pour ne plus recevoir de message de notre part : <a href="${esc(unsub)}" style="color:#777">se désinscrire en un clic</a>.</p>
</div>`
  return { subject: objet, text, html, headers: { 'List-Unsubscribe': `<${unsub}>, <mailto:contact@exadrone-enterprise.com?subject=desinscription>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }
}

async function sendNow({ settings, client, kind, objet, texte, referral }) {
  const { sendManagedEmail } = require('../resend-send')
  const m = compose({ client, kind, objet, texte, referral })
  const rt = replyTo()
  const r = await sendManagedEmail({ settings, from: fromAddress(), to: client.email, subject: m.subject, html: m.html, text: m.text, headers: m.headers, ...(rt && !fromAddress().includes(rt) ? { replyToAddress: rt } : {}) })
  return { resend_id: r.messageId, redirected: r.redirected }
}

module.exports = { compose, sendNow, unsubscribeLink, greeting }
