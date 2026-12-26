#!/usr/bin/env node
// Oscar — discovery (our 36 keyword searches, Haiku) + scoring of 8
// competitors (Sonnet) + change judgement on simulated diffs of their real
// pages (Haiku), WITHOUT any email and WITHOUT any database write.
//   node scripts/oscar-dry-run.js [--queries=36] [--score=8] [--judge=3]
// Needs ANTHROPIC_API_KEY (real web searches, measured cost). Public pages
// only, robots.txt respected, clear user agent (lib/oscar/fetcher.js).
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const { keywordQueries, usdEur, monthlyBudgetEur, MODELS, SEARCH_EVERY_DAYS } = require('../lib/oscar/config')
const { textDiff, newSitemapUrls, judgeChanges } = require('../lib/oscar/monitor')
const { searchOnce } = require('../lib/oscar/search')
const { discover } = require('../lib/oscar/discover')
const { analyzeCompetitor } = require('../lib/oscar')
const { Meter } = require('../lib/oscar/meter')

const arg = (k, d) => Number((process.argv.find(a => a.startsWith(`--${k}=`)) || `--${k}=${d}`).split('=')[1])
const nQueries = arg('queries', 36), nScore = arg('score', 8), nJudge = arg('judge', 3)
const eur = (n) => `${n.toFixed(n > 0 && n < 0.1 ? 4 : 2).replace('.', ',')} €`

;(async () => {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY requise (recherches réelles).'); process.exit(1) }
  const meter = new Meter({ spentBeforeEur: 0, capEur: 50 }) // plafond du test seulement
  const cost = () => meter.runEur

  // 1. Recherches (4 en parallèle)
  const queries = keywordQueries().slice(0, nQueries)
  const results = []; let next = 0, errors = 0
  const worker = async () => { while (next < queries.length) { const q = queries[next++]; try { results.push(await searchOnce(q, { meter })) } catch (e) { errors++ } } }
  await Promise.all([worker(), worker(), worker(), worker()])
  const searchCost = cost()
  const searchIn = meter.input, searchOut = meter.output
  console.log(`══ Recherches : ${results.length}/${queries.length} faites${errors ? `, ${errors} en échec` : ''} — ${meter.searches} recherche(s) web, ${eur(searchCost)} ══`)

  // 2. Découverte (20 candidats au plus)
  const before = cost()
  const disc = await discover(results, { max: 20, classifyLimit: 35, meter })
  const discoverCost = cost() - before
  console.log(`\n══ Candidats proposés : ${disc.candidates.length} (sur ${disc.aggregated} sites trouvés hors annuaires/médias ; ${disc.dropped.length} écartés après lecture de leur page) ══`)
  disc.candidates.forEach((c, i) => {
    console.log(`${i + 1}. ${c.name} — ${c.website} — ${c.verdict || 'à vérifier'} — ${c.appearances} requête(s) sur ${results.length}, meilleure position ${c.best_position}`)
    console.log(`   ${c.reason}`)
    console.log(`   Sources : ${c.seen.slice(0, 2).map(s => `${s.url} (« ${s.query} », ${s.location}, n°${s.position})`).join(' ; ')}`)
  })
  if (disc.dropped.length) console.log(`\nÉcartés (exemples) : ${disc.dropped.slice(0, 8).map(d => `${d.domain} (${d.reason.slice(0, 90)})`).join(' | ')}`)

  // 3. Score de 8 concurrents (directs d'abord, un seul site par marque), fiche pour le premier
  const brand = (c) => c.domain.replace(/\.[a-z]+$/, '')
  const pick = [...disc.candidates].sort((a, b) => ((b.verdict === 'direct') - (a.verdict === 'direct')) || (b.appearances - a.appearances))
    .filter((c, i, all) => all.findIndex(x => brand(x) === brand(c)) === i).slice(0, nScore)
  const scoredAll = []
  const perComp = []
  for (const [i, c] of pick.entries()) {
    const b = cost()
    const comp = { id: `test-${i}`, name: c.name, domain: c.domain, website: c.website, category: c.verdict, ads_seen: null, discovery: { appearances: c.appearances } }
    try {
      const a = await analyzeCompetitor(comp, { meter, visibility: { appearances: c.appearances, totalQueries: results.length }, withSheet: i === 0 })
      if (!a.ok) { console.log(`\n${c.name} : site non lu (${a.status})`); continue }
      scoredAll.push({ c: comp, a })
      perComp.push({ cost: cost() - b, sheet: i === 0 })
    } catch (e) { console.log(`\n${c.name} : analyse impossible (${e.message})`) }
  }
  console.log(`\n══ Scores (0-100, critères visibles) ══`)
  for (const { c, a } of scoredAll) {
    const crit = Object.values(a.scored.detail.criteria).map(x => `${x.label} ${x.value == null ? '—' : x.value}`).join(' · ')
    const v = a.facts.filter(f => f.status === 'vérifié').length
    console.log(`${a.scored.score ?? '—'}/100  ${c.name} (${c.domain}) — ${a.facts.length} fait(s) dont ${v} vérifié(s), ${a.facts.length - v} à vérifier`)
    console.log(`   ${crit}`)
  }
  const ex = scoredAll.find(x => x.a.sheet)
  if (ex) {
    const s = ex.a.sheet
    console.log(`\n══ Exemple de fiche : ${ex.c.name} ══`)
    console.log(`Canaux d'acquisition :\n${s.canaux.map(x => `- ${x}`).join('\n')}`)
    console.log(`Ce qu'ils font mieux que nous :\n${s.mieux_que_nous.map(x => `- ${x}`).join('\n')}`)
    console.log(`Ce que nous faisons mieux :\n${s.nous_mieux.map(x => `- ${x}`).join('\n')}`)
    console.log(`3 idées pour Exadrone :\n${s.idees.map((x, i) => `${i + 1}. ${x.idee} (impact ${x.impact}, effort ${x.effort})`).join('\n')}`)
    console.log(`Faits utilisés (exemples) :\n${ex.a.facts.slice(0, 6).map(f => `- [${f.kind}, ${f.status}] ${f.value} — ${f.source_url} — vu le ${f.seen_at.slice(0, 10)}`).join('\n')}`)
  }

  // 4. Jugement des changements (Haiku) sur des différences SIMULÉES à partir
  // des vraies pages lues : la « version précédente » est la page privée de
  // son dernier tiers, et le sitemap privé de ses 5 dernières adresses.
  const judgeCosts = []
  console.log(`\n══ Test du jugement des changements (${MODELS.light}, changements simulés, rien n'est enregistré) ══`)
  for (const { c, a } of scoredAll.slice(0, nJudge)) {
    const diffs = []
    for (const p of a.pages || []) {
      if (p.text) {
        const lines = String(p.text).split('\n')
        const d = textDiff(lines.slice(0, Math.ceil(lines.length * 2 / 3)).join('\n'), p.text)
        if (d && diffs.filter(x => !x.newUrls).length < 2) diffs.push({ url: p.url, kind: p.kind, ...d })
      } else if (p.urlSet && p.urlSet.length > 5) {
        const fresh = newSitemapUrls(p.urlSet.slice(0, -5), p.urlSet)
        if (fresh?.length) diffs.push({ url: p.url, kind: 'sitemap', newUrls: fresh })
      }
    }
    if (!diffs.length) { console.log(`${c.name} : rien à simuler`); continue }
    const b = cost()
    try {
      const ch = await judgeChanges(c, diffs, { meter })
      judgeCosts.push(cost() - b)
      console.log(`${c.name} : ${diffs.length} différence(s) simulée(s) → ${ch.length} changement(s) retenu(s), ${eur(cost() - b)}`)
      ch.slice(0, 3).forEach(x => console.log(`   [${x.relevance}] ${x.kind} — ${x.summary} — ${x.reason}`))
    } catch (e) { console.log(`${c.name} : jugement impossible (${e.message})`) }
  }

  // 5. Coût mesuré et estimation mensuelle
  const perSearch = results.length ? searchCost / results.length : 0
  const withSheet = perComp.find(p => p.sheet)?.cost || 0
  const without = perComp.filter(p => !p.sheet)
  const perAnalysisNoSheet = without.length ? without.reduce((s, p) => s + p.cost, 0) / without.length : withSheet
  const sheetOnly = Math.max(0, withSheet - perAnalysisNoSheet)
  const perAnalysis = perAnalysisNoSheet + sheetOnly
  const perClassify = disc.candidates.length + disc.dropped.length ? discoverCost / (disc.candidates.length + disc.dropped.length) : 0
  const judge = judgeCosts.length ? judgeCosts.reduce((x, y) => x + y, 0) / judgeCosts.length : 0
  // Hypothèses (non mesurées) : 30,4 jours par mois ; un passage de recherche
  // tous les 14 jours (2,17 par mois) avec 5 nouveaux sites à classer ; analyse
  // hebdomadaire de chaque concurrent avec sa fiche (4,33 par mois) et une
  // synthèse marché par semaine (coût ≈ une fiche) ; un jour sur cinq une page
  // change chez chaque concurrent (un jugement Haiku, coût mesuré ci-dessus).
  const rounds = 30.4 / SEARCH_EVERY_DAYS
  const parts = (n) => ({ recherches: rounds * (36 * perSearch + 5 * perClassify), analyses: 4.33 * (n * perAnalysis + sheetOnly), changements: 30.4 * n * 0.2 * judge })
  const month = (n) => Object.values(parts(n)).reduce((x, y) => x + y, 0)
  console.log(`\n══ Coût ══`)
  console.log(`Mesuré sur ce test : ${eur(cost())} (${meter.searches} recherches web, ${meter.input} tokens entrée / ${meter.output} sortie)`)
  for (const [m, u] of Object.entries(meter.byModel)) console.log(`   ${m} : ${u.calls} appel(s), ${u.input} tokens entrée / ${u.output} sortie`)
  console.log(`Par recherche : ${eur(perSearch)} · par site classé : ${eur(perClassify)} · par analyse hebdo d'un concurrent (pages, avis, score) : ${eur(perAnalysisNoSheet)} + fiche ${eur(sheetOnly)} · par jugement de changements : ${eur(judge)}`)
  for (const n of [5, 8, 20]) { const p = parts(n); console.log(`Estimation mensuelle avec ${n} concurrents : ≈ ${eur(month(n))} (recherches ${eur(p.recherches)}, analyses et fiches ${eur(p.analyses)}, changements ${eur(p.changements)})`) }
  console.log(`Plafond OSCAR_MONTHLY_BUDGET_EUR = ${monthlyBudgetEur()} €`)
  console.log('\nAucun email envoyé, aucune écriture en base.')
})().catch(e => { console.error(e.message); process.exit(1) })
