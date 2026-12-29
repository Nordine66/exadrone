// Oscar — analyse des blogs concurrents : base de données (migration 027),
// passage mensuel et décisions de Nordine dans l'onglet Blog.
// - importInitial : charge la première analyse (lib/data/oscar-content-initial.json,
//   faite sans écriture en base le 29/12/2026) une fois la migration exécutée.
// - runContentRefresh (cron mensuel) : relit les sitemaps des concurrents
//   approuvés, lit seulement les nouveaux articles, les classe (Haiku), signale
//   à Nordine (Max) les nouveaux articles sur des thèmes importants, puis refait
//   l'analyse des écarts (Sonnet) s'il reste du temps, sinon au cron suivant.
// - decide : approuver (→ blog_topics, à la fin du plan de Marco) ou rejeter.
const fs = require('fs')
const path = require('path')
const C = require('./content')
const { resetRun } = require('./fetcher')
const { Meter, BudgetReached, monthSpentEur } = require('./meter')
const { monthlyBudgetEur } = require('./config')
const { logActivity } = require('../activity')

const INITIAL_FILE = path.join(__dirname, '..', 'data', 'oscar-content-initial.json')
const MIGRATION_027 = 'Migration 027 non exécutée : lancez supabase/migrations/027_oscar_content_gap.sql dans Supabase (SQL Editor).'
const missing027 = (error) => !!error && /content_pages|oscar_content_suggestions|oscar_suggestion_id|reference_urls/i.test(error.message || '')
const LIST_OF = { manquants: 'manquant', a_renforcer: 'renforcer', avantages: 'avantage' }
const NEW_PER_SITE = 60

// Supabase returns at most 1 000 rows per request: read by pages.
async function selectAll(build, pageSize = 1000, max = 20000) {
  const out = []
  for (let from = 0; from < max; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1)
    if (error) throw Object.assign(new Error(error.message), { supabase: error })
    out.push(...(data || []))
    if (!data || data.length < pageSize) break
  }
  return out
}

const pageRow = (p, owner, competitorId) => ({
  owner, competitor_id: competitorId || null, url: p.url, title: p.title || null, h1: p.h1 || null, h2: p.h2 || [],
  published_on: p.published_on || null, modified_on: p.modified_on || null, word_count: p.word_count ?? null,
  main_keyword: p.main_keyword || null, secondary_keywords: p.secondary_keywords || [], intent: p.intent || null, cluster: p.cluster || null,
  is_article: p.is_article !== false, city_page: !!p.city_page, gsc: p.gsc || null, seen_at: p.seen_at || new Date().toISOString(), analyzed_model: p.analyzed_model || null
})
async function upsertPages(supabase, rows) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from('content_pages').upsert(rows.slice(i, i + 200), { onConflict: 'url' })
    if (error) throw new Error(missing027(error) ? MIGRATION_027 : `content_pages : ${error.message}`)
  }
}

const sugKey = (list, s) => `${list}|${String(s.target_keyword || s.topic || '').toLowerCase()}|${s.existing_path || ''}`
// New suggestions only: a keyword already proposed (even rejected) never returns.
async function saveSuggestions(supabase, ranked, analysisAt) {
  const { data: prev, error } = await supabase.from('oscar_content_suggestions').select('list, target_keyword, topic, existing_path').limit(5000)
  if (error) throw new Error(missing027(error) ? MIGRATION_027 : error.message)
  const known = new Set((prev || []).map(p => sugKey(p.list, p)))
  const rows = []
  for (const [k, list] of Object.entries(LIST_OF)) {
    for (const s of ranked[k] || []) {
      if (known.has(sugKey(list, s))) continue
      known.add(sugKey(list, s))
      rows.push({
        list, kind: s.kind, topic: s.topic, target_keyword: s.target_keyword || null, secondary_keywords: s.secondary_keywords || [], intent: s.intent || null, cluster: s.cluster || null,
        link_page: s.link_page || null, existing_path: s.existing_path || null, effort: s.effort || null, reason: s.reason || null, weakness: s.weakness || null,
        competitor_refs: s.competitor_refs || [], competitors_count: s.competitors_count || 0, our_position: s.our_position ?? null, our_word_count: s.our_word_count ?? null,
        score: s.score ?? null, score_detail: s.score_detail || null, status: list === 'avantage' ? 'info' : 'proposé', analysis_at: analysisAt
      })
    }
  }
  if (rows.length) { const { error: e } = await supabase.from('oscar_content_suggestions').insert(rows); if (e) throw new Error(e.message) }
  return rows.length
}

async function approvedCompetitors(supabase) {
  const { data, error } = await supabase.from('competitors').select('id, domain, name, website').eq('status', 'approuvé')
  if (error) throw new Error(error.message)
  return data || []
}

/** Loads the first analysis (file) into the database. Competitors not approved in the database are skipped. */
async function importInitial(supabase) {
  if (!fs.existsSync(INITIAL_FILE)) return { error: 'Fichier de la première analyse absent.' }
  const file = JSON.parse(fs.readFileSync(INITIAL_FILE, 'utf8'))
  const approved = await approvedCompetitors(supabase)
  const byDomain = new Map(approved.map(c => [c.domain.replace(/^www\./, ''), c]))
  const skipped = []; const rows = []
  for (const s of file.competitors) {
    const c = byDomain.get(s.domain)
    if (!c) { skipped.push(s.domain); continue }
    for (const a of s.articles) rows.push(pageRow(a, 'concurrent', c.id))
  }
  for (const p of file.own) rows.push(pageRow(p, 'exadrone', null))
  await upsertPages(supabase, rows)
  // Suggestions citing a competitor that is not approved in the database lose those references.
  const keep = (refs) => (refs || []).filter(r => byDomain.has(r.domain))
  const sug = {}
  for (const k of Object.keys(LIST_OF)) sug[k] = (file.suggestions[k] || []).map(s => ({ ...s, competitor_refs: keep(s.competitor_refs), competitors_count: new Set(keep(s.competitor_refs).map(r => r.domain)).size })).filter(s => k === 'avantages' || s.kind === 'improve' || s.competitor_refs.length)
  const added = await saveSuggestions(supabase, sug, file.generated_at)
  await supabase.from('oscar_reports').insert({ kind: 'contenu', content: { at: file.generated_at, source: 'première analyse (fichier)', competitors: file.competitors.map(s => ({ domain: s.domain, name: s.name, status: s.status, reason: s.reason, articles: s.articles.filter(a => a.is_article && !a.city_page).length, city_pages: s.city_pages, source: s.source })), removed: file.removed, cost: file.cost, skipped } })
  return { pages: rows.length, suggestions: added, skipped, generated_at: file.generated_at }
}

// Everything the gap analysis needs, from the database.
async function loadForGap(supabase) {
  const comps = await approvedCompetitors(supabase)
  const domainOf = new Map(comps.map(c => [c.id, c.domain]))
  const rows = await selectAll(() => supabase.from('content_pages').select('owner, competitor_id, url, title, h1, h2, published_on, modified_on, word_count, main_keyword, secondary_keywords, intent, cluster, is_article, city_page, gsc').order('url'))
  const competitorArticles = rows.filter(r => r.owner === 'concurrent' && domainOf.has(r.competitor_id) && r.is_article && r.main_keyword).map((r, i) => ({ ...r, domain: domainOf.get(r.competitor_id), ref: `c${i + 1}` }))
  const latest = async (kind) => { const { data } = await supabase.from('seo_imports').select('rows').eq('kind', kind).order('imported_at', { ascending: false }).limit(1); return data?.[0]?.rows || [] }
  const [gscQueries, gscPages] = await Promise.all([latest('requetes'), latest('pages')])
  const ownPages = rows.filter(r => r.owner === 'exadrone').map((r, i) => ({ ...r, gsc: C.pageGsc(gscPages, r.url) || r.gsc, ref: `e${i + 1}` }))
  const { data: plan } = await supabase.from('blog_topics').select('topic, target_keyword, existing_path, status').not('priority', 'is', null).limit(500)
  const { data: previous } = await supabase.from('oscar_content_suggestions').select('topic, target_keyword, existing_path, status').limit(5000)
  return { competitorArticles, ownPages, gscQueries, planTopics: (plan || []).filter(t => t.status === 'pending'), previous: previous || [] }
}

async function runGap(supabase, { meter }) {
  const d = await loadForGap(supabase)
  if (!d.competitorArticles.length) return { skipped: 'aucun article concurrent en base' }
  const gap = await C.gapAnalysis({ ...d, meter, supabase })
  const ranked = C.rankSuggestions(gap.raw, d)
  const at = new Date().toISOString()
  const added = await saveSuggestions(supabase, ranked, at)
  await supabase.from('oscar_reports').insert({ kind: 'contenu', content: { at, source: 'analyse des écarts', articles: d.competitorArticles.length, own_pages: d.ownPages.length, proposed: { manquants: ranked.manquants.length, a_renforcer: ranked.a_renforcer.length, avantages: ranked.avantages.length }, added, removed: ranked.removed } })
  return { added, manquants: ranked.manquants.length, a_renforcer: ranked.a_renforcer.length, removed: ranked.removed.length }
}

/**
 * Monthly refresh. action 'refresh' = sitemaps + new articles (+ gap analysis
 * if time allows); action 'gap' = gap analysis only if pages changed since the
 * last one.
 */
async function runContentRefresh({ supabase, trigger = 'cron', budgetMs = 280000, gapOnly = false }) {
  const deadline = Date.now() + budgetMs
  resetRun()
  const run = { trigger, kind: gapOnly ? 'content-gap' : 'content', pages_fetched: 0, pages_skipped: 0, searches: 0, changes_found: 0, emails_sent: 0, budget_stopped: false, budget_email_sent: false, summary: {} }
  const { data: runRow, error: runErr } = await supabase.from('oscar_runs').insert({ trigger, kind: run.kind }).select('id').single()
  if (runErr) throw new Error(`oscar_runs : ${runErr.message}`)
  const meter = new Meter({ spentBeforeEur: await monthSpentEur(supabase), capEur: monthlyBudgetEur() })
  const finish = (fields = {}) => supabase.from('oscar_runs').update({ ...run, ...fields, input_tokens: meter.input, output_tokens: meter.output, cost_eur: Number(meter.runEur.toFixed(4)), finished_at: new Date().toISOString() }).eq('id', runRow.id)
  try {
    meter.guard(0)
    const { error: probe } = await supabase.from('content_pages').select('id').limit(1)
    if (probe) throw new Error(missing027(probe) ? MIGRATION_027 : probe.message)
    let needGap = false
    if (gapOnly) {
      const { data: rep } = await supabase.from('oscar_reports').select('created_at, content').eq('kind', 'contenu').order('created_at', { ascending: false }).limit(1)
      needGap = !!rep?.[0]?.content?.gap_pending
    } else {
      const comps = await approvedCompetitors(supabase)
      const known = new Set((await selectAll(() => supabase.from('content_pages').select('url').order('url'))).map(r => r.url))
      const fresh = []; const perSite = []
      let next = 0
      const worker = async () => {
        while (next < comps.length) {
          const c = comps[next++]
          if (Date.now() > deadline - 120000) { perSite.push({ domain: c.domain, status: 'temps écoulé' }); continue }
          const inv = await C.inventory(c)
          if (inv.status !== 'lisible') { perSite.push({ domain: c.domain, status: 'non lisible', reason: inv.reason }); continue }
          const newOnes = inv.urls.filter(u => !known.has(u.url))
          const cities = newOnes.filter(u => u.city_page)
          const toRead = newOnes.filter(u => !u.city_page).slice(0, NEW_PER_SITE)
          const ex = await C.extractMany(toRead, { deadline: deadline - 100000 })
          run.pages_fetched += ex.articles.length; run.pages_skipped += ex.failed.length
          fresh.push(...ex.articles.map(a => ({ ...a, competitor: c })), ...cities.map(u => ({ url: u.url, modified_on: u.lastmod ? String(u.lastmod).slice(0, 10) : null, city_page: true, intent: 'locale', cluster: 'local_villes', competitor: c })))
          perSite.push({ domain: c.domain, total: inv.urls.length, new: newOnes.length, read: ex.articles.length, city_pages: cities.length })
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker))
      // Our own pages: new ones only (Marco publishes weekly).
      const own = await C.ownInventory()
      const ownNew = own.urls.filter(u => !known.has(u.url))
      const ownEx = ownNew.length && Date.now() < deadline - 90000 ? await C.extractMany(ownNew, { deadline: deadline - 80000 }) : { articles: [] }
      const toClassify = fresh.filter(a => !a.city_page)
      const classified = await C.classifyPages([...toClassify, ...ownEx.articles], { meter, supabase })
      const compRows = classified.filter(a => a.competitor).map(a => pageRow(a, 'concurrent', a.competitor.id)).concat(fresh.filter(a => a.city_page).map(a => pageRow(a, 'concurrent', a.competitor.id)))
      const ownRows = classified.filter(a => !a.competitor).map(a => pageRow(a, 'exadrone', null))
      await upsertPages(supabase, [...compRows, ...ownRows])
      run.summary.sites = perSite; run.summary.own_new = ownRows.length

      // New competitor articles on important topics → competitor_changes + Max.
      // Only recent articles are news (an old page read for the first time is not).
      const recentEnough = (a) => !a.published_on || Date.now() - Date.parse(a.published_on) < 45 * 86400000
      const important = classified.filter(a => a.competitor && a.is_article !== false && C.IMPORTANT_CLUSTERS.has(a.cluster) && recentEnough(a))
      if (important.length && known.size) { // the very first inventory is not « news »
        const changes = important.slice(0, 30).map(a => ({ competitor_id: a.competitor.id, kind: 'nouvel_article', summary: `Nouvel article : « ${a.title || a.h1} » (${C.CLUSTERS[a.cluster]}, ${a.word_count || '?'} mots)`, source_url: a.url, relevance: a.intent === 'informationnelle' ? 'medium' : 'high', reason: `Vise « ${a.main_keyword} » (intention ${a.intent}).` }))
        await supabase.from('competitor_changes').insert(changes)
        run.changes_found = changes.length
        const byComp = important.reduce((m, a) => { m[a.competitor.name || a.competitor.domain] = (m[a.competitor.name || a.competitor.domain] || 0) + 1; return m }, {})
        await logActivity(supabase, { agent: 'oscar', kind: 'competitor_articles', summary: `${important.length} nouvel(s) article(s) concurrent(s) sur des thèmes importants : ${Object.entries(byComp).map(([n, k]) => `${n} (${k})`).join(', ')}. Ex. : « ${important[0].main_keyword} » chez ${important[0].competitor.name || important[0].competitor.domain}.`, meta: { count: important.length } })
      }
      needGap = classified.length > 0
    }
    if (needGap) {
      if (Date.now() < deadline - 150000) { run.summary.gap = await runGap(supabase, { meter }) }
      else { run.summary.gap = { pending: true }; await supabase.from('oscar_reports').insert({ kind: 'contenu', content: { at: new Date().toISOString(), gap_pending: true, source: 'passage mensuel (analyse des écarts reportée)' } }) }
    }
    await finish()
    return { ...run, cost_eur: meter.runEur, month_eur: meter.totalEur }
  } catch (e) {
    if (e instanceof BudgetReached) { run.budget_stopped = true; await finish({ error: e.message }); return { ...run, cost_eur: meter.runEur, month_eur: meter.totalEur, error: e.message } }
    await finish({ error: String(e.message).slice(0, 500) })
    throw e
  }
}

/** Nordine's decision on one suggestion. Approve = a new topic at the end of Marco's plan. */
async function decide(supabase, id, decision) {
  const { data: s, error } = await supabase.from('oscar_content_suggestions').select('*').eq('id', id).single()
  if (error || !s) return { status: 404, error: error && missing027(error) ? MIGRATION_027 : 'Suggestion introuvable' }
  if (s.status !== 'proposé') return { status: 409, error: `Déjà ${s.status}` }
  const now = new Date().toISOString()
  if (decision === 'approve' && s.kind === 'improve' && !/^\/blog\//.test(s.existing_path || '')) return { status: 400, error: `${s.existing_path} est une page de service : Marco ne modifie que les articles du blog. Cette amélioration se fait à la main (demandez-la-moi).` }
  if (decision === 'reject') {
    await supabase.from('oscar_content_suggestions').update({ status: 'rejeté', decided_at: now }).eq('id', id)
    return { ok: true }
  }
  const { data: last } = await supabase.from('blog_topics').select('priority').not('priority', 'is', null).order('priority', { ascending: false }).limit(1)
  const priority = (last?.[0]?.priority || 0) + 1
  const day = now.slice(0, 10).split('-').reverse().join('/')
  const row = {
    topic: s.topic, target_keyword: s.target_keyword, status: 'pending', kind: s.kind === 'improve' ? 'amelioration' : 'nouvel',
    existing_path: s.kind === 'improve' ? s.existing_path : null, service_page: s.link_page, priority,
    plan: `Suggestion d'Oscar (blogs concurrents), approuvée le ${day}`, oscar_suggestion_id: s.id,
    reference_urls: (s.competitor_refs || []).map(r => r.url)
  }
  const { data: topic, error: e2 } = await supabase.from('blog_topics').insert(row).select('id').single()
  if (e2) return { status: 500, error: missing027(e2) ? MIGRATION_027 : e2.message }
  await supabase.from('oscar_content_suggestions').update({ status: 'approuvé', decided_at: now, blog_topic_id: topic.id }).eq('id', id)
  await logActivity(supabase, { agent: 'oscar', kind: 'content_suggestion_approved', summary: `Sujet d'Oscar ajouté au plan de Marco (rang ${priority}) : « ${s.topic} »`, meta: { suggestion_id: id, blog_topic_id: topic.id } })
  return { ok: true, priority, blog_topic_id: topic.id }
}

/** Data of the « Suggestions d'Oscar » section and of Max's tool. */
async function overview(supabase) {
  const { data: sugs, error } = await supabase.from('oscar_content_suggestions').select('*').order('score', { ascending: false, nullsFirst: false }).limit(300)
  if (error) return missing027(error) ? { migrationMissing: true, message: MIGRATION_027, initialFile: fs.existsSync(INITIAL_FILE) } : { error: error.message }
  const comps = await approvedCompetitors(supabase)
  const pages = await selectAll(() => supabase.from('content_pages').select('competitor_id, owner, is_article, city_page, published_on, modified_on, cluster, title, url, first_seen_at').eq('owner', 'concurrent').order('url'))
  const since = Date.now() - 31 * 86400000
  const inventory = comps.map(c => {
    const mine = pages.filter(p => p.competitor_id === c.id)
    const arts = mine.filter(p => p.is_article && !p.city_page)
    const recent = arts.filter(p => p.published_on && new Date(p.published_on) >= since)
    const clusters = arts.reduce((m, p) => { m[p.cluster || 'autre'] = (m[p.cluster || 'autre'] || 0) + 1; return m }, {})
    return { id: c.id, name: c.name, domain: c.domain, articles: arts.length, city_pages: mine.filter(p => p.city_page).length, recent: recent.length, recent_titles: recent.slice(0, 3).map(p => ({ title: p.title, url: p.url })), top_clusters: Object.entries(clusters).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => ({ cluster: C.CLUSTERS[k] || k, n })) }
  })
  const { data: rep } = await supabase.from('oscar_reports').select('content, created_at').eq('kind', 'contenu').order('created_at', { ascending: false }).limit(1)
  return { suggestions: sugs || [], inventory, lastReport: rep?.[0] || null, initialFile: fs.existsSync(INITIAL_FILE), imported: pages.length > 0, clusters: C.CLUSTERS }
}

module.exports = { importInitial, runContentRefresh, decide, overview, loadForGap, saveSuggestions, MIGRATION_027, missing027, INITIAL_FILE }
