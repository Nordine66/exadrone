// Chloé et Hugo (prospection des mairies) : rebonds et plaintes reçus par le
// webhook Resend (api/agents/inbound-email.js, événements email.bounced et
// email.complained). Même règle que Paul et Sacha :
// - rebond : le prospect passe « bounced » (plus jamais contacté) ;
// - plainte : le prospect est désinscrit pour toujours, et Chloé ET Hugo
//   s'arrêtent tout de suite (mis en pause, Nordine les relance lui-même) ;
// - plus de 5 % de rebonds sur 30 jours (à partir de 20 envois) : arrêt aussi.
// Un email retrouvé par son identifiant Resend (outreach_emails.resend_message_id).
const DELIVERABILITY = { maxBounceRate: 0.05, minSentForRate: 20, windowDays: 30 }
const iso = (d = new Date()) => new Date(d).toISOString()
const parisDay = () => new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })

function nordineNotifier() {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFICATION_EMAIL) return null
  return async ({ subject, html }) => {
    const { Resend } = require('resend')
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Chloé - Exadrone Enterprise <contact@exadrone-enterprise.com>', to: process.env.NOTIFICATION_EMAIL, subject, html })
    if (error) throw new Error(error.message || 'Resend error')
  }
}

async function rates(supabase) {
  const since = iso(new Date(Date.now() - DELIVERABILITY.windowDays * 86400000))
  const { data } = await supabase.from('outreach_emails').select('status').in('agent_slug', ['chloe', 'hugo']).in('status', ['sent', 'bounced']).gte('sent_at', since).limit(10000)
  const sent = (data || []).length, bounced = (data || []).filter(e => e.status === 'bounced').length
  return { sent, bounced, bounce_rate: sent ? bounced / sent : 0 }
}

async function stop(supabase, reason, notify = null) {
  const { data: rows } = await supabase.from('agents').select('slug, status, config').in('slug', ['chloe', 'hugo'])
  const already = (rows || []).every(r => r.status === 'paused' && r.config?.stopped_reason)
  for (const r of rows || []) {
    await supabase.from('agents').update({ status: 'paused', config: { ...(r.config || {}), stopped_reason: reason, stopped_at: iso() }, updated_at: iso() }).eq('slug', r.slug)
  }
  const chloe = (rows || []).find(r => r.slug === 'chloe')
  const today = parisDay()
  if (notify && !already && chloe?.config?.stop_notified_on !== today) {
    try {
      await notify({ subject: `⛔ Chloé et Hugo arrêtés automatiquement : ${reason}`, html: `<p>Chloé et Hugo se sont mis en pause : <strong>${reason}</strong>.</p><p>Plus aucun email de prospection ne partira tant que vous ne les relancez pas vous-même depuis l'onglet « Agents ».</p>` })
      await supabase.from('agents').update({ config: { ...(chloe.config || {}), stopped_reason: reason, stopped_at: iso(), stop_notified_on: today } }).eq('slug', 'chloe')
    } catch (e) { console.error('Chloé stop email failed:', e.message) }
  }
  if (!already) {
    const { logActivity } = require('./activity')
    await logActivity(supabase, { agent: 'chloe', kind: 'agent_stopped', summary: `Chloé et Hugo arrêtés automatiquement : ${reason}` })
  }
}

async function checkRates(supabase, { notify = null } = {}) {
  const r = await rates(supabase)
  if (r.sent >= DELIVERABILITY.minSentForRate && r.bounce_rate > DELIVERABILITY.maxBounceRate) {
    await stop(supabase, `taux de rebond ${(r.bounce_rate * 100).toFixed(1).replace('.', ',')} % (${r.bounced} sur ${r.sent} envois en 30 jours), au-dessus de 5 %`, notify)
  }
  return r
}

/** Returns the matched outreach email, or null when the email is not Chloé's or Hugo's. */
async function handleEmailEvent(supabase, { resendId, type, notify = null }) {
  if (!resendId) return null
  const { data } = await supabase.from('outreach_emails').select('id, prospect_id, recipient_email, agent_slug').eq('resend_message_id', resendId).limit(1)
  const e = data?.[0]; if (!e) return null
  let email = e.recipient_email
  if (!email && e.prospect_id) email = (await supabase.from('prospects').select('email').eq('id', e.prospect_id).maybeSingle()).data?.email || null
  if (type === 'bounced') {
    await supabase.from('outreach_emails').update({ status: 'bounced' }).eq('id', e.id)
    if (e.prospect_id) await supabase.from('prospects').update({ status: 'bounced' }).eq('id', e.prospect_id)
    await checkRates(supabase, { notify })
  } else if (type === 'complained') {
    if (e.prospect_id) await supabase.from('prospects').update({ status: 'unsubscribed' }).eq('id', e.prospect_id)
    if (email) await supabase.from('unsubscribes').upsert({ email: String(email).toLowerCase() }, { onConflict: 'email' })
    await stop(supabase, `plainte pour spam reçue (${email || 'adresse inconnue'})`, notify)
  }
  return e
}

module.exports = { handleEmailEvent, checkRates, rates, stop, nordineNotifier, DELIVERABILITY }
