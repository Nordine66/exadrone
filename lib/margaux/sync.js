// Margaux — gathers every opportunity already in the database into `deals`.
// Insert-only: a source row creates at most one deal (unique source + source_id)
// and an existing deal is never overwritten, so Nordine's edits always win.
// Nothing is invented: unknown amount, city or type stay null (« — »).
const pricing = require('../pricing')
const { guessService, guessCompanyType, departmentFromPostcode } = require('./constants')

const LEAD_CHANNEL = { devis_instantane: 'devis_instantane', chatbot: 'victoria' }
const INTERESTED_TENDER = ['À étudier', 'Dossier en cours', 'Répondu', 'Gagné']
const AUTO_REPLY = /r[ée]ponse automatique|absence|absent|out of office|automatic reply|accus[ée] de r[ée]ception|undeliverable|delivery status|non remis/i

// « Devis instantané EXA-… — … — 1 234,50 € » : last amount of the message,
// the total the site computed itself (converted to HT when VAT applies).
function instantQuoteAmount(message) {
  const all = [...String(message || '').matchAll(/(\d[\d\s  ]*(?:,\d{1,2})?)\s*€/g)]
  if (!all.length) return null
  const n = Number(all[all.length - 1][1].replace(/[\s  ]/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return pricing.vatApplies() ? Math.round(n / (1 + pricing.config.vatRate) * 100) / 100 : n
}

function dealFromLead(l) {
  const channel = LEAD_CHANNEL[l.source] || 'site_formulaire'
  // Victoria: only conversations that left contact details.
  if (channel === 'victoria' && !l.email && !l.phone) return null
  const cp = String(l.message || '').match(/CP\s*(\d{5})/)
  const text = `${l.project_type || ''} ${l.message || ''}`
  return {
    source: 'lead', source_id: String(l.id), channel,
    company_type: guessCompanyType(`${l.organization_type || ''} ${l.company || ''}`),
    title: [l.company || l.name || l.email || l.phone || 'Demande', l.project_type].filter(Boolean).join(' — ').slice(0, 200),
    contact_name: l.name || null, contact_email: l.email || null, contact_phone: l.phone || null,
    service: guessService(text),
    department: cp ? departmentFromPostcode(cp[1]) : null,
    amount_ht: channel === 'devis_instantane' ? instantQuoteAmount(l.message) : null,
    lead_at: l.created_at,
    stage_changed_at: l.created_at,
    notes: l.message ? `Message d'origine : ${String(l.message).slice(0, 1500)}` : null
  }
}

function dealFromCustomQuote(q) {
  const c = q.data?.client || {}
  const address = (Array.isArray(c.address) ? c.address : [c.address]).filter(Boolean).join(' ')
  const cpCity = address.match(/\b(\d{5})\s+([^,\n]+)/)
  const text = `${q.title || ''} ${q.data?.objet?.title || ''}`
  return {
    source: 'custom_quote', source_id: String(q.id), channel: 'devis_admin',
    company_type: guessCompanyType(`${c.name || q.client || ''}`),
    title: `${c.name || q.client || 'Client'} — devis ${q.number}`.slice(0, 200),
    service: guessService(text),
    city: cpCity ? cpCity[2].trim().slice(0, 80) : null,
    department: cpCity ? departmentFromPostcode(cpCity[1]) : null,
    amount_ht: q.total_ht != null ? Number(q.total_ht) : null,
    // Préparé ne veut pas dire envoyé : Nordine passe l'affaire à « Devis envoyé ».
    stage: 'Qualifié', qualified_at: q.created_at,
    lead_at: q.created_at, stage_changed_at: q.created_at,
    quote_id: q.id,
    notes: `Devis ${q.number} préparé dans l'onglet Devis le ${new Date(q.created_at).toLocaleDateString('fr-FR')}. Passez l'affaire à « Devis envoyé » le jour où il part.`
  }
}

function dealFromReply(r, prospect) {
  if (!prospect || ['unsubscribed', 'bounced'].includes(prospect.status)) return null
  if (AUTO_REPLY.test(`${r.subject || ''}`)) return null
  return {
    source: 'email_reply', source_id: String(prospect.id), channel: 'chloe_hugo',
    company_type: guessCompanyType(`${prospect.industry || ''} ${prospect.company_name || ''}`),
    title: `${prospect.company_name || r.from_email} — réponse à la prospection`.slice(0, 200),
    contact_name: prospect.contact_name || null, contact_email: r.from_email || prospect.email || null,
    lead_at: r.received_at, stage_changed_at: r.received_at,
    notes: `Réponse reçue : « ${String(r.subject || '').slice(0, 200)} » — ${String(r.snippet || '').slice(0, 600)}`
  }
}

function dealFromTender(t) {
  return {
    source: 'tender', source_id: String(t.id), channel: 'alice',
    company_type: guessCompanyType(t.buyer),
    title: `${t.buyer || 'Acheteur public'} — ${t.objet}`.slice(0, 200),
    service: guessService(t.objet),
    department: (t.departments || [])[0] || null,
    stage: 'Qualifié', qualified_at: t.updated_at || t.created_at,
    lead_at: t.published_on ? `${t.published_on}T08:00:00Z` : t.created_at,
    stage_changed_at: t.updated_at || t.created_at,
    tender_id: t.id,
    next_action: t.deadline ? 'Date limite de réponse' : null,
    next_action_due: t.deadline ? String(t.deadline).slice(0, 10) : null,
    notes: `Appel d'offres ${t.idweb} (statut Alice : ${t.status}). Avis : ${t.url}`
  }
}

// Reads the sources, returns the candidate rows (pure mapping, no write).
async function collectSources(supabase) {
  const out = { rows: [], warnings: [] }
  const safe = async (label, p) => { const { data, error } = await p; if (error) { out.warnings.push(`${label} : ${error.message}`); return [] } return data || [] }
  const [leads, quotes, replies, tenders] = await Promise.all([
    safe('leads', supabase.from('leads').select('id, name, company, email, phone, project_type, organization_type, message, source, created_at').order('created_at', { ascending: false }).limit(2000)),
    safe('custom_quotes', supabase.from('custom_quotes').select('id, number, client, title, data, total_ht, created_at').order('created_at', { ascending: false }).limit(1000)),
    safe('email_replies', supabase.from('email_replies').select('id, prospect_id, from_email, subject, snippet, received_at').not('prospect_id', 'is', null).order('received_at', { ascending: true }).limit(2000)),
    safe('tenders', supabase.from('tenders').select('id, idweb, objet, buyer, departments, deadline, url, status, published_on, created_at, updated_at').in('status', INTERESTED_TENDER).limit(500))
  ])
  for (const l of leads) { const d = dealFromLead(l); if (d) out.rows.push(d) }
  for (const q of quotes) out.rows.push(dealFromCustomQuote(q))
  const prospectIds = [...new Set(replies.map(r => r.prospect_id))]
  const prospects = new Map()
  for (let i = 0; i < prospectIds.length; i += 200) {
    const chunk = await safe('prospects', supabase.from('prospects').select('id, company_name, contact_name, email, industry, status').in('id', prospectIds.slice(i, i + 200)))
    chunk.forEach(p => prospects.set(p.id, p))
  }
  const seen = new Set()
  for (const r of replies) { // first real reply per prospect
    if (seen.has(r.prospect_id)) continue
    const d = dealFromReply(r, prospects.get(r.prospect_id))
    if (d) { out.rows.push(d); seen.add(r.prospect_id) }
  }
  for (const t of tenders) out.rows.push(dealFromTender(t))
  return out
}

// Every row carries the same columns (a bulk upsert sends the union of keys and
// would turn a missing `stage` into null).
const COLUMNS = ['source', 'source_id', 'channel', 'company_type', 'title', 'contact_name', 'contact_email', 'contact_phone', 'service', 'city', 'department', 'amount_ht', 'stage', 'qualified_at', 'lead_at', 'stage_changed_at', 'quote_id', 'tender_id', 'next_action', 'next_action_due', 'notes']
const normalize = (r) => Object.fromEntries(COLUMNS.map(k => [k, r[k] === undefined ? (k === 'stage' ? 'Nouveau' : null) : r[k]]))

// Inserts the new ones. Returns { created, warnings }.
async function syncDeals(supabase, { dryRun = false } = {}) {
  const { rows, warnings } = await collectSources(supabase)
  if (dryRun || !rows.length) return { candidates: rows.length, created: 0, warnings, rows }
  let created = 0
  for (let i = 0; i < rows.length; i += 200) {
    const { data, error } = await supabase.from('deals').upsert(rows.slice(i, i + 200).map(normalize), { onConflict: 'source,source_id', ignoreDuplicates: true }).select('id')
    if (error) throw new Error(`deals : ${error.message}`)
    created += (data || []).length
  }
  return { candidates: rows.length, created, warnings }
}

module.exports = { syncDeals, collectSources, dealFromLead, dealFromCustomQuote, dealFromReply, dealFromTender, instantQuoteAmount }
