// SEO section of /admin/ (décision du 18/12/2026, étape 5.3) : parses the CSV
// exports of Google Search Console (« Requêtes » and « Pages ») and turns them
// into the figures followed against the 13/12/2026 baseline.
// Pure functions: no network, no database (used by api/admin/dashboard.js).

const { cityDemand, CITY_THRESHOLD, CITY_PERIOD_NOTE } = require('./cities')
const BRAND_RE = /exa\s*-?\s*drone/i
// Not a customer search (décision du 15/12/2026): left out of every figure.
const IGNORED_RE = /travauxpilot/i
const LOCAL_RE = /perpignan|pyr[ée]n[ée]es[\s-]*orientales|roussillon|\b66\b|paris|[îi]le[\s-]*de[\s-]*france|\bidf\b|\b(75|77|78|91|92|93|94|95)\b/i
const PRICE_RE = /prix|tarif|co[uû]t|combien/i

const SERVICE_PAGES = [
  { label: 'Nettoyage de façade', path: '/nettoyage-facade' },
  { label: 'Nettoyage de toiture', path: '/nettoyage-toiture' },
  { label: 'Nettoyage de bardage', path: '/nettoyage-bardage' },
  { label: 'Vitres en hauteur', path: '/nettoyage-vitres-hauteur' },
  { label: 'Panneaux solaires', path: '/solaire' },
  { label: 'Inspection de toiture', path: '/inspection-toiture' },
  { label: 'Cartographie', path: '/cartographie-drone' },
  { label: 'Tarifs', path: '/tarifs' },
  { label: 'Marchés publics', path: '/marches-publics' },
  { label: 'Perpignan', path: '/nettoyage-drone-perpignan' },
  { label: 'Paris', path: '/nettoyage-drone-paris' }
]

// Figures given by Nordine for the 6 months to 13/12/2026 (Search Console).
const BASELINE = {
  date: '2026-12-13',
  label: 'Search Console, 6 mois au 13/12/2026',
  totalClicks: 104,
  homepageClicks: 87,
  // 2 622 impressions / position 44 with « travauxpilot » (146 impressions,
  // position 4); the figures below leave it out, like every computed figure.
  nonBrand: { queries: 214, impressions: 2477, clicks: 0, position: 45.9, note: 'Hors « travauxpilot » (146 impressions). Avec : 2 622 impressions, position 44.' },
  brand: { query: 'exadrone', impressions: 363, position: 6 },
  pricePosition: 79,
  localQueries: 0,
  pages: {
    '/nettoyage-facade': { impressions: 99, position: 71 },
    '/nettoyage-toiture': { impressions: 1, position: 87 },
    '/tarifs': { impressions: 51, position: 76 },
    '/marches-publics': { impressions: 117, position: 7, clicks: 2 },
    '/blog/nettoyage-facade-par-drone-avantages-cout': { impressions: 855, position: 37 },
    '/blog/nettoyage-toiture-par-drone-avantages': { impressions: 624, position: 54 }
  }
}

// RFC 4180-ish CSV: quoted fields, doubled quotes, CRLF, BOM.
function parseCsv(text) {
  const rows = []
  let row = []; let field = ''; let quoted = false
  const s = String(text || '').replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++ } else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some(f => f !== '')) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some(f => f !== '')) rows.push(row)
  return rows
}

const num = (v) => {
  const n = parseFloat(String(v || '').replace('%', '').replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

// Returns { kind, rows } or throws a French message.
function parseSearchConsoleCsv(text) {
  const table = parseCsv(text)
  if (table.length < 2) throw new Error('Fichier vide ou illisible')
  const head = table[0].map(h => h.trim().toLowerCase())
  const kind = /requ[êe]te|query|queries/.test(head[0]) ? 'requetes' : /page/.test(head[0]) ? 'pages' : null
  if (!kind) throw new Error(`Export non reconnu (première colonne « ${table[0][0]} ») : importez « Requêtes.csv » ou « Pages.csv »`)
  const idx = (re) => head.findIndex(h => re.test(h))
  const iC = idx(/^clics|^clicks/); const iI = idx(/^impressions/); const iT = idx(/^ctr/); const iP = idx(/^position/)
  if (iC < 0 || iI < 0 || iP < 0) throw new Error('Colonnes attendues : Clics, Impressions, CTR, Position')
  const rows = table.slice(1).filter(r => r[0] && r[0].trim()).map(r => ({
    cle: r[0].trim(), clics: num(r[iC]), impressions: num(r[iI]), ctr: iT >= 0 ? num(r[iT]) : null, position: num(r[iP])
  }))
  if (!rows.length) throw new Error('Aucune ligne de données')
  if (rows.length > 5000) throw new Error('Plus de 5 000 lignes : exportez une période plus courte')
  return { kind, rows }
}

function aggregate(rows) {
  const impressions = rows.reduce((s, r) => s + r.impressions, 0)
  const clicks = rows.reduce((s, r) => s + r.clics, 0)
  const position = impressions ? rows.reduce((s, r) => s + r.position * r.impressions, 0) / impressions : null
  return { count: rows.length, impressions, clicks, position: position == null ? null : Math.round(position * 10) / 10 }
}

function summarizeQueries(rows) {
  const kept = rows.filter(r => !IGNORED_RE.test(r.cle))
  const brand = kept.filter(r => BRAND_RE.test(r.cle))
  const nonBrand = kept.filter(r => !BRAND_RE.test(r.cle))
  const local = nonBrand.filter(r => LOCAL_RE.test(r.cle))
  const price = nonBrand.filter(r => PRICE_RE.test(r.cle))
  const top = (list, n = 10) => [...list].sort((a, b) => b.impressions - a.impressions).slice(0, n)
  return {
    ignored: rows.length - kept.length,
    brand: { ...aggregate(brand), top: top(brand, 5) },
    nonBrand: { ...aggregate(nonBrand), top: top(nonBrand, 15) },
    local: { ...aggregate(local), top: top(local, 10) },
    price: { ...aggregate(price), top: top(price, 10) },
    cities: cityDemand(kept)
  }
}

function normPath(url) {
  let p
  try { p = new URL(url).pathname } catch { p = String(url || '') }
  return (p.replace(/\/+$/, '').replace(/\.html$/, '') || '/')
}

function summarizePages(rows) {
  const byPath = {}
  for (const r of rows) {
    const p = normPath(r.cle)
    ;(byPath[p] = byPath[p] || []).push(r)
  }
  const stat = (p) => byPath[p] ? aggregate(byPath[p]) : { count: 0, impressions: 0, clicks: 0, position: null }
  const all = aggregate(rows)
  return {
    total: all,
    homepage: stat('/'),
    services: SERVICE_PAGES.map(s => ({ ...s, ...stat(s.path), baseline: BASELINE.pages[s.path] || null })),
    blog: Object.entries(byPath).filter(([p]) => p.startsWith('/blog/'))
      .map(([path, list]) => ({ path, ...aggregate(list), baseline: BASELINE.pages[path] || null }))
      .sort((a, b) => b.impressions - a.impressions).slice(0, 10)
  }
}

module.exports = { CITY_THRESHOLD, CITY_PERIOD_NOTE, BASELINE, SERVICE_PAGES, parseCsv, parseSearchConsoleCsv, summarizeQueries, summarizePages, normPath, BRAND_RE, IGNORED_RE, LOCAL_RE, PRICE_RE }
