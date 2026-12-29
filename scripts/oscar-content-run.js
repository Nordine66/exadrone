#!/usr/bin/env node
// Oscar — première analyse complète des blogs concurrents, SANS écriture en
// base et sans email. Résultat : lib/data/oscar-content-initial.json (URL,
// titres, dates, H1/H2, nombre de mots, mots-clés — jamais le texte des pages),
// chargé en base par le bouton « Charger l'analyse » de l'onglet Blog une fois
// la migration 027 exécutée.
//   node scripts/oscar-content-run.js [--max-per-site=300] [--budget=10]
// Pages publiques seulement, robots.txt respecté, 1 requête/seconde/site,
// agent ExadroneOscarBot (lib/oscar/fetcher.js).
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const fs = require('fs'); const path = require('path')
const C = require('../lib/oscar/content')
const { Meter } = require('../lib/oscar/meter')
const { MODELS } = require('../lib/oscar/config')

const arg = (k, d) => { const a = process.argv.find(x => x.startsWith(`--${k}=`)); return a ? a.split('=')[1] : d }
const MAX_PER_SITE = Number(arg('max-per-site', 1500))
const OUT = path.join(__dirname, '..', 'lib', 'data', 'oscar-content-initial.json')

// Les 8 concurrents notés lors du test d'Oscar (24/12/2026), un seul site SI-DRONE.
// En production, la liste vient de la table competitors (status « approuvé »).
const COMPETITORS = [
  { domain: 'si-drone.fr', name: 'SI-DRONE' },
  { domain: 'cleanalta.com', name: 'CleanAlta' },
  { domain: 'solution-drone-service.fr', name: 'Solution Drone Service' },
  { domain: 'drone-architecture.com', name: 'Drone Architecture' },
  { domain: 'fastnetdrone.fr', name: 'Fast Net Drone' },
  { domain: 'zedrone.fr', name: 'ZEdrone' },
  { domain: 'nettoyagetoituredrone.fr', name: 'Nettoyage Toiture Drone' },
  { domain: 'dronitude.fr', name: 'Dronitude' }
].map(c => ({ ...c, website: `https://${c.domain}/` }))

function planTopicsFrom017() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '017_marco_plan_seo_topics.sql'), 'utf8')
  const out = []
  for (const m of sql.matchAll(/^\('((?:[^']|'')*)', '((?:[^']|'')*)', 'pending', '(\w+)', (null|'(?:[^']|'')*')/gm)) out.push({ topic: m[1].replace(/''/g, "'"), target_keyword: m[2].replace(/''/g, "'"), kind: m[3], existing_path: m[4] === 'null' ? null : m[4].slice(1, -1) })
  return out
}
function latestGsc() {
  const dir = path.join(__dirname, '..', 'seo-data')
  const last = fs.readdirSync(dir).filter(d => d.startsWith('gsc-')).sort().pop()
  const read = (f) => { try { return C.parseGscCsv(fs.readFileSync(path.join(dir, last, f), 'utf8')) } catch (e) { return [] } }
  return { period: last, pages: read('Pages.csv'), queries: read('Requetes.csv') }
}
const eur = (n) => `${n.toFixed(2).replace('.', ',')} €`
const t0 = Date.now(); const el = () => `${Math.round((Date.now() - t0) / 1000)} s`

;(async () => {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY requise.'); process.exit(1) }
  const meter = new Meter({ spentBeforeEur: 0, capEur: Number(arg('budget', 10)) })

  // 1. Inventaire + extraction, les 8 sites en parallèle (1 requête/s par site).
  const sites = await Promise.all(COMPETITORS.map(async (c) => {
    const inv = await C.inventory(c)
    if (inv.status !== 'lisible') { console.log(`✗ ${c.name} : non lisible (${inv.reason}) [${el()}]`); return { ...c, ...inv, total: 0, articles: [], failed: [] } }
    const sorted = inv.urls.sort((a, b) => String(b.lastmod || '').localeCompare(String(a.lastmod || '')))
    const cities = sorted.filter(u => u.city_page)
    const list = sorted.filter(u => !u.city_page).slice(0, MAX_PER_SITE)
    const ex = await C.extractMany(list)
    // Pages de ville : comptées, jamais lues (URL + date du sitemap seulement).
    const cityStubs = cities.map(u => ({ url: u.url, title: null, h1: null, h2: [], published_on: null, modified_on: u.lastmod ? String(u.lastmod).slice(0, 10) : null, word_count: null, city_page: true, is_article: true, main_keyword: null, secondary_keywords: [], intent: 'locale', cluster: 'local_villes', seen_at: new Date().toISOString() }))
    console.log(`✓ ${c.name} : ${inv.urls.length} URL (${inv.source}), dont ${cities.length} pages de ville ; ${ex.articles.length} lues, ${ex.failed.length} non lues [${el()}]`)
    return { ...c, status: inv.status, source: inv.source, total: inv.urls.length, cities: cityStubs.map(a => ({ ...a, domain: c.domain })), articles: ex.articles.map(a => ({ ...a, domain: c.domain })), failed: ex.failed }
  }))

  // 2. Nos pages.
  const own = await C.ownInventory()
  const ownEx = await C.extractMany(own.urls)
  const gsc = latestGsc()
  console.log(`✓ Exadrone : ${own.urls.length} pages dans le sitemap, ${ownEx.articles.length} lues ; Search Console ${gsc.period} (${gsc.queries.length} requêtes, ${gsc.pages.length} pages) [${el()}]`)

  // 3. Mots-clés (Haiku).
  const before = meter.runEur
  const compAll = await C.classifyPages(sites.flatMap(s => s.articles), { meter })
  const ownAll = (await C.classifyPages(ownEx.articles, { meter })).map(p => ({ ...p, gsc: C.pageGsc(gsc.pages, p.url) }))
  const haikuEur = meter.runEur - before
  const compArticles = compAll.filter(a => a.is_article !== false && a.main_keyword)
  compArticles.forEach((a, i) => { a.ref = `c${i + 1}` })
  ownAll.forEach((p, i) => { p.ref = `e${i + 1}` })
  const notArticles = compAll.length - compArticles.length
  console.log(`✓ Mots-clés : ${compArticles.length} articles concurrents classés (${notArticles} pages écartées : listes, catégories, fiches service), ${ownAll.length} pages Exadrone — ${eur(haikuEur)} [${el()}]`)

  // 4-5. Écarts (Sonnet) + classement.
  const planTopics = planTopicsFrom017()
  const b2 = meter.runEur
  const gap = await C.gapAnalysis({ competitorArticles: compArticles, ownPages: ownAll, gscQueries: gsc.queries, planTopics, meter })
  const sonnetEur = meter.runEur - b2
  const ranked = C.rankSuggestions(gap.raw, { competitorArticles: compArticles, ownPages: ownAll, gscQueries: gsc.queries, planTopics })
  console.log(`✓ Écarts : ${ranked.manquants.length} manquants, ${ranked.a_renforcer.length} à renforcer, ${ranked.avantages.length} avantages, ${ranked.removed.length} retirés — ${eur(sonnetEur)} [${el()}]`)

  const strip = (a) => ({ url: a.url, title: a.title, h1: a.h1, h2: a.h2, published_on: a.published_on, modified_on: a.modified_on, word_count: a.word_count, main_keyword: a.main_keyword, secondary_keywords: a.secondary_keywords, intent: a.intent, cluster: a.cluster, is_article: a.is_article !== false, city_page: !!a.city_page, seen_at: a.seen_at })
  const result = {
    generated_at: new Date().toISOString(), models: { extraction: MODELS.light, analyse: MODELS.strong }, gsc_period: gsc.period,
    competitors: sites.map(s => ({ domain: s.domain, name: s.name, status: s.status, reason: s.reason || null, source: s.source || null, total_urls: s.total, read: s.articles.length, failed: s.failed.length, city_pages: (s.cities || []).length, articles: compAll.filter(a => a.domain === s.domain).concat(s.cities || []).map(strip) })),
    own: ownAll.map(p => ({ ...strip(p), gsc: p.gsc })),
    gap_raw: gap.raw, suggestions: { manquants: ranked.manquants, a_renforcer: ranked.a_renforcer, avantages: ranked.avantages }, removed: ranked.removed,
    cost: { eur: Number(meter.runEur.toFixed(4)), haiku_eur: Number(haikuEur.toFixed(4)), sonnet_eur: Number(sonnetEur.toFixed(4)), by_model: meter.byModel },
    duration_s: Math.round((Date.now() - t0) / 1000)
  }
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1))

  console.log('\n══ Articles par concurrent ══')
  for (const s of result.competitors) console.log(`${s.name.padEnd(26)} ${s.status === 'lisible' ? `${String(s.articles.filter(a => a.is_article && !a.city_page).length).padStart(4)} articles + ${s.city_pages} pages de ville (${s.total_urls} URL, ${s.read} lues, ${s.source})` : `non lisible — ${s.reason}`}`)
  const line = (x, i) => `${String(i + 1).padStart(2)}. [${x.score}] ${x.topic} — « ${x.target_keyword} » (${x.intent}, ${x.competitors_count} conc., effort ${x.effort}${x.our_position ? `, notre position ${x.our_position}` : ''}${x.existing_path ? `, ${x.existing_path}` : ''}) → ${x.link_page}`
  console.log('\n══ Top 10 sujets manquants ══'); ranked.manquants.slice(0, 10).forEach((x, i) => console.log(line(x, i)))
  console.log('\n══ Top 5 à renforcer ══'); ranked.a_renforcer.slice(0, 5).forEach((x, i) => console.log(`${line(x, i)}\n    faiblesse : ${x.weakness}`))
  console.log('\n══ Nos avantages ══'); ranked.avantages.slice(0, 3).forEach((x, i) => console.log(`${i + 1}. ${x.topic} (${x.existing_path}) — ${x.reason}`))
  console.log('\n══ Retirés ══'); ranked.removed.forEach(r => console.log(`- ${r.sujet} : ${r.raison}`))
  console.log(`\nCoût réel : ${eur(meter.runEur)} (Haiku ${eur(haikuEur)}, Sonnet ${eur(sonnetEur)}) · ${JSON.stringify(meter.byModel)} · durée ${el()}`)
  console.log(`Résultat : ${OUT}`)
})().catch(e => { console.error(e); process.exit(1) })
