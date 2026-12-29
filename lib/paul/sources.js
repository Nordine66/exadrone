// Paul — public open data only.
// 1. API Recherche d'entreprises (recherche-entreprises.api.gouv.fr, SIRENE) :
//    sociétés actives d'un code NAF dans un département, employeuses ; adresse
//    de l'établissement, effectif, nature juridique, diffusion et opposition à
//    la prospection. Entrepreneurs individuels, diffusion partielle et opposition
//    = exclus (jamais de particulier).
// 2. Liste des entreprises RGE (ADEME / France Rénov', data.ademe.fr) :
//    installateurs qualifiés « Panneaux solaires photovoltaïques » par
//    département, avec le site internet qu'ils ont déclaré.
// Every fact keeps its source URL and the date it was read. Les noms des
// dirigeants (personnes physiques) ne sont jamais lus ni stockés.
const { ACTIVITIES, ZONES, zoneOfDepartment, EMPLOYER_RANGES, SIZE, RGE, EXCLUDED_SIRENS } = require('./config')

const SIRENE = 'https://recherche-entreprises.api.gouv.fr/search'
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function getJson(url, { timeoutMs = 30000, tries = 3 } = {}) {
  for (let i = 0; i < tries; i++) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'ExadronePaul/1.0 (+https://exadrone-enterprise.com)' }, signal: ctrl.signal })
      if (r.status === 429 || r.status >= 500) { await sleep(1500 * (i + 1)); continue }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return await r.json()
    } catch (e) { if (i === tries - 1) throw e; await sleep(1000 * (i + 1)) } finally { clearTimeout(t) }
  }
  throw new Error('trop de tentatives')
}

// « X (X) » → « X » (SIRENE appends the acronym even when it equals the name).
const cleanName = (n) => { const m = String(n || '').match(/^(.*?)\s*\(([^)]+)\)$/); return m && m[1].trim().toUpperCase() === m[2].trim().toUpperCase() ? m[1].trim() : String(n || '').trim() }

// A drone company is a competitor, not a partner.
const COMPETITOR = /\bdrones?\b|aérien|aerien|\buav\b|télépilot|telepilot/i

// SIRENE result → company facts (no people: dirigeants are ignored).
function fromSirene(r, dep = null) {
  const etabs = (r.matching_etablissements || []).filter(e => e.etat_administratif !== 'F')
  const local = (dep && etabs.find(e => String(e.code_postal || '').startsWith(dep))) || etabs[0] || null
  const s = r.siege || {}
  const place = local || s
  return {
    siren: r.siren, siret: place.siret || s.siret || null,
    name: cleanName(r.nom_complet || r.nom_raison_sociale), nature_juridique: r.nature_juridique, naf: r.activite_principale,
    categorie: r.categorie_entreprise || null, effectif: r.tranche_effectif_salarie || 'NN',
    actif: r.etat_administratif === 'A', diffusion: r.statut_diffusion, opposition: !!r.opposition_diffusion_commerciale,
    entrepreneur_individuel: !!r.complements?.est_entrepreneur_individuel || String(r.nature_juridique) === '1000',
    rge: !!r.complements?.est_rge,
    office: { adresse: place.adresse || null, code_postal: place.code_postal || null, commune: place.libelle_commune || null, lat: Number(place.latitude) || null, lng: Number(place.longitude) || null },
    source_url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${r.siren}`
  }
}

// Why a company must not be contacted (null = OK).
function exclusionReason(s) {
  if (!s) return 'introuvable dans SIRENE'
  if (!s.actif) return 'entreprise fermée'
  if (EXCLUDED_SIRENS[s.siren]) return `${EXCLUDED_SIRENS[s.siren]} : exclu`
  if (s.entrepreneur_individuel) return 'entrepreneur individuel (personne physique) : exclu'
  if (s.diffusion && s.diffusion !== 'O') return 'diffusion partielle dans SIRENE : exclu'
  if (s.opposition) return 'opposition à la prospection commerciale (SIRENE) : exclu'
  // Sociétés commerciales seulement (SARL, SAS, SA…) : ni association, ni syndicat de copropriété, ni organisme public.
  if (!String(s.nature_juridique || '').startsWith('5')) return `pas une société commerciale (catégorie juridique ${s.nature_juridique || 'inconnue'}) : exclu`
  if (COMPETITOR.test(s.name || '')) return 'nettoyage ou travaux par drone : concurrent, pas un partenaire'
  return null
}

// One page of SIRENE companies of an activity in a department.
function sireneQuery(activity, dep, page = 1) {
  const q = new URLSearchParams({
    activite_principale: ACTIVITIES[activity].naf.join(','), departement: dep, etat_administratif: 'A',
    tranche_effectif_salarie: EMPLOYER_RANGES.join(','), per_page: '25', page: String(page)
  })
  return `${SIRENE}?${q}`
}

async function sireneByActivity(activity, dep, { pages = 2 } = {}) {
  const out = []
  for (let p = 1; p <= pages; p++) {
    const url = sireneQuery(activity, dep, p)
    const d = await getJson(url)
    for (const r of d.results || []) out.push({ ...fromSirene(r, dep), activity, department: dep, list_url: url })
    if (!d.total_pages || p >= d.total_pages) break
    await sleep(160) // 7 requêtes/s au plus
  }
  return out
}

// SIRENE details of one company by SIREN; null if not found.
async function sireneLookup(siren, dep = null) {
  const d = await getJson(`${SIRENE}?q=${siren}&page=1&per_page=1`, { timeoutMs: 20000 })
  const r = (d.results || []).find(x => x.siren === siren)
  return r ? fromSirene(r, dep) : null
}

// ── Annuaire RGE (ADEME) ─────────────────────────────────────────────────────
// Directory pages (qualit-enr.org/entreprises/…) are not the company's own site.
const RGE_DIRECTORY = /qualit-enr\.org|qualibat|qualifelec|opqibi|france-renov|faire\.gouv|ademe\.fr|annuaire|pagesjaunes|facebook|linkedin|instagram/i
const rgeUrl = (qs, size = 100, select = 'siret,nom_entreprise,adresse,code_postal,commune,latitude,longitude,site_internet,email,telephone,domaine,nom_qualification,organisme,lien_date_fin') => {
  const q = new URLSearchParams({ qs, size: String(size), select })
  return `${RGE.api}?${q}`
}
const ownSite = (u) => { const s = String(u || '').trim(); if (!s || RGE_DIRECTORY.test(s)) return null; return /^https?:\/\//i.test(s) ? s : `https://${s}` }

function rgeRow(r) {
  return {
    siret: String(r.siret || '').replace(/\D/g, ''), name: r.nom_entreprise, adresse: r.adresse, code_postal: r.code_postal, commune: r.commune,
    lat: Number(r.latitude) || null, lng: Number(r.longitude) || null, website: ownSite(r.site_internet), email: String(r.email || '').trim().toLowerCase() || null,
    domaine: r.domaine, qualification: r.nom_qualification, valid_until: r.lien_date_fin
  }
}

// Solar installers (RGE « Panneaux solaires photovoltaïques ») of a department, one row per SIRET.
async function rgeSolarDepartment(dep) {
  const url = rgeUrl(`domaine:"${ACTIVITIES.solaire.rgeDomain}" AND code_postal:${dep}*`, 300)
  const d = await getJson(url)
  const bySiret = new Map()
  for (const r of (d.results || []).map(rgeRow)) if (r.siret.length === 14 && !bySiret.has(r.siret)) bySiret.set(r.siret, { ...r, list_url: url })
  return [...bySiret.values()]
}

// RGE rows of one company (any domain): website and photovoltaic qualification.
async function rgeBySiren(siren) {
  const url = rgeUrl(`siret:${siren}*`, 50)
  try {
    const d = await getJson(url, { timeoutMs: 15000, tries: 2 })
    const rows = (d.results || []).map(rgeRow)
    if (!rows.length) return null
    return { website: rows.find(r => r.website)?.website || null, email: rows.find(r => r.email)?.email || null, solar: rows.some(r => /photovolta/i.test(r.domaine || '')), domains: [...new Set(rows.map(r => r.domaine))].slice(0, 6), url }
  } catch (e) { return null }
}

module.exports = { sireneByActivity, sireneLookup, sireneQuery, rgeSolarDepartment, rgeBySiren, exclusionReason, fromSirene, getJson, cleanName, COMPETITOR, ownSite, SIZE, ZONES, zoneOfDepartment }
