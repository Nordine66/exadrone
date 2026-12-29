// Sacha — public open data only.
// 1. RNIC (registre national d'immatriculation des copropriétés, ANAH, via
//    l'API tabulaire de data.gouv.fr) : syndics professionnels ayant un mandat
//    en cours, regroupés par SIRET, par département (nombre de copropriétés,
//    nombre total de lots). Les syndics bénévoles (particuliers) sont exclus.
// 2. API Recherche d'entreprises (recherche-entreprises.api.gouv.fr, SIRENE) :
//    société active, adresse du siège, catégorie, nature juridique. Les
//    entrepreneurs individuels et les entreprises en diffusion partielle
//    (opposition) sont exclus : jamais de particulier.
// Every fact keeps its source URL and the date it was read.
const { RNIC, ZONES, zoneOfDepartment, NETWORKS } = require('./config')

const TABULAR = `https://tabular-api.data.gouv.fr/api/resources/${RNIC.resource}/data/`
const SIRENE = 'https://recherche-entreprises.api.gouv.fr/search'
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function getJson(url, { timeoutMs = 60000, tries = 3 } = {}) {
  for (let i = 0; i < tries; i++) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'ExadroneSacha/1.0 (+https://exadrone-enterprise.com)' }, signal: ctrl.signal })
      if (r.status === 429 || r.status >= 500) { await sleep(1500 * (i + 1)); continue }
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return await r.json()
    } catch (e) { if (i === tries - 1) throw e; await sleep(1000 * (i + 1)) } finally { clearTimeout(t) }
  }
  throw new Error('trop de tentatives')
}

// One department: professional syndics with a current mandate, grouped.
function rnicQuery(dep, page = 1) {
  const lo = dep === '20' ? '20000' : `${dep}000`, hi = `${dep}999`
  const q = new URLSearchParams({
    type_de_syndic_benevole_professionnel_non_connu__exact: 'professionnel',
    mandat_en_cours_dans_la_copropriete__exact: 'Mandat en cours',
    code_postal_adresse_de_reference__greater: lo,
    code_postal_adresse_de_reference__less: hi,
    page: String(page), page_size: '200'
  })
  return `${TABULAR}?${q}&siret_du_representant_legal__groupby&raison_sociale_du_representant_legal__groupby&commune_du_representant_legal__groupby&nombre_total_de_lots__sum&siret_du_representant_legal__count`
}

async function rnicDepartment(dep, { maxPages = 30 } = {}) {
  const rows = []
  for (let p = 1; p <= maxPages; p++) {
    const url = rnicQuery(dep, p)
    const d = await getJson(url)
    for (const r of d.data || []) {
      const siret = String(r.siret_du_representant_legal || '').replace(/\D/g, '')
      if (siret.length !== 14) continue
      rows.push({ siret, name: String(r.raison_sociale_du_representant_legal || '').trim(), office_commune: String(r.commune_du_representant_legal || '').trim(), copros: Number(r.siret_du_representant_legal__count) || 0, lots: Number(r.nombre_total_de_lots__sum) || 0, department: dep, source_url: url })
    }
    if (!d.links?.next) break
  }
  return rows
}

// Syndics of a zone, merged by SIRET across the zone's departments.
async function rnicZone(zone, { departments = ZONES[zone].departments, seenAt = new Date().toISOString(), onDepartment = null } = {}) {
  const bySiret = new Map()
  for (const dep of departments) {
    let rows
    try { rows = await rnicDepartment(dep) } catch (e) { onDepartment?.(dep, e); continue }
    onDepartment?.(dep, null, rows.length)
    for (const r of rows) {
      const cur = bySiret.get(r.siret) || { siret: r.siret, siren: r.siret.slice(0, 9), name: r.name, office_commune: r.office_commune, zone, copros: 0, lots: 0, by_department: {}, rnic_sources: [] }
      cur.copros += r.copros; cur.lots += r.lots
      cur.by_department[r.department] = (cur.by_department[r.department] || 0) + r.copros
      if (cur.rnic_sources.length < 3) cur.rnic_sources.push({ department: r.department, url: r.source_url })
      bySiret.set(r.siret, cur)
    }
  }
  return [...bySiret.values()].map(s => ({
    ...s,
    facts: [{ fact: `${s.copros} copropriété(s) avec un mandat en cours dans la zone ${ZONES[zone].label} (${Object.entries(s.by_department).map(([d, n]) => `${d} : ${n}`).join(', ')}), ${s.lots} lots au total`, source: RNIC.label, source_url: s.rnic_sources[0]?.url || RNIC.dataset, dataset_url: RNIC.dataset, seen_at: seenAt }]
  }))
}

const networkByName = (name) => {
  const n = ` ${String(name || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, ' ')} `
  return NETWORKS.find(k => n.includes(` ${k} `)) || null
}

// « X (X) » → « X » (SIRENE appends the acronym even when it equals the name).
const cleanName = (n) => { const m = String(n || '').match(/^(.*?)\s*\(([^)]+)\)$/); return m && m[1].trim().toUpperCase() === m[2].trim().toUpperCase() ? m[1].trim() : String(n || '').trim() }

// SIRENE details of one company; null if not found.
async function sireneLookup(siren, siret) {
  const url = `${SIRENE}?q=${siren}&page=1&per_page=1`
  const d = await getJson(url, { timeoutMs: 20000 })
  const r = (d.results || []).find(x => x.siren === siren)
  if (!r) return null
  const etab = (r.matching_etablissements || []).find(e => e.siret === siret)
  return {
    siren, name: cleanName(r.nom_complet || r.nom_raison_sociale), nature_juridique: r.nature_juridique, activite: r.activite_principale,
    categorie: r.categorie_entreprise, effectif: r.tranche_effectif_salarie, etablissements_ouverts: r.nombre_etablissements_ouverts,
    actif: r.etat_administratif === 'A', diffusion: r.statut_diffusion, opposition: !!r.opposition_diffusion_commerciale,
    entrepreneur_individuel: !!r.complements?.est_entrepreneur_individuel || String(r.nature_juridique) === '1000',
    siege: { adresse: r.siege?.adresse, code_postal: r.siege?.code_postal, commune: r.siege?.libelle_commune, lat: Number(r.siege?.latitude) || null, lng: Number(r.siege?.longitude) || null },
    etablissement: etab ? { adresse: etab.adresse, code_postal: etab.code_postal, commune: etab.libelle_commune, lat: Number(etab.latitude) || null, lng: Number(etab.longitude) || null } : null,
    source_url: `https://annuaire-entreprises.data.gouv.fr/entreprise/${siren}`
  }
}

// Why a company must not be contacted (null = OK).
function exclusionReason(s) {
  if (!s) return 'introuvable dans SIRENE'
  if (!s.actif) return 'entreprise fermée'
  if (s.entrepreneur_individuel) return 'entrepreneur individuel (personne physique) : exclu'
  if (s.diffusion && s.diffusion !== 'O') return 'diffusion partielle dans SIRENE (opposition) : exclu'
  if (s.opposition) return 'opposition à la prospection commerciale : exclu'
  return null
}

module.exports = { rnicZone, rnicDepartment, rnicQuery, sireneLookup, exclusionReason, networkByName, zoneOfDepartment, getJson }
