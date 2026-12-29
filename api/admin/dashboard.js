const { callClaude, MODEL: CLAUDE_MODEL } = require('../../lib/claude')
const { getSupabase } = require('../../lib/supabase')
const { isAdminAuthenticated } = require('../../lib/admin-auth')
const { logActivity } = require('../../lib/activity')
const { EMAIL_RE, excludeEmail, includeEmail } = require('../../lib/exclusions')
const { findDuplicates } = require('../../lib/agent-tools')
const DEVIS_EXAMPLE = require('../../lib/devis-example')
const { roofPitch, notesWantSolar } = require('../../lib/roof-pitch')
const { scanZone, analyzeBuilding, findContact, screenBuildings, qualifyBuildings, tintBuildings, freeDetailsMany, roofEmailPhoto, photoFor } = require('../../lib/roofs')

// Consolidates agents/leads/prospects/stats into one function to stay under
// Vercel Hobby's 12-serverless-function limit. Original URLs (/api/admin/agents,
// /api/admin/leads, /api/admin/prospects, /api/admin/stats) are preserved via
// rewrites in vercel.json — the frontend is unchanged.
module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-token')
  if (req.method === 'OPTIONS') return res.status(200).end()

  const supabase = getSupabase()

  switch (req.query.resource) {
    case 'oscar': return handleOscar(req, res, supabase)
    case 'oscar-content': return handleOscarContent(req, res, supabase)
    case 'stats': return handleStats(req, res, supabase)
    case 'leads': return handleLeads(req, res, supabase)
    case 'agents': return handleAgents(req, res, supabase)
    case 'prospects': return handleProspects(req, res, supabase)
    case 'emails': return handleEmails(req, res, supabase)
    case 'analytics': return handleAnalytics(req, res, supabase)
    case 'exclusions': return handleExclusions(req, res, supabase)
    case 'duplicates': return handleDuplicates(req, res, supabase)
    case 'quotes': return handleQuotes(req, res, supabase)
    case 'roofs': return handleRoofs(req, res, supabase)
    case 'roof-photo': return handleRoofPhoto(req, res, supabase)
    case 'agent-health': return handleAgentHealth(req, res, supabase)
    case 'tenders': return handleTenders(req, res, supabase)
    case 'marco': return handleMarco(req, res, supabase)
    case 'seo': return handleSeo(req, res, supabase)
    case 'margaux': return handleMargaux(req, res, supabase)
    case 'max': return handleMax(req, res, supabase)
    case 'paul': case 'rose': return handleAgentAdmin(req, res, supabase)
    case 'sacha': return handleSacha(req, res, supabase)
    default: return res.status(400).json({ error: 'resource requis : stats, leads, agents, prospects, emails, analytics, exclusions, duplicates, quotes ou roofs' })
  }
}

// ── stats ─────────────────────────────────────────────────────────────────────
async function handleStats(req, res, supabase) {
  if (req.method !== 'GET') return res.status(405).end()
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const [
        { data: weekLeads, error: e1 },
        { data: hotLeads, error: e2 },
        { data: articles, error: e3 },
        { data: pendingTopics, error: e4 },
        { data: totalLeads, count: totalCount, error: e5 }
      ] = await Promise.all([
        supabase.from('leads').select('id,score,status,created_at').gte('created_at', weekAgo),
        supabase.from('leads').select('*').eq('score', 'hot').order('created_at', { ascending: false }).limit(10),
        supabase.from('blog_articles').select('id,title,slug,published_at,target_keyword').order('published_at', { ascending: false }).limit(10),
        pendingTopicsList(supabase),
        supabase.from('leads').select('id', { count: 'exact', head: true })
      ])

      if (e1 || e2 || e3 || e4) throw new Error('Supabase query error')

      return res.status(200).json({
        leadsThisWeek: weekLeads?.length || 0,
        leadsByScore: {
          hot: weekLeads?.filter(l => l.score === 'hot').length || 0,
          warm: weekLeads?.filter(l => l.score === 'warm').length || 0,
          cold: weekLeads?.filter(l => l.score === 'cold').length || 0
        },
        totalLeadsAllTime: totalCount || 0,
        hotLeads: hotLeads || [],
        articles: articles || [],
        pendingTopics: pendingTopics || []
      })
    } catch (e) {
      if (attempt === 1) return res.status(500).json({ error: e.message })
      await new Promise(r => setTimeout(r, 500))
    }
  }
}

// ── leads ─────────────────────────────────────────────────────────────────────
async function handleLeads(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  if (req.method === 'PATCH') {
    const { id } = req.query
    const { status } = req.body || {}
    if (!id || !status) return res.status(400).json({ error: 'id et status requis' })

    const { error } = await supabase.from('leads').update({ status }).eq('id', id)
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ success: true })
  }

  const { score, status, limit = '50', offset = '0', id, withConversation } = req.query

  if (id) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { data: lead, error } = await supabase
          .from('leads')
          .select('*')
          .eq('id', id)
          .single()

        if (error) throw error

        let conversation = null
        if (withConversation) {
          const { data: conv } = await supabase
            .from('conversations')
            .select('messages, created_at')
            .eq('lead_id', id)
            .order('created_at', { ascending: false })
            .limit(1)
            .single()
          conversation = conv
        }

        return res.status(200).json({ lead, conversation })
      } catch (e) {
        if (attempt === 1) return res.status(500).json({ error: e.message })
      }
    }
    return
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let query = supabase
        .from('leads')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(Number(offset), Number(offset) + Number(limit) - 1)

      if (score) query = query.eq('score', score)
      if (status) query = query.eq('status', status)

      const { data, error, count } = await query
      if (error) throw error
      return res.status(200).json({ leads: data || [], total: count || 0 })
    } catch (e) {
      if (attempt === 1) return res.status(500).json({ error: e.message })
    }
  }
}

// ── agents ────────────────────────────────────────────────────────────────────
function startOfTodayIso() {
  return new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z'
}

async function handleAgents(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  if (req.method === 'PATCH') return handleAgentsPatch(req, res, supabase)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  const todayStart = startOfTodayIso()

  const [
    { data: agents },
    { data: settings },
    { data: todayLeads },
    { count: chatsTotal },
    { data: articles },
    { count: topicsPending },
    { count: chloeSentToday },
    { count: prospectsPending },
    { count: prospectsTotal },
    { count: repliesTotal },
    { count: unsubscribesTotal },
    { count: hugoSentToday },
    { count: awaitingFollowup1 },
    { count: awaitingFollowup2 }
  ] = await Promise.all([
    supabase.from('agents').select('*'),
    supabase.from('settings').select('*').eq('id', true).single(),
    supabase.from('leads').select('score').gte('created_at', todayStart),
    supabase.from('conversations').select('id', { count: 'exact', head: true }),
    supabase.from('blog_articles').select('id', { count: 'exact' }),
    pendingTopicsList(supabase).then(r => ({ count: r.error ? null : r.data.length })),
    supabase.from('outreach_emails').select('id', { count: 'exact', head: true }).eq('agent_slug', 'chloe').eq('sequence_step', 0).gte('sent_at', todayStart),
    supabase.from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('prospects').select('id', { count: 'exact', head: true }),
    supabase.from('email_replies').select('id', { count: 'exact', head: true }),
    supabase.from('unsubscribes').select('email', { count: 'exact', head: true }),
    supabase.from('outreach_emails').select('id', { count: 'exact', head: true }).eq('agent_slug', 'hugo').gte('sent_at', todayStart),
    supabase.from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'contacted'),
    supabase.from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'followup1_sent')
  ])

  const byScore = { hot: 0, warm: 0, cold: 0 }
  ;(todayLeads || []).forEach(l => { if (byScore[l.score] !== undefined) byScore[l.score]++ })

  const statsBySlug = {
    victoria: { leadsToday: todayLeads?.length || 0, hotToday: byScore.hot, chatsTotal: chatsTotal || 0 },
    marco: { articlesTotal: articles?.length || 0, topicsPending: topicsPending || 0 },
    chloe: { sentToday: chloeSentToday || 0, prospectsPending: prospectsPending || 0, prospectsTotal: prospectsTotal || 0, repliesTotal: repliesTotal || 0, unsubscribesTotal: unsubscribesTotal || 0 },
    hugo: { sentToday: hugoSentToday || 0, awaitingFollowup1: awaitingFollowup1 || 0, awaitingFollowup2: awaitingFollowup2 || 0 }
  }

  const enriched = (agents || []).map(a => ({ ...a, stats: statsBySlug[a.slug] || {} }))

  return res.status(200).json({ agents: enriched, settings: settings || { paused_all: false, test_mode: true } })
}

async function handleAgentsPatch(req, res, supabase) {
  const { target, slug, status, config, paused_all, test_mode, auto_send } = req.body || {}

  if (target === 'agent') {
    if (!slug) return res.status(400).json({ error: 'slug requis' })
    const update = {}
    if (status) update.status = status
    if (config) update.config = config
    if (!Object.keys(update).length) return res.status(400).json({ error: 'Aucune modification fournie' })
    update.updated_at = new Date().toISOString()
    // A config PATCH from the dashboard only carries the edited key (e.g.
    // daily_limit) — merge it so it never wipes the agent's saved instructions.
    if (config) {
      const { data: current } = await supabase.from('agents').select('config').eq('slug', slug).single()
      update.config = { ...(current?.config || {}), ...config }
    }
    const { error } = await supabase.from('agents').update(update).eq('slug', slug)
    if (error) return res.status(500).json({ error: error.message })
    await logActivity(supabase, {
      agent: slug, kind: 'admin_action',
      summary: `Nordine (dashboard) : ${status ? (status === 'paused' ? `${slug} mis(e) en pause` : `${slug} réactivé(e)`) : ''}${status && config ? ' · ' : ''}${config ? `réglage modifié ${JSON.stringify(config)}` : ''}`
    })
    return res.status(200).json({ success: true })
  }

  if (target === 'settings') {
    const update = {}
    if (typeof paused_all === 'boolean') update.paused_all = paused_all
    if (typeof test_mode === 'boolean') update.test_mode = test_mode
    if (typeof auto_send === 'boolean') update.auto_send = auto_send
    if (!Object.keys(update).length) return res.status(400).json({ error: 'Aucune modification fournie' })
    const { error } = await supabase.from('settings').update(update).eq('id', true)
    if (error) return res.status(500).json({ error: /auto_send/.test(error.message) ? 'Lancez d\'abord la migration 010 dans Supabase (SQL Editor).' : error.message })
    await logActivity(supabase, {
      kind: 'admin_action',
      summary: `Nordine (dashboard) : ${typeof paused_all === 'boolean' ? (paused_all ? 'tous les agents mis en pause' : 'tous les agents réactivés') : ''}${typeof test_mode === 'boolean' ? `mode test ${test_mode ? 'activé (emails redirigés vers Nordine)' : 'désactivé (vrais envois)'}` : ''}${typeof auto_send === 'boolean' ? `envois automatiques ${auto_send ? 'réactivés (Chloé et Hugo chaque matin)' : 'désactivés (envois manuels uniquement)'}` : ''}`
    })
    return res.status(200).json({ success: true })
  }

  return res.status(400).json({ error: 'target requis : agent ou settings' })
}

// Dashboard lists are paged (50 rows by default, 100 at most) so a table of
// thousands of prospects or emails never loads in one go.
function pageRange(query = {}) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 100)
  const offset = Math.max(parseInt(query.offset, 10) || 0, 0)
  return { from: offset, to: offset + limit - 1 }
}

// ── prospects ─────────────────────────────────────────────────────────────────
async function handleProspects(req, res, supabase) {
  if (req.method === 'PATCH') return handleProspectsPatch(req, res, supabase)
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  const { status, q, priority, recent, industry } = req.query || {}
  const { from, to } = pageRange(req.query)

  // « Envoi manuel » tab: search among the prospects (status filter kept)
  if (q) {
    try { return res.status(200).json({ prospects: await searchProspects(supabase, q, { status, full: true }) }) }
    catch (e) { return res.status(500).json({ error: e.message }) }
  }

  // Each tab in the order that answers its question: "En attente" in Chloé's
  // send order (next to go first), the contacted ones by date of contact,
  // everything else newest import first. queue_pos / contacted_at arrive with
  // migration 010 — fall back to created_at until it is run.
  const order = recent ? ['created_at', false]
    : status === 'pending' ? ['queue_pos', true]
    : ['contacted', 'followup1_sent', 'followup2_sent', 'replied'].includes(status) ? ['contacted_at', false]
    : ['created_at', false]
  const run = ([column, ascending]) => {
    let query = supabase.from('prospects').select('*', { count: 'exact' })
    // Waiting list: the ones marked priority first (migration 011)
    if (status === 'pending' && withPriority && !recent) query = query.order('priority', { ascending: false })
    query = query.order(column, { ascending, nullsFirst: false }).range(from, to)
    if (status) query = query.eq('status', status)
    if (priority && withPriority) query = query.gt('priority', 0)
    if (industry) query = query.ilike('industry', `%${String(industry).replace(/[%,()*]/g, '')}%`)
    return query
  }

  let withPriority = true
  let { data, error, count } = await run(order)
  if (error && /priority/.test(error.message)) { withPriority = false; ({ data, error, count } = await run(order)) }
  if (error && /queue_pos|contacted_at/.test(error.message)) ({ data, error, count } = await run(['created_at', false]))
  if (error) return res.status(500).json({ error: error.message })

  return res.status(200).json({ prospects: data || [], total: count || 0 })
}

// Bulk-retags every prospect still awaiting first contact with a chosen
// industry label (e.g. "Photovoltaïque") — this is how Nordine steers Chloé's
// next batch onto a specific pitch (see isSolarProspect in api/agents/tasks.js)
// for prospects that were imported without that column filled in.
async function handleProspectsPatch(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  const { industryTag, ids, priority, offer, note, relaunchLast, apply } = req.body || {}

  // Hugo's relance with the subcontracting angle for the N last first emails Chloé sent:
  // without apply the list is only returned (to be confirmed), with apply the prospects
  // are tagged « Sous-traitance solaire » — Hugo then relances them with that angle.
  if (relaunchLast) {
    const n = Math.min(Math.max(parseInt(relaunchLast, 10) || 0, 1), 100)
    const { data: sent, error } = await supabase.from('outreach_emails')
      .select('prospect_id, sent_at, prospects(id, company_name, email, industry, status)')
      .eq('agent_slug', 'chloe').eq('sequence_step', 0).eq('status', 'sent')
      .order('sent_at', { ascending: false }).limit(n)
    if (error) return res.status(500).json({ error: error.message })
    const rows = (sent || []).map(r => r.prospects).filter(Boolean)
    const todo = rows.filter(p => p.status === 'contacted')
    if (apply) {
      const { error: e2 } = await supabase.from('prospects').update({ industry: 'Sous-traitance solaire' }).in('id', todo.map(p => p.id)).eq('status', 'contacted')
      if (e2) return res.status(500).json({ error: e2.message })
      await logActivity(supabase, { agent: 'hugo', kind: 'admin_action', summary: `Nordine (dashboard) : ${todo.length} prospect(s) du solaire seront relancés par Hugo avec l'angle sous-traitance (${todo.map(p => p.company_name).slice(0, 25).join(', ')})` })
    }
    return res.status(200).json({ prospects: rows, updated: apply ? todo.length : 0, eligible: todo.length })
  }

  // « Envoi manuel » tab: instruction for Chloé on the ticked prospects (empty = remove it)
  if (Array.isArray(ids) && typeof note === 'string') {
    const list = [...new Set(ids.filter(id => typeof id === 'string'))].slice(0, 500)
    if (!list.length) return res.status(400).json({ error: 'Aucun prospect sélectionné' })
    const text = note.trim().slice(0, 1500)
    const { data, error } = await supabase.from('prospects').update({ chloe_note: text || null }).in('id', list).eq('status', 'pending').select('id')
    if (error) return res.status(500).json({ error: error.message, hint: /chloe_note/.test(error.message) ? 'Exécutez la migration 012 dans Supabase (colonne chloe_note).' : undefined })
    await logActivity(supabase, { agent: 'chloe', kind: 'admin_action', summary: `Nordine (dashboard) : consigne ${text ? 'donnée à Chloé' : 'retirée'} pour ${data?.length || 0} prospect(s)` })
    return res.status(200).json({ updated: data?.length || 0 })
  }

  // « Envoi manuel » tab: switch the pitch (panneaux solaires / toiture) of waiting prospects
  if (Array.isArray(ids) && offer) {
    if (!['solaire', 'toiture', 'sous-traitance'].includes(offer)) return res.status(400).json({ error: 'offer : solaire, toiture ou sous-traitance' })
    const list = [...new Set(ids.filter(id => typeof id === 'string'))].slice(0, 200)
    if (!list.length) return res.status(400).json({ error: 'Aucun prospect sélectionné' })
    const { data: rows, error } = await supabase.from('prospects').select('id, company_name').in('id', list).eq('status', 'pending')
    if (error) return res.status(500).json({ error: error.message })
    let updated = 0
    const skipped = []
    for (const row of rows || []) {
      const { data: roof } = await supabase.from('roof_leads').select('*').eq('prospect_id', row.id).maybeSingle()
      const solar = offer === 'solaire'
      let fields
      if (offer === 'sous-traitance') {
        fields = { industry: 'Sous-traitance solaire' }
      } else if (roof) {
        if (solar && !roof.solar && !notesWantSolar(roof)) { skipped.push(`${row.company_name} (pas de panneaux détectés sur ce bâtiment)`); continue }
        fields = roofPitch(roof, solar)
      } else {
        fields = { industry: solar ? 'Panneaux solaires' : 'Toiture industrielle' }
      }
      const { error: e2 } = await supabase.from('prospects').update(fields).eq('id', row.id).eq('status', 'pending')
      if (e2) { skipped.push(`${row.company_name} (${e2.message})`); continue }
      if (roof && offer !== 'sous-traitance') await supabase.from('roof_leads').update({ prospect_offer: offer }).eq('id', roof.id)
      updated++
    }
    await logActivity(supabase, { agent: 'chloe', kind: 'admin_action', summary: `Nordine (dashboard) : ${updated} prospect(s) en attente passés en offre « ${offer === 'solaire' ? 'panneaux solaires' : offer === 'sous-traitance' ? 'sous-traitance solaire' : 'toiture'} »` })
    return res.status(200).json({ updated, skipped })
  }

  // « Envoi manuel » tab: put hand-picked waiting prospects first (or back)
  if (Array.isArray(ids)) {
    const list = [...new Set(ids.filter(id => typeof id === 'string'))].slice(0, 500)
    if (!list.length) return res.status(400).json({ error: 'Aucun prospect sélectionné' })
    const { data, error } = await supabase.from('prospects').update({ priority: priority ? 1 : 0 }).in('id', list).eq('status', 'pending').select('id')
    if (error) return res.status(500).json({ error: error.message, hint: /priority/.test(error.message) ? 'Exécutez la migration 011 dans Supabase (colonne priority).' : undefined })
    await logActivity(supabase, { agent: 'chloe', kind: 'admin_action', summary: `Nordine (dashboard) : ${data?.length || 0} prospect(s) ${priority ? 'passés en priorité' : 'remis dans la file normale'}` })
    return res.status(200).json({ updated: data?.length || 0 })
  }

  if (!industryTag || typeof industryTag !== 'string' || !industryTag.trim()) {
    return res.status(400).json({ error: 'industryTag requis' })
  }

  const { data, error } = await supabase
    .from('prospects')
    .update({ industry: industryTag.trim() })
    .eq('status', 'pending')
    .select('id')

  if (error) return res.status(500).json({ error: error.message })
  await logActivity(supabase, { agent: 'chloe', kind: 'admin_action', summary: `Nordine (dashboard) : ${data?.length || 0} prospect(s) en attente passés en secteur « ${industryTag.trim()} »` })
  return res.status(200).json({ updated: data?.length || 0 })
}

// ── emails (every message Chloé/Hugo have actually sent) ───────────────────────
async function handleEmails(req, res, supabase) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  const { agent, status } = req.query || {}
  const { from, to } = pageRange(req.query)

  let query = supabase
    .from('outreach_emails')
    .select('id, subject, body_html, agent_slug, sequence_step, status, sent_at, prospects(company_name, contact_name, email, industry)', { count: 'exact' })
    .order('sent_at', { ascending: false })
    .range(from, to)

  if (agent) query = query.eq('agent_slug', agent)
  if (status) query = query.eq('status', status)

  const { data, error, count } = await query
  if (error) return res.status(500).json({ error: error.message })

  return res.status(200).json({ emails: data || [], total: count || 0 })
}

// ── analytics (self-hosted, consent-gated site visits — see api/track.js) ──────
function isoDaysAgo(days) {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
}

async function handleAnalytics(req, res, supabase) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  const todayStart = startOfTodayIso()
  const since30d = isoDaysAgo(30)
  const since7d = isoDaysAgo(7)

  let [
    { count: viewsToday, error: e1 },
    { data: views30d, error: e2 },
    { data: recent, error: e3 }
  ] = await Promise.all([
    supabase.from('page_views').select('id', { count: 'exact', head: true }).gte('created_at', todayStart).not('path', 'like', '/__event/%'),
    supabase.from('page_views').select('path, referrer, visitor_id, session_id, device_type, country, created_at').gte('created_at', since30d),
    supabase.from('page_views').select('path, referrer, device_type, country, created_at').order('created_at', { ascending: false }).limit(30)
  ])
  if (e1 || e2 || e3) return res.status(500).json({ error: (e1 || e2 || e3).message })

  // Phone-click events (/__event/tel, script.js) are not page views: they are
  // counted in the SEO section only. All counts below exclude them.
  const isEvent = (r) => typeof r.path === 'string' && r.path.startsWith('/__event/')
  views30d = (views30d || []).filter(r => !isEvent(r))
  recent = (recent || []).filter(r => !isEvent(r))

  const rows7d = (views30d || []).filter(r => r.created_at >= since7d)

  const countBy = (rows, key) => {
    const counts = {}
    rows.forEach(r => { const k = r[key] || '—'; counts[k] = (counts[k] || 0) + 1 })
    return Object.entries(counts).sort((a, b) => b[1] - a[1])
  }
  const uniqueBy = (rows, key) => new Set(rows.map(r => r[key]).filter(Boolean)).size

  const referrerLabel = (r) => {
    if (!r.referrer) return 'Accès direct'
    try { return new URL(r.referrer).hostname.replace(/^www\./, '') } catch { return r.referrer }
  }

  return res.status(200).json({
    pageviewsToday: viewsToday || 0,
    pageviews7d: rows7d.length,
    pageviews30d: (views30d || []).length,
    uniqueVisitors7d: uniqueBy(rows7d, 'visitor_id'),
    sessions7d: uniqueBy(rows7d, 'session_id'),
    topPages7d: countBy(rows7d, 'path').slice(0, 8),
    topReferrers7d: countBy(rows7d.map(r => ({ ...r, referrer: referrerLabel(r) })), 'referrer').slice(0, 8),
    devices30d: countBy(views30d || [], 'device_type'),
    recent: recent || []
  })
}

// Search box of the "Exclusions relances" tab, run on the server so the page
// never loads thousands of prospects. Accent- and case-insensitive ("pezilla"
// finds "Mairie de Pézilla"): letters that may carry an accent become a
// one-character wildcard in the database query, then the candidates are
// checked exactly once accents are stripped.
const stripAccents = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

async function searchProspects(supabase, raw, { status = null, full = false } = {}) {
  const q = stripAccents(raw)
  if (q.length < 2) return []
  const pattern = q.replace(/[^a-z0-9@.-]/g, '_').replace(/[aceiouy]/g, '_')
  let query = supabase.from('prospects')
    .select(full ? '*' : 'id, company_name, contact_name, email, industry, status')
    .or(['company_name', 'contact_name', 'email'].map(c => `${c}.ilike."*${pattern}*"`).join(','))
  if (status) query = query.eq('status', status)
  const { data, error } = await query
    .order('company_name', { ascending: true })
    .limit(300)
  if (error) throw new Error(error.message)
  return (data || [])
    .filter(p => stripAccents(`${p.company_name} ${p.contact_name || ''} ${p.email}`).includes(q))
    .slice(0, 30)
}

// ── exclusions (manual "pas intéressé" list — stops Hugo's relances) ──────────
// Logic shared with the agents' chat tools, see lib/exclusions.js.
async function handleExclusions(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })

  if (req.method === 'GET') {
    const q = String(req.query?.q || '')
    if (q.trim()) {
      try {
        return res.status(200).json({ prospects: await searchProspects(supabase, q) })
      } catch (e) {
        return res.status(500).json({ error: e.message })
      }
    }

    // Excluded addresses, plus the prospect behind each one for its name.
    const { data: excluded, error } = await supabase
      .from('unsubscribes').select('email, unsubscribed_at').order('unsubscribed_at', { ascending: false })
    if (error) return res.status(500).json({ error: error.message })
    const emails = (excluded || []).map(u => u.email)
    const prospects = []
    for (let i = 0; i < emails.length; i += 100) {
      const { data } = await supabase.from('prospects')
        .select('id, company_name, contact_name, email, industry, status').in('email', emails.slice(i, i + 100))
      prospects.push(...(data || []))
    }
    return res.status(200).json({ prospects, excluded: excluded || [] })
  }

  const raw = String((req.body || {}).email || '').trim().toLowerCase()
  if (!EMAIL_RE.test(raw)) return res.status(400).json({ error: 'Email invalide' })

  try {
    if (req.method === 'POST') {
      const email = await excludeEmail(supabase, raw)
      await logActivity(supabase, { agent: 'hugo', kind: 'admin_action', summary: `Nordine (dashboard) : ${email} exclu(e) — plus de prospection ni de relance` })
      return res.status(200).json({ success: true })
    }
    if (req.method === 'DELETE') {
      const email = await includeEmail(supabase, raw)
      await logActivity(supabase, { agent: 'hugo', kind: 'admin_action', summary: `Nordine (dashboard) : ${email} réintégré(e) dans la séquence` })
      return res.status(200).json({ success: true })
    }
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}

// ── duplicates (same email sent twice to the same address) ────────────────────
async function handleDuplicates(req, res, supabase) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  try {
    return res.status(200).json(await findDuplicates(supabase))
  } catch (e) {
    return res.status(500).json({ error: e.message })
  }
}

// ── quotes (custom devis built in the dashboard "Devis" tab) ──────────────────
// The devis itself is rendered and printed to PDF in the browser by
// admin/devis-template.js; this endpoint stores the data model and asks the AI
// for a first draft (or an edit) in that same model.
async function handleQuotes(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const { id, action } = req.query || {}

  if (req.method === 'GET') {
    if (id) {
      const { data, error } = await supabase.from('custom_quotes').select('*').eq('id', id).single()
      if (error) return res.status(500).json({ error: error.message })
      return res.status(200).json({ quote: data })
    }
    const { data, error } = await supabase.from('custom_quotes')
      .select('id, number, client, title, total_ht, total_ttc, updated_at').order('updated_at', { ascending: false }).limit(200)
    if (error) return res.status(500).json({ error: error.message, hint: 'Exécutez la migration 005 dans Supabase.' })
    return res.status(200).json({ quotes: data || [] })
  }

  if (req.method === 'DELETE') {
    if (!id) return res.status(400).json({ error: 'id requis' })
    const { data, error } = await supabase.from('custom_quotes').delete().eq('id', id).select('number, client').single()
    if (error) return res.status(500).json({ error: error.message })
    await logActivity(supabase, { kind: 'quote_deleted', summary: `Devis ${data.number} (${data.client || '—'}) supprimé` })
    return res.status(200).json({ success: true })
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  if (action === 'ai') return handleQuoteAi(req, res, supabase)

  const { data: model, totals } = req.body || {}
  if (!model || !model.number) return res.status(400).json({ error: 'Devis invalide (numéro requis)' })
  const row = {
    number: String(model.number).trim(),
    client: model.client?.name || null,
    title: model.objet?.title || null,
    data: model,
    total_ht: totals?.ht ?? null,
    total_ttc: totals?.ttc ?? null,
    updated_at: new Date().toISOString()
  }
  const query = id
    ? supabase.from('custom_quotes').update(row).eq('id', id).select('id').single()
    : supabase.from('custom_quotes').upsert(row, { onConflict: 'number' }).select('id').single()
  const { data, error } = await query
  if (error) return res.status(500).json({ error: error.message, hint: /custom_quotes/.test(error.message) ? 'Exécutez la migration 005 dans Supabase.' : undefined })
  await logActivity(supabase, {
    kind: 'quote_saved',
    summary: `Devis ${row.number} enregistré — ${row.client || 'client ?'} — ${row.title || ''}${row.total_ht != null ? (require('../../lib/pricing').vatApplies() ? ` — ${Number(row.total_ht).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} € HT / ${Number(row.total_ttc).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} € TTC` : ` — ${Number(row.total_ht).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €`) : ''}`,
    meta: { id: data.id, number: row.number }
  })
  return res.status(200).json({ id: data.id })
}

// Figures carry uploaded photos as data URLs — never send them to the model.
function stripFigures(model) {
  if (!model) return model
  const { figures, ...rest } = model
  return rest
}

// VAT wording for the devis AI, from lib/pricing.js VAT_MODE.
const QUOTE_VAT_RULE = () => require('../../lib/pricing').vatApplies()
  ? ', TVA 20 %. Un total cible peut être donné HT ou TTC (HT = TTC / 1,2 arrondi au centime).'
  : ". Exadrone Enterprise est en franchise en base de TVA : aucune TVA, n'écris JAMAIS « HT », « TTC » ni « TVA » dans aucun champ ; le montant à payer est le total, et la mention « TVA non applicable, art. 293 B du CGI » est ajoutée automatiquement par l'application."

const QUOTE_AI_SYSTEM = `Tu es l'assistant devis d'Exadrone Enterprise (nettoyage et traitement de toitures, façades et panneaux solaires par drone, clients : mairies et collectivités). Tu prépares des devis ultra-professionnels, au même niveau de détail, de ton et de structure que le devis de référence ci-dessous.

Tu réponds UNIQUEMENT par un objet JSON valide (aucun texte autour, aucune balise markdown), avec exactement les mêmes clés que le devis de référence. Les champs texte peuvent contenir <strong>, <em> et <br>.

Règles impératives :
- Les prix, surfaces, remises et montants cibles donnés par Nordine sont contractuels : utilise-les exactement. Le total est calculé par l'application : somme(qty × pu) des lignes "mode":"price", moins remise.amountHT${'${VAT_RULE}'} Si Nordine fixe un total cible, ajuste les forfaits ou la remise pour tomber EXACTEMENT dessus, en gardant des prix au m² cohérents et une remise réaliste (jamais une remise ridicule de quelques euros).
- Lignes "mode" : "price" (facturée), "offert" ou "inclus" (affichées à 0 €, pu = 0). Structure habituelle : Lot 0 préparation (visite technique et préparation des vols offertes, balisage/protections facturé), un lot par bâtiment ou par passage, dernier lot finitions/réception/garantie (gouttières, repli et dossier inclus, réception & GARANTIE DE RÉSULTAT offerte).
- La garantie de résultat est déjà rédigée par l'application : renseigne seulement garantie.objet (ex. « la toiture », « les toitures et les façades des deux bâtiments »), garantie.OBJ (ex. « TOITURE PROPRE »), garantie.mairie (nom de la commune) et garantie.limites (ce que le nettoyage ne peut pas corriger, adapté au bâtiment).
- Produits ("products") : uniquement parmi "stopalg" (pré-traitement biosourcé des mousses/lichens/algues, toitures et façades), "decappierre" (taches de pollution sur pierre/façade, application manuelle), "protectguard" (hydrofuge/oléofuge, garantie fabricant 10 ans — seulement si un traitement hydrofuge est demandé), "antim48" (traitement préventif longue durée 1 à 3 ans). N'invente jamais d'autre propriété produit que celles connues (biosourcé 86 %, sans chlore, sans ammonium quaternaire, sans perturbateur endocrinien pour Stop'Alg ; etc.).
- Monument historique : ajoute une ligne d'accompagnement du dossier d'autorisation (UDAP/DRAC), un encadré "highlight" sur la méthode adaptée au patrimoine, et précise que l'intervention commence après autorisation.
- N'invente pas de défauts ou d'informations sur le bâtiment que Nordine n'a pas donnés : écris des constats prudents « à confirmer lors de la visite technique ». N'invente jamais de numéro d'assurance, de certification autre que BAPD/CATS, ni d'adresse : mets « [à compléter] » si une information manque.
- Si des surfaces viennent de Google Earth, mentionne-le (état des lieux, note) et précise que la mesure est en projection horizontale et que le prix global est un maximum.
- "figures" : laisse toujours un tableau vide [] (les photos sont ajoutées par Nordine).
- "date" : ${'${TODAY}'} sauf indication contraire ; "number" au format EXA-AAAA-MMJJ-XXX (XXX = 3 lettres de la commune, ex. SEY).
- Français irréprochable, ton institutionnel et rassurant pour une mairie.

Devis de référence (structure à reproduire) :
${'${EXAMPLE}'}`

async function handleQuoteAi(req, res, supabase) {
  const { brief, current } = req.body || {}
  if (!brief || typeof brief !== 'string' || !brief.trim()) return res.status(400).json({ error: 'Décrivez le devis à préparer.' })

  const today = new Date().toISOString().slice(0, 10)
  const system = QUOTE_AI_SYSTEM.replace('${TODAY}', today).replace('${EXAMPLE}', JSON.stringify(DEVIS_EXAMPLE)).replace('${VAT_RULE}', QUOTE_VAT_RULE())
  const userContent = current
    ? `Voici le devis actuel (JSON) :
${JSON.stringify(stripFigures(current))}

Modification demandée par Nordine : ${brief}

Renvoie le JSON complet mis à jour, sans rien changer d'autre que ce qui est demandé (et ce qui en découle : totaux, montants cités dans les textes, KPI).`
    : `Prépare un nouveau devis à partir de ces informations de Nordine :
${brief}`

  try {
    // Streamed: a full quote JSON plus thinking can take a while to write.
    const { text: raw } = await callClaude({
      agent: 'devis',
      supabase,
      stream: true,
      timeoutMs: 240000,
      params: { max_tokens: 32000, system, messages: [{ role: 'user', content: userContent }] }
    })
    const jsonText = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
    let model
    try { model = JSON.parse(jsonText) } catch (e) {
      return res.status(502).json({ error: "L'IA a renvoyé un devis illisible — relancez la génération.", raw: raw.slice(0, 2000) })
    }
    if (!Array.isArray(model.lots)) return res.status(502).json({ error: "Le devis généré n'a pas de lots — relancez la génération." })
    if (current?.figures) model.figures = current.figures
    else if (!Array.isArray(model.figures)) model.figures = []
    await logActivity(supabase, { kind: 'quote_ai', summary: `${current ? 'Devis modifié' : 'Brouillon de devis généré'} par l'IA : ${model.number || ''} — ${model.client?.name || ''} — demande : « ${brief.slice(0, 140)} »` })
    return res.status(200).json({ data: model })
  } catch (e) {
    console.error('Quote AI error:', e)
    return res.status(500).json({ error: e.message })
  }
}

// ── roof-photo (public, no admin token) ─────────────────────────────────────────
// The aerial photo shown in Chloé's first email to a roof prospect. Public on
// purpose (mail clients fetch it), addressed by the unguessable roof UUID, and
// cached for a year by the CDN so the function runs about once per roof.
async function handleRoofPhoto(req, res, supabase) {
  const id = String(req.query.id || '').replace(/\.jpe?g$/i, '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).end()
  const { data: roof } = await supabase.from('roof_leads').select('osm_id, rings, lat, lon, area_m2').eq('id', id).maybeSingle()
  if (!roof) return res.status(404).end()
  try {
    const jpeg = await roofEmailPhoto(roof)
    res.setHeader('Content-Type', 'image/jpeg')
    res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable')
    return res.status(200).send(jpeg)
  } catch (e) {
    console.error('Roof photo error:', e.message)
    return res.status(502).end()
  }
}

// ── roofs (dashboard "Toitures" tab, logic in lib/roofs.js) ──────────────────────
const ROOF_STATUSES = ['nouveau', 'a_contacter', 'contacte', 'rdv', 'devis', 'gagne', 'perdu', 'ignore']
const ROOF_EDITABLE = ['status', 'notes', 'contact_company', 'contact_name', 'contact_email', 'contact_phone']
const ROOF_MIGRATION_HINT = (msg) => /solar|kind|prospect_offer/.test(msg || '') ? 'Exécutez la migration 009 dans Supabase.'
  : /screen_score|screen_lichen|screened_at/.test(msg || '') ? 'Exécutez la migration 008 dans Supabase.'
  : /website|contact_search/.test(msg || '') ? 'Exécutez la migration 007 dans Supabase.'
  : /roof_leads|context/.test(msg || '') ? 'Exécutez la migration 006 dans Supabase.' : undefined
const withPhoto = (row) => ({ ...row, photo: photoFor(row) })

async function handleRoofs(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const { id, action } = req.query || {}

  if (req.method === 'GET') {
    const { data, error } = await supabase.from('roof_leads').select('*').not('analyzed_at', 'is', null)
      .order('score', { ascending: false, nullsFirst: false }).order('area_m2', { ascending: false }).limit(500)
    if (error) return res.status(500).json({ error: error.message, hint: ROOF_MIGRATION_HINT(error.message) })
    return res.status(200).json({ roofs: (data || []).map(withPhoto) })
  }

  if (req.method === 'PATCH') {
    if (!id) return res.status(400).json({ error: 'id requis' })
    const patch = {}
    for (const k of ROOF_EDITABLE) if (k in (req.body || {})) patch[k] = req.body[k] === '' ? null : req.body[k]
    if (patch.status && !ROOF_STATUSES.includes(patch.status)) return res.status(400).json({ error: 'Statut inconnu' })
    if (patch.contact_email && !EMAIL_RE.test(String(patch.contact_email).trim())) return res.status(400).json({ error: 'Email invalide' })
    if (patch.contact_email) patch.contact_email = String(patch.contact_email).trim().toLowerCase()
    patch.updated_at = new Date().toISOString()
    const { data, error } = await supabase.from('roof_leads').update(patch).eq('id', id).select('*').single()
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ roof: withPhoto(data) })
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  if (action === 'scan') {
    let result
    try {
      result = await scanZone(req.body?.zone, req.body?.min_area, req.body?.max_area)
    } catch (e) {
      return res.status(400).json({ error: e.message })
    }
    // Roofs already analysed keep their score / status in the scan results
    const known = new Map()
    const ids = result.buildings.map(b => b.osm_id)
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase.from('roof_leads').select('*').in('osm_id', ids.slice(i, i + 200))
      if (error) return res.status(500).json({ error: error.message, hint: ROOF_MIGRATION_HINT(error.message) })
      for (const row of data || []) known.set(row.osm_id, row)
    }
    return res.status(200).json({
      total: result.total,
      roofs: result.buildings.map(b => withPhoto(known.get(b.osm_id) || b))
    })
  }

  // Free details (no AI): address, parcels, owners, companies there, town hall contact
  if (action === 'free') {
    const buildings = Array.isArray(req.body?.buildings) ? req.body.buildings.slice(0, 6) : []
    if (!buildings.length) return res.status(400).json({ error: 'buildings requis' })
    return res.status(200).json({ results: await freeDetailsMany(buildings) })
  }

  // Free colour pre-sort (IGN photo pixels, no AI): tiles or not, how dark they look
  if (action === 'tint') {
    const buildings = Array.isArray(req.body?.buildings) ? req.body.buildings.slice(0, 12) : []
    if (!buildings.length) return res.status(400).json({ error: 'buildings requis' })
    try { return res.status(200).json({ results: await tintBuildings(buildings) }) }
    catch (e) { return res.status(400).json({ error: e.message }) }
  }

  // Quick AI screening, 9 roofs per call. Roofs already screened or analysed
  // are returned as stored, never re-billed.
  if (action === 'screen') {
    const buildings = Array.isArray(req.body?.buildings) ? req.body.buildings.slice(0, 9) : []
    if (!buildings.length) return res.status(400).json({ error: 'Aucun toit à trier' })
    const { data: known, error: e1 } = await supabase.from('roof_leads').select('*').in('osm_id', buildings.map(b => b.osm_id))
    if (e1) return res.status(500).json({ error: e1.message, hint: ROOF_MIGRATION_HINT(e1.message) })
    // Rows rated before solar panels were added (solar fields null) are rated again
    const done = new Map((known || []).filter(r => (r.screened_at && r.screen_solar != null) || (r.analyzed_at && r.solar != null)).map(r => [r.osm_id, r]))
    const todo = buildings.filter(b => !done.has(b.osm_id))
    let rows = []
    if (todo.length) {
      let results
      try {
        results = await screenBuildings(todo)
      } catch (e) {
        console.error('Roof screening error:', e)
        return res.status(502).json({ error: e.message })
      }
      const now = new Date().toISOString()
      const upserts = todo.map((b, k) => ({
        osm_id: b.osm_id, name: b.name || null, usage: b.usage || null, kind: b.kind === 'centrale' ? 'centrale' : 'batiment',
        area_m2: Math.round(b.area_m2), lat: b.lat, lon: b.lon, rings: b.rings,
        screen_score: results[k].screen_score, screen_lichen: results[k].screen_lichen,
        screen_solar: results[k].screen_solar, screen_solar_score: results[k].screen_solar_score, screened_at: now, updated_at: now
      }))
      const { data, error } = await supabase.from('roof_leads').upsert(upserts, { onConflict: 'osm_id' }).select('*')
      if (error) return res.status(500).json({ error: error.message, hint: ROOF_MIGRATION_HINT(error.message) })
      rows = data || []
    }
    return res.status(200).json({ roofs: [...done.values(), ...rows].map(withPhoto) })
  }

  // Free B2B qualification (cadastre owner group / company register), 12 per call
  if (action === 'qualify') {
    const buildings = Array.isArray(req.body?.buildings) ? req.body.buildings.slice(0, 12) : []
    if (!buildings.length) return res.status(400).json({ error: 'Aucun bâtiment' })
    return res.status(200).json({ results: await qualifyBuildings(buildings) })
  }

  if (action === 'analyze') {
    const building = req.body?.building
    const force = !!req.body?.force
    if (!building?.osm_id) return res.status(400).json({ error: 'Bâtiment manquant' })
    if (!force) {
      const { data: existing } = await supabase.from('roof_leads').select('*').eq('osm_id', building.osm_id).maybeSingle()
      if (existing?.analyzed_at && existing.solar != null) return res.status(200).json({ roof: withPhoto(existing), cached: true })
    }
    let analysis
    try {
      analysis = await analyzeBuilding(building)
    } catch (e) {
      console.error('Roof analysis error:', e)
      return res.status(502).json({ error: e.message })
    }
    const { data, error } = await supabase.from('roof_leads')
      .upsert({ ...analysis, updated_at: new Date().toISOString() }, { onConflict: 'osm_id' })
      .select('*').single()
    if (error) return res.status(500).json({ error: error.message, hint: ROOF_MIGRATION_HINT(error.message) })
    const owner = analysis.owners[0]?.company?.name || analysis.owners[0]?.name || analysis.occupants[0]?.name || 'propriétaire inconnu'
    await logActivity(supabase, {
      kind: 'roof_analyzed',
      summary: `Toiture analysée : ${analysis.area_m2} m² ${analysis.address ? `au ${analysis.address}` : ''} — ${owner} — saleté ${analysis.score}/10, priorité ${analysis.priority}`,
      meta: { id: data.id, osm_id: analysis.osm_id }
    })
    return res.status(200).json({ roof: withPhoto(data) })
  }

  if (action === 'contact') {
    if (!id) return res.status(400).json({ error: 'id requis' })
    const { data: roof, error: e1 } = await supabase.from('roof_leads').select('*').eq('id', id).single()
    if (e1) return res.status(500).json({ error: e1.message })
    if (roof.contact_searched_at && !req.body?.force) return res.status(200).json({ roof: withPhoto(roof), cached: true })
    let found
    try {
      found = await findContact(roof)
    } catch (e) {
      console.error('Roof contact search error:', e)
      return res.status(502).json({ error: e.message })
    }
    // Never overwrite what Nordine typed himself
    const patch = {
      website: found.website || roof.website || null,
      contact_search: found,
      contact_searched_at: found.searched_at,
      updated_at: new Date().toISOString()
    }
    if (!roof.contact_company && found.company) patch.contact_company = found.company
    if (!roof.contact_email && found.email) patch.contact_email = found.email
    if (!roof.contact_name && found.contact_name) patch.contact_name = found.contact_name
    if (!roof.contact_phone && found.phone) patch.contact_phone = found.phone
    const { data, error } = await supabase.from('roof_leads').update(patch).eq('id', id).select('*').single()
    if (error) return res.status(500).json({ error: error.message, hint: ROOF_MIGRATION_HINT(error.message) })
    await logActivity(supabase, {
      kind: 'roof_contact',
      summary: `Contact recherché pour la toiture ${roof.address || roof.osm_id} : ${found.company || '—'} — ${found.email ? `${found.email}${found.email_verified ? ' (vérifié sur le site)' : ' (à vérifier)'}` : 'aucun email trouvé'}`,
      meta: { id }
    })
    return res.status(200).json({ roof: withPhoto(data) })
  }

  // Hands qualified roofs over to Chloé's cold-email sequence.
  if (action === 'prospect') {
    if (!id) return res.status(400).json({ error: 'id requis' })
    const result = await roofToProspect(supabase, id, req.body?.offer)
    if (result.error) return res.status(400).json({ error: result.error, hint: result.hint })
    return res.status(200).json({ roof: withPhoto(result.roof) })
  }

  // Emails Nordine found himself (free research file re-imported from the
  // "Démarchage" view). Only non-empty cells overwrite what is stored.
  if (action === 'contacts-import') {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : []
    if (!rows.length) return res.status(400).json({ error: 'Fichier vide.' })
    const updated = []
    const errors = []
    for (const row of rows) {
      if (!/^[0-9a-f-]{36}$/i.test(String(row.id || ''))) continue
      const patch = {}
      const email = String(row.contact_email || '').trim().toLowerCase().replace(/^mailto:/, '')
      if (email) {
        if (!EMAIL_RE.test(email)) { errors.push(`Email invalide : ${email}`); continue }
        patch.contact_email = email
      }
      for (const k of ['contact_company', 'contact_name', 'contact_phone', 'website', 'notes']) {
        const v = String(row[k] || '').trim()
        if (v) patch[k] = v.slice(0, 2000)
      }
      if (!Object.keys(patch).length) continue
      patch.updated_at = new Date().toISOString()
      const { data, error } = await supabase.from('roof_leads').update(patch).eq('id', row.id).select('*').maybeSingle()
      if (error) errors.push(error.message)
      else if (data) updated.push(withPhoto(data))
    }
    return res.status(200).json({ updated, errors })
  }

  if (action === 'prospect-bulk') {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 200) : []
    if (!ids.length) return res.status(400).json({ error: 'Cochez au moins une toiture.' })
    const results = []
    for (const roofId of ids) {
      const r = await roofToProspect(supabase, roofId, req.body?.offer)
      results.push({ id: roofId, ok: !r.error, error: r.error, roof: r.roof ? withPhoto(r.roof) : undefined })
    }
    const sent = results.filter(r => r.ok).length
    if (sent) await logActivity(supabase, { agent: 'chloe', kind: 'admin_action', summary: `Nordine (dashboard) : ${sent} toiture(s) transmise(s) à Chloé pour un premier email` })
    return res.status(200).json({ sent, results })
  }

  return res.status(400).json({ error: 'action requise : scan, analyze, contact, prospect ou prospect-bulk' })
}

// offer: 'toiture' (roof cleaning pitch) or 'solaire' (PV panel cleaning pitch)
async function roofToProspect(supabase, id, offer = 'toiture') {
  const { data: roof, error: e1 } = await supabase.from('roof_leads').select('*').eq('id', id).single()
  if (e1) return { error: e1.message }
  if (roof.prospect_id) return { error: 'Déjà transmis à Chloé.' }
  const email = String(roof.contact_email || '').trim().toLowerCase()
  const company = String(roof.contact_company || '').trim()
  if (!EMAIL_RE.test(email)) return { error: "Pas d'email de contact." }
  if (!company) return { error: "Entreprise à démarcher non renseignée." }
  if (offer === 'solaire' && !roof.solar && !notesWantSolar(roof)) return { error: "Pas de panneaux solaires détectés sur ce bâtiment (analyse détaillée)." }

  const [{ data: existing }, { data: unsub }] = await Promise.all([
    supabase.from('prospects').select('id, status').eq('email', email).limit(1),
    supabase.from('unsubscribes').select('email').eq('email', email).limit(1)
  ])
  if (unsub?.length) return { error: 'Adresse dans les exclusions (désinscrite ou « pas intéressé »).' }
  if (existing?.length) return { error: 'Adresse déjà dans les prospects.' }

  // Nordine's note on the roof card wins: « panneaux solaires » there switches the pitch
  const solarOffer = offer === 'solaire' || notesWantSolar(roof)
  const pitch = roofPitch(roof, solarOffer)

  const { data: prospect, error: e2 } = await supabase.from('prospects').insert({
    company_name: company,
    contact_name: roof.contact_name || null,
    email,
    industry: pitch.industry,
    website: roof.website || null,
    csv_batch: pitch.csv_batch,
    status: 'pending',
    context: pitch.context
  }).select('id').single()
  if (e2) return { error: e2.message, hint: ROOF_MIGRATION_HINT(e2.message) }
  const { data: updated } = await supabase.from('roof_leads')
    .update({ prospect_id: prospect.id, prospect_offer: solarOffer ? 'solaire' : 'toiture', status: 'a_contacter', updated_at: new Date().toISOString() })
    .eq('id', id).select('*').single()
  await logActivity(supabase, { agent: 'chloe', kind: 'admin_action', summary: solarOffer
    ? `Nordine (dashboard) : panneaux solaires de ${company} (~${roof.solar_area_m2 || '?'} m², encrassement ${roof.solar_score}/10) transmis à Chloé pour un premier email à ${email}`
    : `Nordine (dashboard) : toiture de ${company} (${roof.area_m2} m², saleté ${roof.score}/10) transmise à Chloé pour un premier email à ${email}` })
  return { roof: updated || roof }
}

// ── agent-health (« État des agents » panel) ───────────────────────────────────
const { HUGO_DEFAULT_DAILY_LIMIT, FOLLOWUP_EXPIRY_DAYS, followupState } = require('../../lib/followups')
// Read only. Last success / last error / model per agent (agent_health,
// migration 014), the outage audit since the retirement of claude-sonnet-4-5
// (2026-11-30) and what Chloé and Hugo would send once re-enabled.
const OUTAGE_START = '2026-11-30T00:00:00Z'
const HUGO_PLACEHOLDER = 'nous revenons vers vous suite à notre précédent message'

// build(columns) returns a fresh filtered query; paged by 1000 (PostgREST cap).
async function pagedRows(build, columns) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(columns).range(from, from + 999)
    if (error) throw new Error(error.message)
    rows.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return rows
}

async function handleAgentHealth(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const since = String(req.query.since || OUTAGE_START)
  const safe = (p) => p.then(r => r, e => ({ error: e }))

  const [health, agents, settings, failedRows, sentRows, articles, chatLeads, activity] = await Promise.all([
    safe(supabase.from('agent_health').select('*')),
    safe(supabase.from('agents').select('slug, status, config')),
    safe(supabase.from('settings').select('*').eq('id', true).single()),
    safe(pagedRows((c) => supabase.from('outreach_emails').select(c).eq('status', 'failed').gte('sent_at', since), 'agent_slug, sequence_step, sent_at')),
    safe(pagedRows((c) => supabase.from('outreach_emails').select(c).eq('status', 'sent').gte('sent_at', since), 'id, agent_slug, sequence_step, sent_at, subject, body_html, recipient_email')),
    safe(supabase.from('blog_articles').select('slug, title, published_at, content_html').gte('published_at', since)),
    safe(supabase.from('leads').select('id, created_at, source').eq('source', 'chatbot').gte('created_at', since)),
    safe(supabase.from('agent_activity').select('agent_slug, kind, summary, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(60))
  ])

  // Emails sent since the outage that look empty, cut or generic.
  const sent = Array.isArray(sentRows) ? sentRows : []
  const suspicious = sent.filter(r => {
    const body = String(r.body_html || '')
    const text = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    return body.toLowerCase().includes(HUGO_PLACEHOLDER) || /^<p>Bonjour[^<]{0,60},?<\/p>/i.test(body.trim()) || text.length < 80
  }).map(r => ({ id: r.id, agent: r.agent_slug, step: r.sequence_step, sent_at: r.sent_at, to: r.recipient_email, subject: r.subject }))
  const byAgent = (rows) => rows.reduce((acc, r) => { acc[r.agent_slug || '?'] = (acc[r.agent_slug || '?'] || 0) + 1; return acc }, {})

  // Queue preview: what Chloé and Hugo would send if re-enabled now.
  const agentRows = agents.data || []
  const chloe = agentRows.find(a => a.slug === 'chloe') || {}
  const hugo = agentRows.find(a => a.slug === 'hugo') || {}
  const delayDays = hugo.config?.followup_delay_days ?? 4
  const queue = { chloe: {}, hugo: {} }
  try {
    const [{ count: pending }, unsub] = await Promise.all([
      supabase.from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      pagedRows((c) => supabase.from('unsubscribes').select(c), 'email')
    ])
    const unsubSet = new Set(unsub.map(u => String(u.email || '').toLowerCase()))
    queue.chloe = { pending, dailyLimit: chloe.config?.daily_limit ?? 50, note: 'Chloé suit déjà sa limite quotidienne : la file en attente ne part jamais d\'un coup.' }
    for (const [status, step] of [['contacted', 1], ['followup1_sent', 2]]) {
      const rows = await pagedRows((c) => supabase.from('prospects').select(c).eq('status', status), 'id, email, company_name, outreach_emails(sent_at, status)')
      // Read-only preview (nothing is written): every prospect waiting for this
      // relance lands in exactly one bucket, so the buckets add up to `waiting`.
      let due = 0, unsubscribed = 0, expired = 0, notDue = 0, noSend = 0, oldest = null
      const sample = []
      for (const p of rows) {
        const sends = (p.outreach_emails || []).filter(e => e.status === 'sent').map(e => Date.parse(e.sent_at)).filter(Boolean)
        if (!sends.length) { noSend++; continue }
        const last = Math.max(...sends)
        if (unsubSet.has(String(p.email || '').toLowerCase())) { unsubscribed++; continue }
        const state = followupState(last, delayDays)
        if (state === 'not_due') { notDue++; continue }
        // Scheduled more than 10 days ago: Hugo never sends it (marked expired).
        if (state === 'expired') { expired++; continue }
        due++
        if (!oldest || last < oldest) oldest = last
        if (sample.length < 25) sample.push({ company: p.company_name, email: p.email, lastSent: new Date(last).toISOString() })
      }
      queue.hugo[`relance${step}`] = { waiting: rows.length, due, notDue, sendable: due + notDue, expired, noSend, unsubscribedSkipped: unsubscribed, oldestLastSend: oldest ? new Date(oldest).toISOString() : null, sample }
    }
    const hugoLimit = hugo.config?.daily_limit ?? HUGO_DEFAULT_DAILY_LIMIT
    const totalDue = (queue.hugo.relance1?.due || 0) + (queue.hugo.relance2?.due || 0)
    queue.hugo.totalExpired = (queue.hugo.relance1?.expired || 0) + (queue.hugo.relance2?.expired || 0)
    queue.hugo.totalSendable = (queue.hugo.relance1?.sendable || 0) + (queue.hugo.relance2?.sendable || 0)
    queue.hugo.delayDays = delayDays
    queue.hugo.expiryDays = FOLLOWUP_EXPIRY_DAYS
    queue.hugo.dailyLimit = hugoLimit
    queue.hugo.totalDue = totalDue
    queue.hugo.daysToClear = Math.ceil(totalDue / Math.max(1, hugoLimit))
    // Already marked expired by Hugo (column from migration 014; null if not run yet).
    const marked = await supabase.from('prospects').select('id', { count: 'exact', head: true }).not('followup_expired_at', 'is', null)
    queue.hugo.markedExpired = marked.error ? null : marked.count
  } catch (e) {
    queue.error = e.message
  }

  return res.status(200).json({
    model: CLAUDE_MODEL,
    modelFromEnv: !!process.env.CLAUDE_MODEL,
    since,
    health: health.data || [],
    healthTableMissing: !!health.error,
    settings: settings.data || null,
    agents: agentRows.map(a => ({ slug: a.slug, status: a.status, daily_limit: a.config?.daily_limit ?? null })),
    audit: {
      failedByAgent: Array.isArray(failedRows) ? byAgent(failedRows) : { error: failedRows.error?.message },
      sentByAgent: byAgent(sent),
      suspiciousEmails: suspicious,
      articlesPublished: (articles.data || []).map(a => ({ slug: a.slug, title: a.title, published_at: a.published_at, words: String(a.content_html || '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length })),
      chatbotLeads: (chatLeads.data || []).length,
      activity: activity.data || []
    },
    queue
  })
}

// ── Oscar : onglet « Concurrents » (migration 020) ───────────────────────────────
// Lecture et décisions de Nordine : valider / rejeter un candidat, publicités
// vues dans les bibliothèques publiques, poids du score, réglages d'alerte.
const MIGRATION_020 = 'Migration 020 non exécutée dans Supabase : la veille concurrentielle d\'Oscar n\'est pas encore disponible.'
const missing020 = (error) => error && /competitor|oscar_|does not exist|schema cache/i.test(error.message || '')

// Onglet Blog — « Suggestions d'Oscar » (blogs concurrents, migration 027).
// GET : suggestions, articles par concurrent, dernière analyse.
// POST {action: 'approve'|'reject', id} : décision de Nordine (approuvé = sujet
//   ajouté à la fin du plan de Marco) ; {action: 'import'} : charge la première
//   analyse (fichier) une fois la migration exécutée.
async function handleOscarContent(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const store = require('../../lib/oscar/content-store')
  try {
    if (req.method === 'GET') return res.status(200).json(await store.overview(supabase))
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
      if (body.action === 'import') {
        const r = await store.importInitial(supabase)
        if (r.error) return res.status(400).json(r)
        await logActivity(supabase, { agent: 'oscar', kind: 'content_import', summary: `Analyse des blogs concurrents chargée : ${r.pages} pages, ${r.suggestions} suggestion(s) pour Marco${r.skipped.length ? ` (non approuvés, ignorés : ${r.skipped.join(', ')})` : ''}`, meta: r })
        return res.status(200).json(r)
      }
      if (['approve', 'reject'].includes(body.action) && body.id) {
        const r = await store.decide(supabase, String(body.id), body.action)
        return res.status(r.status || 200).json(r)
      }
      return res.status(400).json({ error: 'Action inconnue' })
    }
    return res.status(405).json({ error: 'Méthode non autorisée' })
  } catch (e) {
    if (store.missing027(e) || /Migration 027/.test(e.message)) return res.status(200).json({ migrationMissing: true, message: store.MIGRATION_027 })
    return res.status(500).json({ error: e.message })
  }
}

async function handleOscar(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const { DEFAULT_WEIGHTS, CRITERIA_LABELS, monthlyBudgetEur } = require('../../lib/oscar/config')
  const { monthSpentEur } = require('../../lib/oscar/meter')
  const now = new Date().toISOString()
  try {
    if (req.method === 'GET' && req.query.view === 'facts') {
      const { data, error } = await supabase.from('competitor_facts').select('kind, value, evidence, source_url, seen_at, status').eq('competitor_id', req.query.id).is('superseded_at', null).order('kind').limit(200)
      if (error) return res.status(500).json({ error: error.message })
      return res.status(200).json({ facts: data || [] })
    }
    if (req.method === 'GET') {
      const [comps, changes, market, agent, runs] = await Promise.all([
        supabase.from('competitors').select('id, domain, name, website, category, category_reason, status, discovery, first_seen_at, approved_at, score, score_detail, scored_at, sheet, sheet_at, ads_seen, ads_checked_at, last_seen_in_search, absent_weeks, notes').order('score', { ascending: false, nullsFirst: false }).limit(300),
        supabase.from('competitor_changes').select('*').order('detected_at', { ascending: false }).limit(200),
        supabase.from('oscar_reports').select('content, created_at').order('created_at', { ascending: false }).limit(1),
        supabase.from('agents').select('status, config').eq('slug', 'oscar').single(),
        supabase.from('oscar_runs').select('*').order('started_at', { ascending: false }).limit(20)
      ])
      if (missing020(comps.error)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_020 })
      if (comps.error) return res.status(500).json({ error: comps.error.message })
      let spent = null
      try { spent = await monthSpentEur(supabase) } catch (e) { /* table absente */ }
      const config = agent.data?.config || {}
      return res.status(200).json({
        competitors: comps.data || [], changes: changes.data || [], market: market.data?.[0] || null, runs: runs.data || [],
        status: agent.data?.status || null,
        settings: { weights: { ...DEFAULT_WEIGHTS, ...(config.weights || {}) }, defaultWeights: DEFAULT_WEIGHTS, labels: CRITERIA_LABELS, alert_high_email: config.alert_high_email !== false, weekly_digest: config.weekly_digest !== false, max_competitors: Number(config.max_competitors) || 20 },
        budget: { cap_eur: monthlyBudgetEur(), spent_eur: spent }
      })
    }
    if (req.method === 'PATCH') {
      const id = req.query.id
      if (!id) return res.status(400).json({ error: 'id requis' })
      const body = req.body || {}
      const { data: c } = await supabase.from('competitors').select('id, name, ads_seen, status').eq('id', id).single()
      if (!c) return res.status(404).json({ error: 'Concurrent introuvable' })
      const update = { updated_at: now }
      if (body.status !== undefined) {
        if (!['approuvé', 'rejeté', 'candidat'].includes(body.status)) return res.status(400).json({ error: 'statut invalide' })
        if (body.status === 'approuvé' && c.status !== 'approuvé') {
          const { count } = await supabase.from('competitors').select('id', { count: 'exact', head: true }).eq('status', 'approuvé')
          if ((count || 0) >= 20) return res.status(400).json({ error: 'Déjà 20 concurrents suivis : rejetez-en un avant d\'en approuver un autre.' })
        }
        update.status = body.status
        if (body.status === 'approuvé') update.approved_at = now
        if (body.status === 'rejeté') update.rejected_at = now
      }
      if (body.ads_seen !== undefined) {
        update.ads_seen = body.ads_seen === null ? null : !!body.ads_seen
        update.ads_checked_at = now
        if (update.ads_seen === true && c.ads_seen !== true) await supabase.from('competitor_changes').insert({ competitor_id: id, kind: 'publicite', summary: `Publicités vues par Nordine dans les bibliothèques publiques (${c.name})`, source_url: null, relevance: 'medium', reason: 'Il achète de la visibilité : vérifier sur quels mots-clés et quelles zones.', digested_at: now })
      }
      if (body.category !== undefined && ['direct', 'indirect'].includes(body.category)) update.category = body.category
      if (body.notes !== undefined) update.notes = String(body.notes).slice(0, 5000)
      const { error } = await supabase.from('competitors').update(update).eq('id', id)
      if (error) return res.status(500).json({ error: error.message })
      if (update.status) await logActivity(supabase, { agent: 'oscar', kind: 'admin_action', summary: `Concurrent ${update.status} : ${c.name}` })
      return res.status(200).json({ ok: true })
    }
    if (req.method === 'POST' && (req.body || {}).action === 'settings') {
      const body = req.body
      const { data: agent } = await supabase.from('agents').select('config').eq('slug', 'oscar').single()
      const config = { ...(agent?.config || {}) }
      if (body.weights) {
        const w = {}
        for (const k of Object.keys(DEFAULT_WEIGHTS)) { const v = Number(body.weights[k]); if (!Number.isFinite(v) || v < 0 || v > 100) return res.status(400).json({ error: `Poids invalide pour « ${CRITERIA_LABELS[k]} » (0 à 100)` }); w[k] = v }
        if (!Object.values(w).some(v => v > 0)) return res.status(400).json({ error: 'Au moins un poids doit être supérieur à 0' })
        config.weights = w
      }
      if (body.alert_high_email !== undefined) config.alert_high_email = !!body.alert_high_email
      if (body.weekly_digest !== undefined) config.weekly_digest = !!body.weekly_digest
      if (body.max_competitors !== undefined) { const m = Math.round(Number(body.max_competitors)); if (!(m >= 1 && m <= 20)) return res.status(400).json({ error: 'Nombre de candidats : de 1 à 20' }); config.max_competitors = m }
      const { error } = await supabase.from('agents').update({ config, updated_at: now }).eq('slug', 'oscar')
      if (error) return res.status(500).json({ error: error.message })
      let rescored = 0
      if (body.weights) { // recalcul immédiat depuis les faits déjà relevés (aucun appel Claude)
        const { scoreCompetitor } = require('../../lib/oscar/score')
        const { visibilityMap } = require('../../lib/oscar')
        const vis = await visibilityMap(supabase)
        const { data: comps } = await supabase.from('competitors').select('id, domain, ads_seen').eq('status', 'approuvé')
        for (const c of comps || []) {
          const { data: facts } = await supabase.from('competitor_facts').select('kind, value, evidence, meta, superseded_at').eq('competitor_id', c.id).is('superseded_at', null)
          if (!(facts || []).length) continue
          const sc = scoreCompetitor(c, facts, vis.get(c.domain), config.weights)
          await supabase.from('competitors').update({ score: sc.score, score_detail: sc.detail, scored_at: now }).eq('id', c.id)
          rescored++
        }
      }
      return res.status(200).json({ ok: true, rescored })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    if (missing020(e)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_020 })
    return res.status(500).json({ error: e.message })
  }
}

// ── tenders (onglet « Alice - Appels d'offres ») ─────────────────────────────────
const TENDER_STATUSES = ['Nouveau', 'À étudier', 'Dossier en cours', 'Répondu', 'Gagné', 'Perdu', 'Ignoré']
const TENDER_DECISIONS = ['À répondre', 'À étudier', 'Sous-traitance', 'Ignorer']

async function handleTenders(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const { view, id, action } = req.query || {}

  if (req.method === 'GET' && view === 'awards') {
    const { data, error } = await supabase.from('tender_awards').select('*').order('published_on', { ascending: false }).limit(300)
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ data })
  }
  if (req.method === 'GET' && view === 'runs') {
    const { data, error } = await supabase.from('alice_runs').select('*').order('started_at', { ascending: false }).limit(30)
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ data })
  }
  // Taille des marchés (lib/alice/size.js) : seuils dans agents.config.size d'Alice.
  const aliceSize = require('../../lib/alice/size')
  const aliceAgent = async () => (await supabase.from('agents').select('config').eq('slug', 'alice').single()).data
  if (req.method === 'GET' && view === 'size') {
    const a = await aliceAgent()
    return res.status(200).json({ thresholds: aliceSize.thresholdsOf(a?.config), defaults: aliceSize.DEFAULT_SIZE })
  }
  if (req.method === 'POST' && action === 'size') {
    let t
    try { t = req.body?.reset ? { ...aliceSize.DEFAULT_SIZE } : aliceSize.validateThresholds(req.body || {}) } catch (e) { return res.status(400).json({ error: e.message }) }
    const a = await aliceAgent()
    const { error } = await supabase.from('agents').update({ config: { ...(a?.config || {}), size: t } }).eq('slug', 'alice')
    if (error) return res.status(500).json({ error: error.message })
    await logActivity(supabase, { agent: 'alice', kind: 'admin_action', summary: `Alice : gabarit des marchés réglé (${aliceSize.fmtEur(t.min)} – ${aliceSize.fmtEur(t.max)} par lot, cœur ${aliceSize.fmtEur(t.target_min)} – ${aliceSize.fmtEur(t.target_max)}, exclusion au-delà de ${aliceSize.fmtEur(t.exclude)})` })
    return res.status(200).json({ ok: true, thresholds: t })
  }
  if (req.method === 'GET') {
    const COLS = 'id, idweb, objet, buyer, departments, deadline, url, score, decision, analysis, status, notes, draft, draft_at, correction_ids, corrected_at, cancelled, scored_at, score_error, published_on, keywords'
    let q = supabase.from('tenders').select(`${COLS}, size_raw`)
    const { decision, status, department, deadline_days } = req.query
    if (decision && TENDER_DECISIONS.includes(decision)) q = q.eq('decision', decision)
    if (status && TENDER_STATUSES.includes(status)) q = q.eq('status', status)
    if (department && /^[0-9AB]{2,3}$/i.test(department)) q = q.contains('departments', [department.toUpperCase()])
    if (deadline_days && Number(deadline_days) > 0) q = q.gte('deadline', new Date().toISOString()).lte('deadline', new Date(Date.now() + Number(deadline_days) * 86400000).toISOString())
    let { data, error } = await q.order('score', { ascending: false, nullsFirst: false }).order('deadline', { ascending: true }).limit(300)
    let sizeMissing = false
    if (error && /size_raw/.test(error.message || '')) {
      // Migration 022 pas encore exécutée : liste sans montants.
      sizeMissing = true
      let q2 = supabase.from('tenders').select(COLS)
      if (decision && TENDER_DECISIONS.includes(decision)) q2 = q2.eq('decision', decision)
      if (status && TENDER_STATUSES.includes(status)) q2 = q2.eq('status', status)
      if (department && /^[0-9AB]{2,3}$/i.test(department)) q2 = q2.contains('departments', [department.toUpperCase()])
      if (deadline_days && Number(deadline_days) > 0) q2 = q2.gte('deadline', new Date().toISOString()).lte('deadline', new Date(Date.now() + Number(deadline_days) * 86400000).toISOString())
      ;({ data, error } = await q2.order('score', { ascending: false, nullsFirst: false }).order('deadline', { ascending: true }).limit(300))
    }
    if (error) return res.status(500).json({ error: error.message })
    const thresholds = aliceSize.thresholdsOf((await aliceAgent())?.config)
    const { sizeOf } = require('../../lib/alice')
    const rows = (data || []).map(({ size_raw, ...t }) => { const z = sizeOf({ size_raw }, thresholds); return { ...t, size_class: z.size_class, size_label: aliceSize.CLASS_LABEL[z.size_class], amount_ht: z.amount_ht, amount_label: z.amount_label, size_rank: z.rank, size_lots: z.lots && z.lots.length > 1 ? z.lots : null } })
    const counts = rows.reduce((c, t) => { c[t.size_class] = (c[t.size_class] || 0) + 1; return c }, {})
    // Par défaut : tout sauf « Hors gabarit » ; size=hors pour les voir, size=inconnu, size=all.
    const wanted = req.query.size
    const filtered = wanted === 'all' ? rows : wanted === 'hors' ? rows.filter(t => t.size_class === 'hors_gabarit') : wanted === 'inconnu' ? rows.filter(t => t.size_class === 'inconnu') : wanted === 'cible' ? rows.filter(t => t.size_class === 'cible') : rows.filter(t => t.size_class !== 'hors_gabarit')
    filtered.sort((a, b) => (a.size_rank - b.size_rank) || ((b.score ?? -1) - (a.score ?? -1)))
    return res.status(200).json({ data: filtered, size_counts: counts, thresholds, size_missing: sizeMissing, statuses: TENDER_STATUSES, decisions: TENDER_DECISIONS })
  }
  if (req.method === 'PATCH') {
    if (!id) return res.status(400).json({ error: 'id requis' })
    const { status, notes } = req.body || {}
    const update = { updated_at: new Date().toISOString() }
    if (status !== undefined) {
      if (!TENDER_STATUSES.includes(status)) return res.status(400).json({ error: 'statut invalide' })
      update.status = status
    }
    if (notes !== undefined) update.notes = String(notes).slice(0, 10000)
    const { error } = await supabase.from('tenders').update(update).eq('id', id)
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ ok: true })
  }
  if (req.method === 'POST' && action === 'prepare') {
    if (!id) return res.status(400).json({ error: 'id requis' })
    const { data: tender, error } = await supabase.from('tenders').select('*').eq('id', id).single()
    if (error || !tender) return res.status(404).json({ error: 'Appel d\'offres introuvable' })
    try {
      const { prepareResponse } = require('../../lib/alice/prepare')
      const draft = await prepareResponse(tender, { supabase })
      await supabase.from('tenders').update({ draft, draft_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id)
      await logActivity(supabase, { agent: 'alice', kind: 'admin_action', summary: `Brouillon de réponse préparé pour « ${tender.objet.slice(0, 120)} » (${tender.idweb})` })
      return res.status(200).json({ draft })
    } catch (e) {
      return res.status(502).json({ error: `Brouillon impossible : ${e.message}` })
    }
  }
  return res.status(405).json({ error: 'Method not allowed' })
}

// ── Marco : workflow d'approbation (lib/marco/workflow.js, migration 016) ─────
// Les étapes rédigées par Claude (sources, brouillon, vérification) passent par
// /api/agents/tasks?agent=blog-writer ; ici la lecture et les décisions de Nordine.
const MIGRATION_016 = 'Migration 016 non exécutée dans Supabase : le workflow de Marco et la section SEO ne sont pas encore disponibles.'
const missingTable = (error) => error && /marco_drafts|seo_imports|does not exist|schema cache/i.test(error.message || '')

async function handleMarco(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const workflow = require('../../lib/marco/workflow')
  if (req.method === 'GET') {
    const [{ data, error }, { data: agent }, { data: settings }] = await Promise.all([
      supabase.from('marco_drafts').select('*').order('created_at', { ascending: false }).limit(40),
      supabase.from('agents').select('status').eq('slug', 'marco').single(),
      supabase.from('settings').select('paused_all').eq('id', true).single()
    ])
    if (missingTable(error)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_016, drafts: [] })
    if (error) return res.status(500).json({ error: error.message })
    let weekly = null
    try { weekly = await require('../../lib/marco/weekly').weeklyStatus(supabase) } catch (_) { weekly = null }
    return res.status(200).json({ drafts: data || [], marcoStatus: agent?.status || 'active', pausedAll: !!settings?.paused_all, weekly })
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const body = req.body || {}
  const now = new Date().toISOString()
  try {
    if (body.action === 'propose') {
      const out = await workflow.proposeTopic(supabase)
      return res.status(200).json(out)
    }
    if (!body.id) return res.status(400).json({ error: 'id requis' })
    const draft = await workflow.getDraft(supabase, body.id)

    if (body.action === 'update_topic') {
      if (draft.status !== 'sujet_propose') return res.status(409).json({ error: 'Le sujet ne se modifie qu\'avant son approbation' })
      const patch = {}
      for (const k of ['topic', 'target_keyword', 'service_page']) if (typeof body[k] === 'string' && body[k].trim()) patch[k] = body[k].trim().slice(0, 300)
      const { data, error } = await supabase.from('marco_drafts').update({ ...patch, updated_at: now }).eq('id', draft.id).select('*').single()
      if (error) throw new Error(error.message)
      return res.status(200).json({ draft: data })
    }
    if (body.action === 'approve_topic') {
      if (draft.status !== 'sujet_propose') return res.status(409).json({ error: 'Ce sujet n\'attend pas d\'approbation' })
      const { count: before } = await supabase.from('marco_drafts').select('id', { count: 'exact', head: true }).not('topic_approved_at', 'is', null)
      const { data, error } = await supabase.from('marco_drafts').update({ status: 'sujet_approuve', topic_approved_at: now, updated_at: now }).eq('id', draft.id).select('*').single()
      if (error) throw new Error(error.message)
      // Décision du 18/12/2026 : Marco reste en pause jusqu'à l'approbation de
      // son premier sujet. Les sujets suivants ne touchent plus à son statut.
      let reactivated = false
      const { data: agent } = await supabase.from('agents').select('status').eq('slug', 'marco').single()
      if (!before && agent?.status === 'paused') {
        await supabase.from('agents').update({ status: 'active', updated_at: now }).eq('slug', 'marco')
        reactivated = true
      }
      await logActivity(supabase, { agent: 'marco', kind: 'topic_approved', summary: `Sujet approuvé par Nordine : « ${draft.topic} »${reactivated ? ' — Marco réactivé (premier sujet approuvé)' : ''}`, meta: { draft_id: draft.id } })
      return res.status(200).json({ draft: data, reactivated })
    }
    if (body.action === 'answers') {
      if (!['questions_posees', 'reponses_donnees'].includes(draft.status)) return res.status(409).json({ error: 'Pas de questions en attente pour ce sujet' })
      const answers = Array.isArray(body.answers) ? body.answers : []
      const questions = (draft.field_questions || []).map((q, i) => ({ question: q.question, reponse: String(answers[i] || '').trim().slice(0, 2000) }))
      if (questions.some(q => !q.reponse)) return res.status(400).json({ error: 'Répondez à chaque question (« je ne sais pas » est une réponse valable)' })
      const { data, error } = await supabase.from('marco_drafts').update({ field_questions: questions, status: 'reponses_donnees', updated_at: now }).eq('id', draft.id).select('*').single()
      if (error) throw new Error(error.message)
      return res.status(200).json({ draft: data })
    }
    if (body.action === 'edit') {
      if (!['brouillon_pret', 'bloque'].includes(draft.status)) return res.status(409).json({ error: 'Aucun brouillon modifiable' })
      const next = { ...draft }
      for (const k of ['draft_title', 'draft_meta', 'draft_html']) if (typeof body[k] === 'string') next[k] = body[k]
      next.draft_html = workflow.sanitizeHtml(next.draft_html)
      next.draft_title = String(next.draft_title || '').replace(/<[^>]*>/g, '').slice(0, 200)
      next.draft_meta = String(next.draft_meta || '').replace(/<[^>]*>/g, '').slice(0, 160)
      if (next.fact_check) next.fact_check = { ...next.fact_check, modifie_apres_verification: true }
      next.blockers = workflow.codeBlockers(next)
      const { data, error } = await supabase.from('marco_drafts').update({
        draft_title: next.draft_title, draft_meta: next.draft_meta, draft_html: next.draft_html, fact_check: next.fact_check,
        blockers: next.blockers, status: next.blockers.length ? 'bloque' : 'brouillon_pret', updated_at: now
      }).eq('id', draft.id).select('*').single()
      if (error) throw new Error(error.message)
      return res.status(200).json({ draft: data })
    }
    if (body.action === 'reject') {
      if (draft.status === 'publie') return res.status(409).json({ error: 'Déjà publié' })
      const { data, error } = await supabase.from('marco_drafts').update({ status: 'rejete', updated_at: now }).eq('id', draft.id).select('*').single()
      if (error) throw new Error(error.message)
      await logActivity(supabase, { agent: 'marco', kind: 'topic_rejected', summary: `Sujet rejeté par Nordine : « ${draft.topic} »`, meta: { draft_id: draft.id } })
      return res.status(200).json({ draft: data })
    }
    if (body.action === 'unpublish') {
      try {
        return res.status(200).json(await workflow.unpublish(supabase, draft))
      } catch (e) {
        return res.status(409).json({ error: e.message })
      }
    }
    if (body.action === 'publish') {
      try {
        return res.status(200).json(await workflow.publish(supabase, draft))
      } catch (e) {
        return res.status(409).json({ error: e.message, blockers: e.blockers || null })
      }
    }
    return res.status(400).json({ error: 'action inconnue' })
  } catch (e) {
    if (missingTable(e)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_016 })
    return res.status(500).json({ error: e.message })
  }
}

// ── SEO : imports Search Console + demandes de devis + clics téléphone ───────
async function handleSeo(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const seo = require('../../lib/seo/stats')
  if (req.method === 'POST') {
    const { csv, period_label, file_name } = req.body || {}
    if (!csv || typeof csv !== 'string') return res.status(400).json({ error: 'Fichier CSV manquant' })
    if (csv.length > 2_000_000) return res.status(413).json({ error: 'Fichier trop volumineux (2 Mo maximum)' })
    let parsed
    try { parsed = seo.parseSearchConsoleCsv(csv) } catch (e) { return res.status(400).json({ error: e.message }) }
    const { data, error } = await supabase.from('seo_imports').insert({
      kind: parsed.kind, period_label: String(period_label || '').slice(0, 120) || null, file_name: String(file_name || '').slice(0, 200) || null,
      row_count: parsed.rows.length, rows: parsed.rows
    }).select('id, kind, period_label, row_count, imported_at').single()
    if (missingTable(error)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_016 })
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ imported: data })
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })

  const since30 = isoDaysAgo(30)
  const baselineIso = `${seo.BASELINE.date}T00:00:00Z`
  const latest = async (kind) => {
    const { data, error } = await supabase.from('seo_imports').select('id, kind, period_label, file_name, row_count, imported_at, rows').eq('kind', kind).order('imported_at', { ascending: false }).limit(1)
    if (error) return { error }
    return { row: (data || [])[0] || null }
  }
  const [q, p, imports, leads30, leadsSince, tel30] = await Promise.all([
    latest('requetes'), latest('pages'),
    supabase.from('seo_imports').select('id, kind, period_label, file_name, row_count, imported_at').order('imported_at', { ascending: false }).limit(20),
    supabase.from('leads').select('source, created_at').gte('created_at', since30),
    supabase.from('leads').select('id', { count: 'exact', head: true }).gte('created_at', baselineIso),
    supabase.from('page_views').select('referrer, created_at').eq('path', '/__event/tel').gte('created_at', since30)
  ])
  // Quote requests per page (consent-gated event sent by script.js), with the
  // entry page of the same visit (first real page view of the session).
  const devis30 = await supabase.from('page_views').select('referrer, session_id, created_at').eq('path', '/__event/devis').gte('created_at', since30)
  const devisByPage = {}; const devisByEntry = {}
  const sessions = [...new Set((devis30.data || []).map(d => d.session_id).filter(Boolean))].slice(0, 300)
  const entryBySession = {}
  if (sessions.length) {
    const { data: views } = await supabase.from('page_views').select('path, session_id, created_at').in('session_id', sessions).not('path', 'like', '/__event/%').order('created_at', { ascending: true })
    for (const v of views || []) if (!entryBySession[v.session_id]) entryBySession[v.session_id] = v.path
  }
  for (const d of devis30.data || []) {
    devisByPage[d.referrer || '—'] = (devisByPage[d.referrer || '—'] || 0) + 1
    const entry = entryBySession[d.session_id] || '—'
    devisByEntry[entry] = (devisByEntry[entry] || 0) + 1
  }
  const migrationMissing = missingTable(q.error) || missingTable(p.error) || missingTable(imports.error)
  const bySource = {}
  for (const l of leads30.data || []) bySource[l.source || 'autre'] = (bySource[l.source || 'autre'] || 0) + 1
  const telByPage = {}
  for (const t of tel30.data || []) telByPage[t.referrer || '—'] = (telByPage[t.referrer || '—'] || 0) + 1
  const meta = (r) => r ? { period_label: r.period_label, file_name: r.file_name, row_count: r.row_count, imported_at: r.imported_at } : null
  return res.status(200).json({
    migrationMissing, message: migrationMissing ? MIGRATION_016 : null,
    baseline: seo.BASELINE,
    queries: q.row ? { ...meta(q.row), ...seo.summarizeQueries(q.row.rows || []) } : null,
    pages: p.row ? { ...meta(p.row), ...seo.summarizePages(p.row.rows || []) } : null,
    imports: imports.data || [],
    conversions: {
      quotes30d: (leads30.data || []).length,
      quotesBySource30d: Object.entries(bySource).sort((a, b) => b[1] - a[1]),
      quotesSinceBaseline: leadsSince.count || 0,
      phoneClicks30d: (tel30.data || []).length,
      phoneClicksByPage30d: Object.entries(telByPage).sort((a, b) => b[1] - a[1]),
      quoteEvents30d: (devis30.data || []).length,
      quotesByPage30d: Object.entries(devisByPage).sort((a, b) => b[1] - a[1]),
      quotesByEntryPage30d: Object.entries(devisByEntry).sort((a, b) => b[1] - a[1]),
      consentNote: 'Les clics téléphone et les devis par page ne sont comptés que pour les visiteurs qui ont accepté la mesure d\'audience (bannière cookies) : le chiffre réel est plus élevé. Les demandes de devis viennent des formulaires et de Victoria, sans cookie.'
    }
  })
}

// Sujets restants de Marco : ceux du plan SEO (migration 017) pas encore passés
// par marco_drafts, dans l'ordre de passage ; sans la migration 017, l'ancienne
// liste des sujets en attente.
async function pendingTopicsList(supabase) {
  const remaining = await require('../../lib/marco/workflow').remainingPlanTopics(supabase)
  if (remaining) return { data: remaining.map(t => ({ id: t.id, topic: t.topic, target_keyword: t.target_keyword, status: t.status, priority: t.priority, kind: t.kind })), error: null }
  return supabase.from('blog_topics').select('id,topic,target_keyword,status').eq('status', 'pending').order('created_at', { ascending: true }).limit(500)
}

// ── Margaux : pipeline (onglet « Pipeline ») et KPI (onglet « KPI ») ─────────────
// Migration 019. Margaux ne contacte personne : ici seulement les lectures et
// les décisions de Nordine (affaires, étapes, actions faites, coûts saisis).
const MIGRATION_019 = 'Migration 019 non exécutée dans Supabase : le pipeline de Margaux n\'est pas encore disponible.'
const missing019 = (error) => error && /deals|deal_events|margaux_|channel_costs|claude_usage|revenue_targets|does not exist|schema cache/i.test(error.message || '')
const DEAL_FIELDS = ['title', 'channel', 'company_type', 'contact_name', 'contact_email', 'contact_phone', 'service', 'city', 'department', 'amount_ht', 'next_action', 'next_action_due', 'notes', 'quote_id', 'merged_into', 'lead_at', 'first_reply_at', 'quote_sent_at']

function cleanDealFields(body, M) {
  const out = {}
  for (const k of DEAL_FIELDS) {
    if (body[k] === undefined) continue
    let v = body[k] === '' ? null : body[k]
    if (k === 'channel' && !M.CHANNELS[v]) throw new Error('canal invalide')
    if (k === 'company_type' && v !== null && !M.COMPANY_TYPES.includes(v)) throw new Error('type invalide')
    if (k === 'service' && v !== null && !M.SERVICES.includes(v)) throw new Error('prestation invalide')
    if (k === 'amount_ht' && v !== null) { v = Number(String(v).replace(/\s/g, '').replace(',', '.')); if (!Number.isFinite(v) || v < 0) throw new Error('montant invalide') }
    if (k === 'next_action_due' && v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('date invalide')
    if (['lead_at', 'first_reply_at', 'quote_sent_at'].includes(k) && v !== null && isNaN(new Date(v))) throw new Error('date invalide')
    if (typeof v === 'string') v = v.slice(0, k === 'notes' ? 10000 : 300)
    out[k] = v
  }
  return out
}

async function handleMargaux(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const M = require('../../lib/margaux/constants')
  const meta = { stages: M.STAGES, lostReasons: M.LOST_REASONS, companyTypes: M.COMPANY_TYPES, channels: M.CHANNELS, manualChannels: M.MANUAL_CHANNELS, services: M.SERVICES, actionKinds: M.ACTION_KINDS }
  const { view, id } = req.query || {}
  const now = new Date().toISOString()
  try {
    if (req.method === 'GET' && view === 'kpi') {
      const { computeKpis } = require('../../lib/margaux/kpi')
      const { loadCostContext } = require('../../lib/margaux/weekly')
      const kind = req.query.period === 'month' ? 'month' : 'week'
      const offset = Math.max(-24, Math.min(0, Number(req.query.offset) || 0))
      const { targetProgress, yearView } = require('../../lib/margaux/targets')
      const [{ data: deals, error }, ctx, { data: reports }, { data: targets, error: tErr }] = await Promise.all([
        supabase.from('deals').select('channel, stage, amount_ht, lead_at, first_reply_at, quote_sent_at, signed_at, merged_into').is('merged_into', null).limit(10000),
        loadCostContext(supabase),
        supabase.from('margaux_reports').select('id, period_start, period_end, report, report_check, dry_run, model, created_at').order('created_at', { ascending: false }).limit(12),
        supabase.from('revenue_targets').select('month, target_ht').order('month').limit(240)
      ])
      if (missing019(error) || missing019(tErr)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_019 })
      if (error) return res.status(500).json({ error: error.message })
      const year = Math.max(2020, Math.min(2100, Number(req.query.year) || Number(new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 4))))
      return res.status(200).json({ kpi: computeKpis(deals || [], { kind, offset, ...ctx }), target: targetProgress(deals || [], targets || []), targets: yearView(deals || [], targets || [], year), targetYear: year, costs: ctx.costs, reports: reports || [], meta })
    }
    if (req.method === 'GET') {
      if (req.query.sync === '1') {
        const { syncDeals } = require('../../lib/margaux/sync')
        try { await syncDeals(supabase) } catch (e) { if (missing019(e)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_019, meta }); throw e }
      }
      const [{ data: deals, error }, { data: actions }, { data: quotes }, { data: agent }] = await Promise.all([
        supabase.from('deals').select('*').is('merged_into', null).order('lead_at', { ascending: false }).limit(1500),
        supabase.from('margaux_actions').select('*').eq('status', 'à faire').order('created_at', { ascending: false }).limit(500),
        supabase.from('custom_quotes').select('id, number, client, total_ht, created_at').order('created_at', { ascending: false }).limit(300),
        supabase.from('agents').select('status').eq('slug', 'margaux').single()
      ])
      if (missing019(error)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_019, meta })
      if (error) return res.status(500).json({ error: error.message })
      return res.status(200).json({ deals: deals || [], actions: actions || [], quotes: quotes || [], margauxStatus: agent?.status || null, meta })
    }
    if (req.method === 'PATCH') {
      if (!id) return res.status(400).json({ error: 'id requis' })
      const update = cleanDealFields(req.body || {}, M)
      if (update.merged_into === id) return res.status(400).json({ error: 'Une affaire ne peut pas être fusionnée avec elle-même' })
      update.updated_at = now
      const { error } = await supabase.from('deals').update(update).eq('id', id)
      if (error) return res.status(500).json({ error: error.message })
      // Lier un devis : l'affaire créée automatiquement pour ce devis devient un doublon.
      if (update.quote_id) await supabase.from('deals').update({ merged_into: id, updated_at: now }).eq('source', 'custom_quote').eq('source_id', String(update.quote_id)).neq('id', id).is('merged_into', null)
      return res.status(200).json({ ok: true })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const body = req.body || {}

    if (body.action === 'create') {
      const fields = cleanDealFields(body, M)
      if (!fields.title) return res.status(400).json({ error: 'Titre requis' })
      if (!M.MANUAL_CHANNELS.includes(fields.channel)) return res.status(400).json({ error: 'Canal de saisie manuelle invalide' })
      const { data, error } = await supabase.from('deals').insert({ ...fields, source: 'manual', source_id: null, stage: 'Nouveau', lead_at: fields.lead_at || now, stage_changed_at: now }).select('id').single()
      if (error) return res.status(missing019(error) ? 200 : 500).json({ error: missing019(error) ? MIGRATION_019 : error.message })
      await supabase.from('deal_events').insert({ deal_id: data.id, from_stage: null, to_stage: 'Nouveau', note: 'Saisie manuelle' })
      await logActivity(supabase, { agent: 'margaux', kind: 'admin_action', summary: `Affaire ajoutée à la main : « ${fields.title.slice(0, 120)} » (${M.CHANNELS[fields.channel]})` })
      return res.status(200).json({ id: data.id })
    }

    if (body.action === 'stage') {
      const { data: deal, error } = await supabase.from('deals').select('*').eq('id', body.id).single()
      if (error || !deal) return res.status(404).json({ error: 'Affaire introuvable' })
      const stage = body.stage
      if (!M.STAGES.includes(stage)) return res.status(400).json({ error: 'étape invalide' })
      if (stage === 'Perdu' && !M.LOST_REASONS.includes(body.lost_reason)) return res.status(400).json({ error: 'Motif de perte obligatoire' })
      const at = body.date && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? new Date(`${body.date}T12:00:00Z`).toISOString() : now
      const update = { stage, stage_changed_at: at, updated_at: now }
      if (M.STAGE_DATE[stage]) update[M.STAGE_DATE[stage]] = at
      if (deal.stage === 'Nouveau' && stage !== 'Nouveau' && !deal.first_reply_at) update.first_reply_at = at
      if (stage === 'Perdu') { update.lost_reason = body.lost_reason; update.lost_detail = body.lost_detail ? String(body.lost_detail).slice(0, 500) : null }
      else update.lost_reason = null
      const { error: e2 } = await supabase.from('deals').update(update).eq('id', deal.id)
      if (e2) return res.status(500).json({ error: e2.message })
      await supabase.from('deal_events').insert({ deal_id: deal.id, from_stage: deal.stage, to_stage: stage, note: stage === 'Perdu' ? `Motif : ${body.lost_reason}${body.lost_detail ? ` — ${String(body.lost_detail).slice(0, 300)}` : ''}` : null })
      return res.status(200).json({ ok: true })
    }

    if (body.action === 'action-done' || body.action === 'action-ignore') {
      const { data: act, error } = await supabase.from('margaux_actions').select('*').eq('id', body.action_id).single()
      if (error || !act) return res.status(404).json({ error: 'Action introuvable' })
      const done = body.action === 'action-done'
      await supabase.from('margaux_actions').update({ status: done ? 'fait' : 'ignoré', done_at: now }).eq('id', act.id)
      if (done) {
        const { data: deal } = await supabase.from('deals').select('id, stage, first_reply_at').eq('id', act.deal_id).single()
        if (deal && act.kind === 'lead_sans_reponse_24h' && !deal.first_reply_at) await supabase.from('deals').update({ first_reply_at: now, updated_at: now }).eq('id', deal.id)
        if (deal && act.kind === 'devis_sans_relance_5j') {
          await supabase.from('deals').update({ followed_up_at: now, ...(deal.stage === 'Devis envoyé' ? { stage: 'Relancé', stage_changed_at: now } : {}), updated_at: now }).eq('id', deal.id)
          if (deal.stage === 'Devis envoyé') await supabase.from('deal_events').insert({ deal_id: deal.id, from_stage: 'Devis envoyé', to_stage: 'Relancé', note: 'Relance faite (action de Margaux marquée comme faite)' })
        }
      }
      return res.status(200).json({ ok: true })
    }

    if (body.action === 'history') {
      const { data, error } = await supabase.from('deal_events').select('from_stage, to_stage, note, created_at').eq('deal_id', body.id).order('created_at', { ascending: true }).limit(100)
      if (error) return res.status(500).json({ error: error.message })
      return res.status(200).json({ events: data || [] })
    }

    if (body.action === 'target') {
      if (!/^\d{4}-\d{2}$/.test(String(body.month || ''))) return res.status(400).json({ error: 'mois invalide (AAAA-MM)' })
      const raw = String(body.target_ht ?? '').replace(/[\s  €]/g, '').replace(',', '.')
      if (raw === '') {
        const { error } = await supabase.from('revenue_targets').delete().eq('month', `${body.month}-01`)
        if (error) return res.status(500).json({ error: missing019(error) ? MIGRATION_019 : error.message })
        return res.status(200).json({ ok: true, removed: true })
      }
      const amount = Number(raw)
      if (!Number.isFinite(amount) || amount < 0 || amount > 100000000) return res.status(400).json({ error: 'montant invalide' })
      const { error } = await supabase.from('revenue_targets').upsert({ month: `${body.month}-01`, target_ht: amount, updated_at: now }, { onConflict: 'month' })
      if (error) return res.status(500).json({ error: missing019(error) ? MIGRATION_019 : error.message })
      await logActivity(supabase, { agent: 'margaux', kind: 'admin_action', summary: `Objectif ${body.month} : ${amount} € HT` })
      return res.status(200).json({ ok: true })
    }

    if (body.action === 'cost') {
      if (!M.CHANNELS[body.channel]) return res.status(400).json({ error: 'canal invalide' })
      if (!/^\d{4}-\d{2}$/.test(String(body.month || ''))) return res.status(400).json({ error: 'mois invalide (AAAA-MM)' })
      const amount = Number(String(body.amount_eur).replace(/\s/g, '').replace(',', '.'))
      if (!Number.isFinite(amount) || amount < 0) return res.status(400).json({ error: 'montant invalide' })
      const { error } = await supabase.from('channel_costs').upsert({ channel: body.channel, month: `${body.month}-01`, amount_eur: amount, note: body.note ? String(body.note).slice(0, 300) : null }, { onConflict: 'channel,month' })
      if (error) return res.status(500).json({ error: missing019(error) ? MIGRATION_019 : error.message })
      return res.status(200).json({ ok: true })
    }
    return res.status(400).json({ error: 'action inconnue' })
  } catch (e) {
    if (missing019(e)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_019, meta })
    return res.status(400).json({ error: e.message })
  }
}


// ── Max (Telegram) : état de la connexion et bouton « Connecter » ──────────────
// Le jeton du bot n'est jamais renvoyé : seulement « présent / absent ».
async function handleMax(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const telegram = require('../../lib/max/telegram')
  const agent = require('../../lib/max/agent')
  const base = { token_present: telegram.configured(), chat_id_set: !!telegram.allowedChat(), budget_eur: agent.budgetEur() }
  if (req.method === 'GET') {
    let webhook = null, bot = null, error = null
    if (base.token_present) {
      try {
        const [info, me] = await Promise.all([telegram.webhookInfo(), telegram.getMe()])
        webhook = { url: info.url || null, pending: info.pending_update_count || 0, last_error: info.last_error_message || null, last_error_at: info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null }
        bot = me.username ? `@${me.username}` : null
      } catch (e) { error = e.message }
    }
    let spent = null
    try { spent = Math.round((await agent.monthSpentEur(supabase)) * 100) / 100 } catch (e) { /* claude_usage absente */ }
    return res.status(200).json({ ...base, bot, webhook, error, spent_month_eur: spent })
  }
  if (req.method === 'POST' && (req.body || {}).action === 'connect') {
    if (!base.token_present) return res.status(400).json({ error: 'TELEGRAM_BOT_TOKEN absent de Vercel (Production).' })
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    if (!/^(www\.)?exadrone-enterprise\.com$/.test(host)) return res.status(400).json({ error: 'À faire depuis https://exadrone-enterprise.com/admin/ (pas depuis un aperçu).' })
    try {
      await telegram.setWebhook('https://exadrone-enterprise.com/api/telegram')
      await telegram.setCommands([
        { command: 'brief', description: 'Le point du jour' },
        { command: 'kpi', description: 'Objectif du mois et chiffres' },
        { command: 'actions', description: 'Actions commerciales à faire' },
        { command: 'alice', description: 'Appels d\'offres de la semaine' },
        { command: 'concurrents', description: 'Ce que fait la concurrence' },
        { command: 'agents', description: 'État des agents et coûts' },
        { command: 'aide', description: 'Ce que Max sait faire' }
      ])
      await logActivity(supabase, { agent: 'max', kind: 'admin_action', summary: 'Max connecté à Telegram (webhook et commandes enregistrés)' })
      return res.status(200).json({ ok: true, message: base.chat_id_set ? 'Max est connecté. Écris-lui sur Telegram.' : 'Webhook enregistré. Envoie /id au bot sur Telegram, puis crée TELEGRAM_ALLOWED_CHAT_ID dans Vercel et redéploie.' })
    } catch (e) {
      return res.status(502).json({ error: e.message })
    }
  }
  return res.status(405).json({ error: 'Method not allowed' })
}

// ── Paul (partenaires) et Rose (clients existants) : onglets « Paul » et « Rose » ──
// Chaque agent a son module lib/<agent>/admin.js : handle(req, res, supabase).
async function handleAgentAdmin(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  let mod
  try { mod = require(`../../lib/${req.query.resource}/admin`) } catch (e) { return res.status(200).json({ migrationMissing: true, message: `${req.query.resource} n'est pas encore installé sur ce déploiement.` }) }
  try { return await mod.handle(req, res, supabase) } catch (e) {
    if (mod.isMigrationError?.(e)) return res.status(200).json({ migrationMissing: true, message: mod.migrationMessage })
    return res.status(400).json({ error: e.message })
  }
}

// ── Sacha (prospection des syndics) — onglet « Sacha » ───────────────────────────
// Rien n'est envoyé à un syndic sans clic de Nordine en mode validation ; un
// email approuvé part dans le créneau du jour (lundi → jeudi, 8 h 30 – 11 h 30)
// ou du prochain jour d'envoi. Mode test (settings) : tout part vers Nordine.
const MIGRATION_021 = 'Migration 021 non exécutée dans Supabase : Sacha n\'est pas encore disponible.'
const missing021 = (error) => error && /sacha_|does not exist|schema cache/i.test(error.message || '')

async function handleSacha(req, res, supabase) {
  if (!isAdminAuthenticated(req)) return res.status(401).json({ error: 'Non autorisé' })
  const sacha = require('../../lib/sacha')
  const { WEIGHTS, CRITERIA_LABELS, SCHEDULE, monthlyBudgetEur, SENDER, fromAddress } = require('../../lib/sacha/config')
  const { getSettings } = require('../../lib/settings')
  const now = new Date().toISOString()
  try {
    if (req.method === 'GET') {
      await sacha.settleSent(supabase)
      const [{ data: drafts, error }, { data: emails }, { data: targets }, agent, auto, rates, settings, { data: runs }] = await Promise.all([
        supabase.from('sacha_emails').select('*, sacha_targets(id, name, office_commune, department, zone, copros, lots, score, network, website, email, email_status, email_why, email_source_url, facts, status)').eq('status', 'à valider').order('step', { ascending: false }).order('created_at', { ascending: true }).limit(60),
        supabase.from('sacha_emails').select('id, target_id, step, to_email, subject, status, scheduled_for, sent_at, redirected, last_event, error, auto, edited, sacha_targets(name, office_commune)').neq('status', 'à valider').order('updated_at', { ascending: false }).limit(150),
        supabase.from('sacha_targets').select('id, name, kind, office_commune, department, zone, copros, lots, by_department, nearest_base, network, score, score_detail, website, email, email_status, email_why, email_source_url, phone, phone_source_url, phone_seen_at, phone_why, call_pushed_at, status, excluded_reason, first_sent_at, followup_sent_at, replied_at, deal_id, facts, updated_at').order('network', { ascending: true, nullsFirst: true }).order('score', { ascending: false, nullsFirst: false }).limit(400),
        sacha.agentRow(supabase), sacha.autoUnlock(supabase), sacha.rates(supabase), getSettings(supabase),
        supabase.from('sacha_runs').select('cost_eur, started_at').gte('started_at', `${new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }).slice(0, 7)}-01T00:00:00+01:00`).limit(5000)
      ])
      if (missing021(error)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_021 })
      if (error) return res.status(500).json({ error: error.message })
      const counts = {}; (targets || []).forEach(t => { counts[t.status] = (counts[t.status] || 0) + 1 })
      const { callScript, SCRIPT_SOURCES } = require('../../lib/sacha/call')
      const toCall = (targets || []).filter(t => t.status === 'sans email' && t.phone).map(t => ({ id: t.id, name: t.name, office_commune: t.office_commune, department: t.department, copros: t.copros, network: t.network, score: t.score, phone: t.phone, phone_source_url: t.phone_source_url, phone_seen_at: t.phone_seen_at, phone_why: t.phone_why, website: t.website, call_pushed_at: t.call_pushed_at, deal_id: t.deal_id, script: callScript(t) }))
      return res.status(200).json({
        drafts: drafts || [], emails: emails || [], targets: targets || [], counts, to_call: toCall, script_sources: SCRIPT_SOURCES,
        agent: { status: agent.status, mode: agent.config.mode, stopped_reason: agent.config.stopped_reason || null, dns: agent.config.dns || null },
        auto, rates, test_mode: !!settings.test_mode, paused_all: !!settings.paused_all,
        budget: { spent_eur: (runs || []).reduce((x, r) => x + Number(r.cost_eur || 0), 0), cap_eur: monthlyBudgetEur() },
        weights: WEIGHTS, criteria: CRITERIA_LABELS, schedule: SCHEDULE, sender: { ...SENDER, from: fromAddress() }
      })
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const body = req.body || {}
    const settings = await getSettings(supabase)
    const agent = await sacha.agentRow(supabase)
    const mode = agent.config.mode === 'auto' ? 'auto' : 'validation'

    if (body.action === 'approve') {
      const ids = (Array.isArray(body.ids) ? body.ids : [body.id]).filter(Boolean).slice(0, 60)
      if (!ids.length) return res.status(400).json({ error: 'id requis' })
      if (ids.length === 1 && (body.subject != null || body.body != null)) {
        const { checkDraft } = require('../../lib/sacha/writer')
        const { data: e } = await supabase.from('sacha_emails').select('*, sacha_targets(*)').eq('id', ids[0]).single()
        const subject = String(body.subject ?? e.subject).trim().slice(0, 120), text = String(body.body ?? e.body_text).trim().slice(0, 3000)
        if (!subject || !text) return res.status(400).json({ error: 'objet et texte requis' })
        const edited = subject !== e.subject || text !== e.body_text
        await supabase.from('sacha_emails').update({ subject, body_text: text, edited: e.edited || edited, draft_check: edited ? checkDraft({ objet: subject, texte: text }, e.sacha_targets, { step: e.step }) : e.draft_check, updated_at: now }).eq('id', e.id)
      }
      const { data: upd, error } = await supabase.from('sacha_emails').update({ status: 'approuvé', approved_at: now, auto: false, updated_at: now }).in('id', ids).eq('status', 'à valider').select('id')
      if (missing021(error)) return res.status(200).json({ error: MIGRATION_021 })
      if (settings.paused_all || agent.status === 'paused') return res.status(200).json({ approved: (upd || []).length, scheduled: 0, message: 'Approuvé, mais Sacha est en pause : rien ne partira avant la reprise.' })
      const r = await sacha.scheduleApproved(supabase, { settings, mode, onlyIds: ids })
      await logActivity(supabase, { agent: 'sacha', kind: 'admin_action', summary: `Sacha : ${(upd || []).length} email(s) approuvé(s), ${r.scheduled} programmé(s)${settings.test_mode ? ' (mode test : vers Nordine)' : ''}` })
      return res.status(200).json({ approved: (upd || []).length, ...r, message: r.scheduled ? `${r.scheduled} email(s) programmé(s) entre 8 h 30 et 11 h 30${settings.test_mode ? ' — mode test : ils partent vers votre adresse, pas vers les syndics' : ''}.` : `Approuvé : ${r.reason || 'partira au prochain créneau d\'envoi'}.` })
    }
    if (body.action === 'reject') {
      const { data: e } = await supabase.from('sacha_emails').update({ status: 'rejeté', updated_at: now }).eq('id', body.id).eq('status', 'à valider').select('target_id, step').single()
      if (e) await supabase.from('sacha_targets').update({ status: e.step === 1 ? 'exclu' : 'terminé', excluded_reason: e.step === 1 ? 'rejeté par Nordine' : null, updated_at: now }).eq('id', e.target_id)
      return res.status(200).json({ ok: true })
    }
    if (body.action === 'rewrite') {
      const { data: e } = await supabase.from('sacha_emails').select('*, sacha_targets(*)').eq('id', body.id).eq('status', 'à valider').single()
      if (!e) return res.status(404).json({ error: 'brouillon introuvable' })
      const run = await sacha.startRun(supabase, 'admin', 'admin')
      let previous = null
      if (e.step === 2) { const { data: f } = await supabase.from('sacha_emails').select('subject, body_text').eq('target_id', e.target_id).eq('step', 1).eq('status', 'envoyé').limit(1); previous = f?.[0] ? { objet: f[0].subject, texte: f[0].body_text } : null }
      await supabase.from('sacha_emails').update({ status: 'rejeté', error: 'réécrit à la demande de Nordine', updated_at: now }).eq('id', e.id)
      try {
        const row = await sacha.draftFor(supabase, e.sacha_targets, { step: e.step, meter: run.meter, mode: 'validation', previous })
        await run.finish({ rewrite: e.id })
        return res.status(200).json({ ok: true, draft_check: row.draft_check })
      } catch (x) { await supabase.from('sacha_emails').update({ status: 'à valider', error: null }).eq('id', e.id); await run.finish({ rewrite: e.id }, x.message); return res.status(500).json({ error: x.message }) }
    }
    if (body.action === 'replied') {
      const { data: t } = await supabase.from('sacha_targets').select('*').eq('id', body.target_id).single()
      if (!t) return res.status(404).json({ error: 'cible introuvable' })
      const r = await sacha.handleReply(supabase, { email: t.email, subject: 'Réponse signalée par Nordine', snippet: body.note || '', target: t })
      await logActivity(supabase, { agent: 'sacha', kind: 'reply_received', summary: `Sacha : ${t.name} a répondu — affaire créée dans le pipeline, relance annulée` })
      return res.status(200).json({ ok: true, deal_id: r?.deal_id || null })
    }
    if (body.action === 'call_to_pipeline') {
      const { data: t } = await supabase.from('sacha_targets').select('*').eq('id', body.target_id).single()
      if (!t) return res.status(404).json({ error: 'cible introuvable' })
      if (!t.phone) return res.status(400).json({ error: 'aucun standard publié pour ce syndic' })
      if (t.deal_id) return res.status(200).json({ ok: true, deal_id: t.deal_id, already: true })
      const { callDeal } = require('../../lib/sacha/call')
      const { data: ins, error } = await supabase.from('deals').upsert(callDeal(t), { onConflict: 'source,source_id', ignoreDuplicates: true }).select('id')
      if (error) return res.status(500).json({ error: error.message })
      const dealId = ins?.[0]?.id || (await supabase.from('deals').select('id').eq('source', 'sacha').eq('source_id', t.id).limit(1)).data?.[0]?.id || null
      await supabase.from('sacha_targets').update({ deal_id: dealId, call_pushed_at: now, updated_at: now }).eq('id', t.id)
      await logActivity(supabase, { agent: 'sacha', kind: 'admin_action', summary: `Sacha : ${t.name} ajouté au pipeline, action suivante « Appeler » (${t.phone})` })
      return res.status(200).json({ ok: true, deal_id: dealId })
    }
    if (body.action === 'exclude') {
      const { data: t } = await supabase.from('sacha_targets').select('id').eq('id', body.target_id).single()
      if (!t) return res.status(404).json({ error: 'cible introuvable' })
      await sacha.cancelForTarget(supabase, t.id, 'exclu par Nordine')
      await supabase.from('sacha_targets').update({ status: 'exclu', excluded_reason: String(body.reason || 'exclu par Nordine').slice(0, 200), updated_at: now }).eq('id', t.id)
      return res.status(200).json({ ok: true })
    }
    if (body.action === 'mode') {
      const want = body.mode === 'auto' ? 'auto' : 'validation'
      if (want === 'auto') {
        const a = await sacha.autoUnlock(supabase)
        if (!a.open) return res.status(400).json({ error: a.opens_at ? `Le mode automatique s'ouvre le ${new Date(a.opens_at).toLocaleDateString('fr-FR')} (14 jours après le premier envoi réel).` : 'Le mode automatique s\'ouvre 14 jours après le premier email réellement envoyé (hors mode test).' })
      }
      await sacha.setConfig(supabase, { mode: want })
      await logActivity(supabase, { agent: 'sacha', kind: 'admin_action', summary: `Sacha passe en mode ${want === 'auto' ? 'automatique (25 emails par jour au plus, lundi → jeudi)' : 'validation'}` })
      return res.status(200).json({ ok: true, mode: want })
    }
    if (body.action === 'test_email') {
      const r = await require('../../lib/test-email').sendTestEmail('sacha')
      await logActivity(supabase, { agent: 'sacha', kind: 'admin_action', summary: `Sacha : email de test envoyé à ${r.to} depuis ${r.from}` })
      return res.status(200).json(r)
    }
    if (body.action === 'dns') {
      const { dnsCheck } = require('../../lib/sacha/deliverability')
      const r = await dnsCheck()
      await sacha.setConfig(supabase, { dns: r })
      return res.status(200).json(r)
    }
    return res.status(400).json({ error: 'action inconnue' })
  } catch (e) {
    if (missing021(e)) return res.status(200).json({ migrationMissing: true, message: MIGRATION_021 })
    return res.status(400).json({ error: e.message })
  }
}
