// Oscar — veille concurrentielle. Daily (cron 05:30 UTC = 6:30 Paris in
// winter): key pages of approved competitors, changes judged by Claude, an
// immediate email for « high » changes. Every other Monday: our 36 keyword
// searches (new / vanished competitors, visibility) — resumed the next days if
// time runs out. Weekly refresh of facts, reviews, scores and sheets.
// Models: claude-haiku-5-5 for searches, candidate sorting and change
// judgement; claude-sonnet-5-5 for facts/reviews (score) and sheets.
// Monday 8:00 Paris: one digest of everything else. No email when nothing.
// Hard monthly budget: OSCAR_MONTHLY_BUDGET_EUR (15 € by default).
const { keywordQueries, monthlyBudgetEur, CRITERIA_LABELS, SEARCH_EVERY_DAYS, SEARCH_EPOCH } = require('./config')
const { politeFetch, readSitemap, hash, resetRun } = require('./fetcher')
const { searchOnce, reviewsLookup } = require('./search')
const { discover } = require('./discover')
const { collectFacts } = require('./facts')
const { scoreCompetitor } = require('./score')
const { writeSheet, writeMarketSummary } = require('./sheet')
const { textDiff, newSitemapUrls, judgeChanges, MAX_EXCERPT } = require('./monitor')
const { Meter, BudgetReached, monthSpentEur } = require('./meter')

const parisDay = (d = new Date()) => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })
const mondayOf = (d = new Date()) => { const day = parisDay(d); const x = new Date(`${day}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10) }
// Monday that opens the current two-week search period (SEARCH_EPOCH + 14 k days).
const searchPeriodOf = (d = new Date()) => {
  const day = new Date(`${parisDay(d)}T12:00:00Z`), epoch = new Date(`${SEARCH_EPOCH}T12:00:00Z`)
  const k = Math.floor(Math.round((day - epoch) / 86400000) / SEARCH_EVERY_DAYS)
  return new Date(epoch.getTime() + k * SEARCH_EVERY_DAYS * 86400000).toISOString().slice(0, 10)
}
const isSearchDay = (d = new Date()) => parisDay(d) === searchPeriodOf(d)
const REFRESH_DAYS = 6
const SEARCH_CONCURRENCY = 4

async function getConfig(supabase) {
  const { data } = await supabase.from('agents').select('config, status').eq('slug', 'oscar').single()
  return { max: 20, alert_high_email: true, weekly_digest: true, ...(data?.config || {}) }
}

// Visibility of each domain over the latest week of searches.
async function visibilityMap(supabase) {
  const { data } = await supabase.from('competitor_serp').select('week, results').order('week', { ascending: false }).limit(80)
  const week = data?.[0]?.week
  const rows = (data || []).filter(r => r.week === week)
  const map = new Map()
  for (const r of rows) for (const d of new Set((r.results || []).map(x => x.domain))) map.set(d, (map.get(d) || 0) + 1)
  return { week, totalQueries: rows.length, get: (domain) => ({ appearances: map.get(domain) || 0, totalQueries: rows.length }) }
}

// Facts + reviews + score + sheet for one competitor. Writes only if supabase.
async function analyzeCompetitor(c, { supabase = null, meter, weights, visibility, now = new Date(), withSheet = true }) {
  const col = await collectFacts(c, { supabase, meter, now })
  if (!col.ok) return { ok: false, status: col.status }
  const facts = col.facts.slice()
  const previousAvis = supabase ? (await supabase.from('competitor_facts').select('meta').eq('competitor_id', c.id).eq('kind', 'avis').is('superseded_at', null).limit(1)).data?.[0]?.meta : null
  let avis = null
  try { avis = await reviewsLookup(c.name, c.domain, { supabase, meter }) } catch (e) { if (e instanceof BudgetReached) throw e }
  if (avis) facts.push({ kind: 'avis', value: `${String(avis.rating).replace('.', ',')}/5 (${avis.count} avis) visibles dans la recherche`, evidence: null, source_url: avis.source_url || c.website, seen_at: now.toISOString(), status: avis.status, meta: { rating: avis.rating, count: avis.count } })
  const scored = scoreCompetitor(c, facts, visibility, weights)
  const sheet = withSheet ? await writeSheet({ ...c, discovery: { ...(c.discovery || {}), appearances: visibility?.appearances } }, facts, scored, { supabase, meter }) : null
  const changes = []
  if (avis && previousAvis?.count != null && avis.count - previousAvis.count >= Math.max(10, previousAvis.count * 0.2)) {
    changes.push({ competitor_id: c.id, kind: 'avis', summary: `Avis Google : de ${previousAvis.count} à ${avis.count} en une semaine${avis.status === 'à vérifier' ? ' (à vérifier)' : ''}`, source_url: avis.source_url || c.website, relevance: 'medium', reason: 'Forte hausse des avis : il travaille sa réputation locale, à surveiller.' })
  }
  if (supabase) {
    const keptKinds = [...new Set(facts.map(f => f.kind))]
    if (keptKinds.length) await supabase.from('competitor_facts').update({ superseded_at: now.toISOString() }).eq('competitor_id', c.id).in('kind', keptKinds).is('superseded_at', null)
    if (facts.length) await supabase.from('competitor_facts').insert(facts.map(f => ({ competitor_id: c.id, ...f })))
    await supabase.from('competitors').update({ score: scored.score, score_detail: scored.detail, scored_at: now.toISOString(), facts_at: now.toISOString(), ...(sheet ? { sheet, sheet_at: now.toISOString() } : {}), updated_at: now.toISOString() }).eq('id', c.id)
    if (changes.length) await supabase.from('competitor_changes').insert(changes)
  }
  return { ok: true, facts, scored, sheet, pages: col.pages, changes }
}

// Compare freshly fetched pages with the stored ones; store the new state.
async function storePagesAndDiff(supabase, c, fetched, today) {
  const { data: stored } = await supabase.from('competitor_pages').select('*').eq('competitor_id', c.id)
  const byUrl = new Map((stored || []).map(p => [p.url, p]))
  const diffs = []
  for (const p of fetched) {
    const prev = byUrl.get(p.url)
    if (p.urlSet) {
      const fresh = prev ? newSitemapUrls(prev.url_set, p.urlSet) : null
      if (fresh && fresh.length) diffs.push({ url: p.url, kind: 'sitemap', newUrls: fresh })
    } else if (p.text) {
      const d = prev ? textDiff(prev.text_excerpt, p.text) : null
      if (d) diffs.push({ url: p.url, kind: p.kind, ...d })
    }
    const row = { competitor_id: c.id, url: p.url, kind: p.kind, last_fetched_on: today, last_status: String(p.status), updated_at: new Date().toISOString() }
    if (p.text) { row.text_excerpt = String(p.text).slice(0, MAX_EXCERPT); row.content_hash = hash(p.text) }
    if (p.urlSet) row.url_set = p.urlSet.slice(0, 3000)
    await supabase.from('competitor_pages').upsert(row, { onConflict: 'url' })
  }
  return diffs
}

// Re-reads the stored key pages (one fetch per page per day).
async function refetchPages(supabase, c, today) {
  const { data: pages } = await supabase.from('competitor_pages').select('url, kind, last_fetched_on').eq('competitor_id', c.id)
  const out = []; let skipped = 0
  for (const p of pages || []) {
    if (p.last_fetched_on === today) { skipped++; continue }
    if (p.kind === 'sitemap') {
      const sm = await readSitemap(p.url)
      out.push({ kind: 'sitemap', url: p.url, status: sm.ok ? 200 : sm.status, urlSet: sm.ok ? sm.urls.map(u => u.loc) : null })
    } else {
      const r = await politeFetch(p.url)
      out.push({ kind: p.kind, url: p.url, status: r.status, text: r.ok ? r.text : null })
      if (!r.ok) skipped++
    }
  }
  return { fetched: out.filter(p => p.text || p.urlSet || p.status), skipped, firstTime: !(pages || []).length }
}

// Searches every two weeks (resumable within the period) + discovery of new
// candidates. `week` = the Monday that opens the period.
async function weeklySearches(supabase, { meter, deadline, cfg, run, now = new Date() }) {
  const week = searchPeriodOf(now)
  const { data: done } = await supabase.from('competitor_serp').select('query, location').eq('week', week)
  const doneKeys = new Set((done || []).map(d => `${d.query}|${d.location}`))
  const todo = keywordQueries().filter(q => !doneKeys.has(`${q.query}|${q.location}`))
  let next = 0
  const worker = async () => {
    while (next < todo.length && Date.now() < deadline - 60000) {
      const q = todo[next++]
      let r
      try { r = await searchOnce(q, { supabase, meter }) } catch (e) { if (e instanceof BudgetReached) throw e; run.summary.search_errors = (run.summary.search_errors || 0) + 1; continue }
      run.searches += r.searches
      if (!r.error) await supabase.from('competitor_serp').upsert({ week, query: q.query, location: q.location, results: r.results }, { onConflict: 'week,query,location', ignoreDuplicates: true })
    }
  }
  await Promise.all(Array.from({ length: SEARCH_CONCURRENCY }, worker))
  const { data: all } = await supabase.from('competitor_serp').select('query, location, results').eq('week', week)
  const complete = (all || []).length >= keywordQueries().length
  if (!complete) return { week, complete }

  // Results of the period are complete: discovery and presence bookkeeping (once per period).
  const { data: comps } = await supabase.from('competitors').select('id, domain, name, status, category, last_seen_in_search, absent_weeks, discovery')
  const known = new Set((comps || []).map(c => c.domain))
  const domainsThisWeek = new Set((all || []).flatMap(r => (r.results || []).map(x => x.domain)))
  for (const c of (comps || []).filter(x => x.status === 'approuvé')) {
    if (c.last_seen_in_search === week || (c.discovery?.absence_checked_week === week)) continue
    if (domainsThisWeek.has(c.domain)) {
      await supabase.from('competitors').update({ last_seen_in_search: week, absent_weeks: 0 }).eq('id', c.id)
    } else {
      const absent = (c.absent_weeks || 0) + 1
      await supabase.from('competitors').update({ absent_weeks: absent, discovery: { ...(c.discovery || {}), absence_checked_week: week } }).eq('id', c.id)
      // absent_weeks counts search rounds (one every two weeks): 2 rounds = 4 weeks.
      if (absent === 2) await supabase.from('competitor_changes').insert({ competitor_id: c.id, kind: 'disparu', summary: `${c.name} n'apparaît plus dans aucune de nos 36 recherches depuis 2 passages (4 semaines)`, source_url: null, relevance: 'medium', reason: 'Place libérée sur nos mots-clés (approximation à partir de nos recherches).' })
    }
  }
  const { count: candidates } = await supabase.from('competitors').select('id', { count: 'exact', head: true }).eq('status', 'candidat')
  const room = Math.max(0, (Number(cfg.max_competitors) || 20) - (candidates || 0))
  if (room && Date.now() < deadline - 60000) {
    const found = await discover(all, { skipDomains: known, max: room, supabase, meter, deadline: deadline - 30000 })
    for (const c of found.candidates) {
      const row = { domain: c.domain, name: c.name, website: c.website, category: c.verdict, category_reason: c.reason, status: 'candidat', discovery: { appearances: c.appearances, best_position: c.best_position, avg_position: c.avg_position, seen: c.seen.map(s => ({ ...s, seen_at: week })) } }
      const { data: ins } = await supabase.from('competitors').upsert(row, { onConflict: 'domain', ignoreDuplicates: true }).select('id')
      if (ins?.length && known.size) { // the very first discovery is not « news »
        await supabase.from('competitor_changes').insert({ competitor_id: ins[0].id, kind: 'nouveau_concurrent', summary: `Nouveau ${c.verdict === 'direct' ? 'concurrent direct' : c.verdict === 'indirect' ? 'concurrent indirect' : 'site'} dans nos recherches : ${c.name} (${c.domain}), ${c.appearances} requête(s)`, source_url: c.seen[0]?.url || c.website, relevance: c.verdict === 'direct' && c.appearances >= 3 ? 'high' : 'medium', reason: c.reason })
      }
    }
    run.summary.new_candidates = found.candidates.length
  }
  return { week, complete }
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const REL = { high: 'Important', medium: 'À suivre', low: 'Mineur' }

function renderChanges(subject, intro, changes, names) {
  const rows = changes.map(ch => `<li style="margin:0 0 10px"><strong>${esc(names.get(ch.competitor_id) || 'Nouveau site')}</strong> — ${esc(ch.summary)}<br><span style="color:#475569;font-size:13px">${esc(REL[ch.relevance])} : ${esc(ch.reason)}${ch.source_url ? ` · <a href="${esc(ch.source_url)}">source</a>` : ''}</span></li>`).join('')
  return { subject, html: `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:680px;font-size:14px;color:#334155"><p>${intro}</p><ul style="padding-left:18px">${rows}</ul><p style="font-size:12px;color:#64748b">Fiches, scores et historique : console admin, onglet « Concurrents ». Oscar ne lit que des pages publiques et ne contacte personne.</p></div>` }
}

async function sendBudgetEmail(supabase, run, sendEmail, err, runId) {
  const month = parisDay().slice(0, 7)
  const { data } = await supabase.from('oscar_runs').select('id').eq('budget_email_sent', true).gte('started_at', `${month}-01T00:00:00+01:00`).limit(1)
  if (data?.length || !sendEmail) return
  await sendEmail({ subject: `Oscar — budget mensuel atteint (${err.cap} €) : veille arrêtée jusqu'au mois prochain`, html: `<p>Oscar s'est arrêté : ${err.spent.toFixed(2)} € estimés dépensés ce mois-ci sur un plafond de ${err.cap} € (variable OSCAR_MONTHLY_BUDGET_EUR).</p><p>Rien d'autre n'est fait jusqu'au 1er du mois prochain. Pour reprendre plus tôt, augmentez le plafond dans Vercel.</p>` })
  run.budget_email_sent = true
  run.emails_sent++
}

/**
 * @param {object} opts
 * @param {function} [opts.sendEmail] ({subject, html}) => Promise — Nordine only
 */
async function runDaily({ supabase, trigger = 'cron', budgetMs = 270000, sendEmail = null, now = new Date(), forceSearch = false }) {
  const deadline = Date.now() + budgetMs
  resetRun()
  const today = parisDay(now)
  const run = { trigger, kind: 'daily', pages_fetched: 0, pages_skipped: 0, searches: 0, changes_found: 0, emails_sent: 0, budget_stopped: false, budget_email_sent: false, summary: {} }
  const { data: runRow, error: runErr } = await supabase.from('oscar_runs').insert({ trigger, kind: 'daily' }).select('id').single()
  if (runErr) throw new Error(`oscar_runs : ${runErr.message}`)
  const meter = new Meter({ spentBeforeEur: await monthSpentEur(supabase, now), capEur: monthlyBudgetEur() })
  const finish = (fields = {}) => supabase.from('oscar_runs').update({ ...run, ...fields, input_tokens: meter.input, output_tokens: meter.output, cost_eur: Number(meter.runEur.toFixed(4)), finished_at: new Date().toISOString() }).eq('id', runRow.id)
  const cfg = await getConfig(supabase)
  try {
    meter.guard(0)
    const { data: approved } = await supabase.from('competitors').select('*').eq('status', 'approuvé').order('score', { ascending: false, nullsFirst: false })
    const vis = await visibilityMap(supabase)

    // 1. Key pages of each approved competitor (refresh of facts when due).
    for (const c of approved || []) {
      if (Date.now() > deadline - 90000) { run.summary.pages_unfinished = true; break }
      try {
      const refreshDue = !c.facts_at || (now - new Date(c.facts_at)) / 86400000 >= REFRESH_DAYS
      let fetched
      if (refreshDue) {
        const a = await analyzeCompetitor(c, { supabase, meter, weights: cfg.weights, visibility: vis.get(c.domain), now })
        if (!a.ok) { run.pages_skipped++; continue }
        fetched = a.pages
        run.changes_found += a.changes.length
      } else {
        const r = await refetchPages(supabase, c, today)
        fetched = r.fetched; run.pages_skipped += r.skipped
      }
      run.pages_fetched += fetched.filter(p => p.text || p.urlSet).length
      const diffs = await storePagesAndDiff(supabase, c, fetched, today)
      if (diffs.length) {
        const changes = await judgeChanges(c, diffs, { supabase, meter })
        if (changes.length) { await supabase.from('competitor_changes').insert(changes); run.changes_found += changes.length }
      }
      } catch (e) {
        if (e instanceof BudgetReached) throw e
        run.summary.errors = [...(run.summary.errors || []), `${c.domain} : ${String(e.message).slice(0, 160)}`].slice(0, 10)
      }
    }

    // 2. Every other Monday (or until the period's searches are complete): searches + discovery.
    const period = searchPeriodOf(now)
    const { count: weekDone } = await supabase.from('competitor_serp').select('id', { count: 'exact', head: true }).eq('week', period)
    if ((forceSearch || isSearchDay(now) || (weekDone || 0) > 0) && (weekDone || 0) < keywordQueries().length && Date.now() < deadline - 90000) {
      run.summary.searches = await weeklySearches(supabase, { meter, deadline, cfg, run, now })
    } else if ((weekDone || 0) >= keywordQueries().length && isSearchDay(now)) {
      run.summary.searches = { week: period, complete: true }
    }

    // 3. Market summary once a week, when every approved competitor has a sheet.
    const { data: withSheets } = await supabase.from('competitors').select('name, category, score, sheet').eq('status', 'approuvé').not('sheet', 'is', null)
    const { data: lastReport } = await supabase.from('oscar_reports').select('created_at').order('created_at', { ascending: false }).limit(1)
    const stale = !lastReport?.[0] || (now - new Date(lastReport[0].created_at)) / 86400000 >= REFRESH_DAYS
    if (stale && (withSheets || []).length && (withSheets || []).length === (approved || []).length && Date.now() < deadline - 60000) {
      const market = await writeMarketSummary(withSheets, { supabase, meter })
      if (market) await supabase.from('oscar_reports').insert({ kind: 'marché', content: market })
    }

    // 4. Immediate alert for « high » changes (one email for the run).
    if (cfg.alert_high_email !== false && sendEmail) {
      const { data: high } = await supabase.from('competitor_changes').select('*').eq('relevance', 'high').is('emailed_at', null).order('detected_at', { ascending: false }).limit(30)
      if ((high || []).length) {
        const names = new Map((await supabase.from('competitors').select('id, name')).data?.map(c => [c.id, c.name]) || [])
        await sendEmail(renderChanges(`Oscar — ${high.length} changement(s) important(s) chez les concurrents`, 'Bonjour, voici les changements jugés importants pour Exadrone, détectés ce matin sur des pages publiques :', high, names))
        await supabase.from('competitor_changes').update({ emailed_at: new Date().toISOString() }).in('id', high.map(h => h.id))
        run.emails_sent++
      }
    }
    await finish()
    return { ...run, cost_eur: meter.runEur, month_eur: meter.totalEur }
  } catch (e) {
    if (e instanceof BudgetReached) {
      run.budget_stopped = true
      try { await sendBudgetEmail(supabase, run, sendEmail, e) } catch (x) { console.error('Oscar budget email failed:', x.message) }
      await finish({ error: e.message })
      return { ...run, cost_eur: meter.runEur, month_eur: meter.totalEur, error: e.message }
    }
    await finish({ error: String(e.message).slice(0, 500) })
    throw e
  }
}

// Monday 8:00 Paris: everything not sent as an immediate alert, plus candidates waiting.
async function runDigest({ supabase, sendEmail = null, trigger = 'cron' }) {
  const cfg = await getConfig(supabase)
  const run = { trigger, kind: 'digest', emails_sent: 0, summary: {} }
  const { data: runRow } = await supabase.from('oscar_runs').insert({ trigger, kind: 'digest' }).select('id').single()
  const { data: changes } = await supabase.from('competitor_changes').select('*').is('digested_at', null).is('emailed_at', null).order('relevance').order('detected_at', { ascending: false }).limit(60)
  const { count: waiting } = await supabase.from('competitors').select('id', { count: 'exact', head: true }).eq('status', 'candidat')
  run.summary = { changes: (changes || []).length, candidates_waiting: waiting || 0 }
  if (cfg.weekly_digest !== false && sendEmail && ((changes || []).length || waiting)) {
    const names = new Map((await supabase.from('competitors').select('id, name')).data?.map(c => [c.id, c.name]) || [])
    const order = { high: 0, medium: 1, low: 2 }
    const sorted = (changes || []).sort((a, b) => order[a.relevance] - order[b.relevance])
    const mail = renderChanges(`Oscar — récapitulatif de la semaine : ${sorted.length} changement(s)${waiting ? `, ${waiting} concurrent(s) à valider` : ''}`, `Bonjour, voici la veille concurrentielle de la semaine.${waiting ? ` <strong>${waiting} concurrent(s) candidat(s)</strong> attendent votre accord dans l'onglet « Concurrents ».` : ''}`, sorted, names)
    await sendEmail(mail)
    if (sorted.length) await supabase.from('competitor_changes').update({ digested_at: new Date().toISOString() }).in('id', sorted.map(c => c.id))
    run.emails_sent = 1
  }
  if (runRow) await supabase.from('oscar_runs').update({ ...run, finished_at: new Date().toISOString() }).eq('id', runRow.id)
  return run
}

module.exports = { runDaily, runDigest, analyzeCompetitor, visibilityMap, getConfig, parisDay, mondayOf, searchPeriodOf, isSearchDay, CRITERIA_LABELS }
