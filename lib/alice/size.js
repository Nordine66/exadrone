// Alice — taille des marchés. Nordine veut des marchés qu'il peut gagner et
// exécuter seul : on lit le montant estimé HT officiel de l'avis, et de chaque
// lot quand il y a des lots (évaluation lot par lot). Rien n'est deviné :
//   - montant absent ou factice (BOAMP publie parfois « 1 € ») = « montant non indiqué » ;
//   - accord-cadre avec seulement un maximum : volume annuel = maximum ÷ durée
//     officielle (calcul, signalé comme tel) ; sans durée, le maximum seul ;
//   - plusieurs lots et seulement un total : le total n'est pas réparti (ce
//     serait une supposition) ; s'il dépasse le seuil, les lots restent « non indiqués ».
// Sources lues (vérifiées sur les avis BOAMP du 26/12/2026) :
//   eForms : cac:ProcurementProject/cac:RequestedTenderTotal/cbc:EstimatedOverallContractAmount
//            (global et par cac:ProcurementProjectLot), efbc:FrameworkMaximumAmount,
//            cac:PlannedPeriod/cbc:DurationMeasure, ContractingSystemTypeCode « fa-* »
//   FNSimple : natureMarche.valeurEstimee (valeur ou fourchette.valeurHaute), dureeMois,
//              lots.lot[].estimationValeur, procedure.techAchat.accordCadre
//   MAPA : pas de montant publié → non indiqué.
const { parseJsonText } = require('./boamp')

const DEFAULT_SIZE = { min: 10000, target_min: 30000, target_max: 100000, max: 120000, exclude: 150000 }
const PLACEHOLDER_BELOW = 1000 // « 1 € », « 10 € » : valeurs factices, pas des montants

const fmtEur = (n) => `${Math.round(n).toLocaleString('fr-FR').replace(/ | /g, ' ')} € HT`
const asArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v])
const text = (v) => (v && typeof v === 'object' ? v['#text'] ?? v.valeur ?? null : v)
const amountOf = (v) => {
  if (v == null) return null
  if (typeof v === 'object' && v.fourchette) return amountOf(v.fourchette.valeurHaute ?? v.fourchette.valeurBasse)
  const n = Number(String(text(v) ?? '').replace(',', '.'))
  return Number.isFinite(n) && n >= PLACEHOLDER_BELOW ? n : null
}
function months(d) {
  const n = Number(text(d)); const u = d && d['@unitCode']
  if (!Number.isFinite(n) || n <= 0) return null
  return u === 'YEAR' ? n * 12 : u === 'DAY' ? Math.max(1, Math.round(n / 30.4)) : u === 'WEEK' ? Math.max(1, Math.round(n / 4.35)) : n
}
function find(node, key) { // first value under key, depth-first
  if (Array.isArray(node)) { for (const x of node) { const r = find(x, key); if (r !== undefined) return r } return undefined }
  if (node && typeof node === 'object') {
    if (key in node) return node[key]
    for (const v of Object.values(node)) { const r = find(v, key); if (r !== undefined) return r }
  }
  return undefined
}

function lotFromEforms(project, tendering, id) {
  const total = project?.['cac:RequestedTenderTotal']
  return {
    id, name: text(project?.['cbc:Name']) || null,
    estimated: amountOf(total?.['cbc:EstimatedOverallContractAmount']),
    framework_max: amountOf(find(total, 'efbc:FrameworkMaximumAmount')),
    framework: /"fa-/.test(JSON.stringify(tendering?.['cac:ContractingSystem'] || '')),
    duration_months: months(project?.['cac:PlannedPeriod']?.['cbc:DurationMeasure'])
  }
}

/**
 * Raw amounts of a notice, from the official data only.
 * @returns {{source, global: object|null, lots: object[], framework: boolean}}
 */
function extractAmounts(donneesText) {
  const d = typeof donneesText === 'string' ? parseJsonText(donneesText) : donneesText
  if (!d) return { source: null, global: null, lots: [], framework: false }
  const ef = d.EFORMS && (d.EFORMS.ContractNotice || d.EFORMS.PriorInformationNotice || Object.values(d.EFORMS)[0])
  if (ef) {
    const lots = asArray(ef['cac:ProcurementProjectLot']).map((l, i) => lotFromEforms(l['cac:ProcurementProject'], l['cac:TenderingProcess'], text(l['cbc:ID']) || `LOT-${i + 1}`))
    const g = lotFromEforms(ef['cac:ProcurementProject'], ef['cac:TenderingProcess'], 'global')
    return { source: 'eForms', global: g, lots: lots.length > 1 ? lots : lots.length === 1 ? [mergeSingle(lots[0], g)] : [], framework: g.framework || lots.some(l => l.framework) }
  }
  const fns = d.FNSimple && (d.FNSimple.initial || Object.values(d.FNSimple)[0])
  if (fns) {
    const nm = fns.natureMarche || {}
    const framework = !!find(fns, 'accordCadre')
    const dur = Number(nm.dureeMois) > 0 ? Number(nm.dureeMois) : null
    const g = { id: 'global', name: null, estimated: amountOf(nm.valeurEstimee), framework_max: null, framework, duration_months: dur }
    const lots = asArray(fns.lots?.lot).map((l, i) => ({ id: `LOT-${i + 1}`, name: l.intitule || l.description || null, estimated: amountOf(l.estimationValeur), framework_max: null, framework, duration_months: Number(l.dureeMois) > 0 ? Number(l.dureeMois) : dur }))
    return { source: 'FNSimple', global: g, lots: lots.length > 1 ? lots : [], framework }
  }
  return { source: d.MAPA ? 'MAPA' : Object.keys(d)[0] || null, global: null, lots: [], framework: false }
}
const mergeSingle = (lot, g) => ({ ...lot, estimated: lot.estimated ?? g.estimated, framework_max: lot.framework_max ?? g.framework_max, duration_months: lot.duration_months ?? g.duration_months, framework: lot.framework || g.framework })

// The figure compared to the thresholds, for one lot (or the whole notice).
function lotFigure(l) {
  if (!l) return { value: null, basis: 'non indiqué' }
  if (l.estimated) {
    // Accord-cadre : l'estimation couvre toute la durée ; le volume annuel est l'élément comparable.
    if (l.framework && l.duration_months > 12) return { value: l.estimated / (l.duration_months / 12), basis: 'par an', total: l.estimated }
    return { value: l.estimated, basis: 'estimé' }
  }
  if (l.framework_max) {
    if (l.duration_months > 12) return { value: l.framework_max / (l.duration_months / 12), basis: 'maximum par an', total: l.framework_max }
    return { value: l.framework_max, basis: 'maximum' }
  }
  return { value: null, basis: 'non indiqué' }
}

const CLASS_RANK = { cible: 0, gabarit: 1, petit: 2, limite: 2, inconnu: 3, hors_gabarit: 4 }
const CLASS_LABEL = { cible: 'Cœur de cible', gabarit: 'Dans le gabarit', petit: 'Petit montant', limite: 'Au-dessus du gabarit (non exclu)', inconnu: 'Montant non indiqué', hors_gabarit: 'Hors gabarit' }
function classOf(value, t) {
  if (value == null) return 'inconnu'
  if (value > t.exclude) return 'hors_gabarit'
  if (value >= t.target_min && value <= t.target_max) return 'cible'
  if (value >= t.min && value <= t.max) return 'gabarit'
  return value < t.min ? 'petit' : 'limite'
}
const describe = (f) => f.value == null ? 'montant non indiqué'
  : f.basis === 'par an' ? `${fmtEur(f.value)} par an (accord-cadre estimé à ${fmtEur(f.total)} sur la durée)`
  : f.basis === 'maximum par an' ? `≤ ${fmtEur(f.value)} par an (accord-cadre, maximum ${fmtEur(f.total)} sur la durée)`
  : f.basis === 'maximum' ? `≤ ${fmtEur(f.value)} (accord-cadre, maximum seulement)`
  : fmtEur(f.value)

/**
 * Classe une notice d'après ses montants bruts et les seuils.
 * La notice prend la meilleure classe de ses lots : Nordine peut répondre à un seul lot.
 * @returns {{size_class, amount_ht, amount_label, lots: object[], rank}}
 */
function classify(amounts, thresholds = DEFAULT_SIZE) {
  const t = { ...DEFAULT_SIZE, ...(thresholds || {}) }
  const a = amounts || { lots: [] }
  let lots
  if (a.lots && a.lots.length > 1) {
    const anyLotAmount = a.lots.some(l => l.estimated || l.framework_max)
    const g = lotFigure(a.global)
    lots = a.lots.map(l => {
      let f = lotFigure(l)
      // Seulement un total pour plusieurs lots : chaque lot est au plus égal au total.
      if (f.value == null && !anyLotAmount && g.value != null && g.value <= t.exclude) f = { ...g, basis: g.basis, upper: true }
      return { id: l.id, name: l.name, value: f.value, label: f.upper ? `≤ ${describe(g)} (total de l'avis, ${a.lots.length} lots)` : describe(f), class: classOf(f.value, t) }
    })
    if (!anyLotAmount && g.value != null && g.value > t.exclude) lots.forEach(l => { l.label = `montant par lot non indiqué (total ${describe(g)} pour ${a.lots.length} lots)` })
  } else {
    const f = lotFigure(a.lots?.[0] || a.global)
    lots = [{ id: 'global', name: null, value: f.value, label: describe(f), class: classOf(f.value, t) }]
  }
  const best = lots.slice().sort((x, y) => (CLASS_RANK[x.class] - CLASS_RANK[y.class]) || ((x.value ?? Infinity) - (y.value ?? Infinity)))[0]
  let label = best.label
  if (lots.length > 1) {
    const priced = lots.filter(l => l.value != null)
    const within = priced.filter(l => l.class !== 'hors_gabarit').length
    const name = best.value != null && best.name ? `${String(best.name).replace(/\s+/g, ' ').slice(0, 60)} : ` : ''
    label = priced.length
      ? `${name}${best.label} · ${lots.length} lots : ${within} dans le gabarit, ${priced.length - within} hors gabarit, ${lots.length - priced.length} non chiffré(s)`
      : `${best.label.startsWith('montant par lot') ? best.label : `montant non indiqué (${lots.length} lots)`}`
  }
  return { size_class: best.class, amount_ht: best.value != null ? Math.round(best.value) : null, amount_label: label, lots, rank: CLASS_RANK[best.class] }
}

function thresholdsOf(config) {
  const s = (config && config.size) || {}
  const out = { ...DEFAULT_SIZE }
  for (const k of Object.keys(DEFAULT_SIZE)) if (Number(s[k]) > 0) out[k] = Number(s[k])
  return out
}
function validateThresholds(s) {
  const t = { ...DEFAULT_SIZE }
  for (const k of Object.keys(DEFAULT_SIZE)) { const n = Number(s?.[k]); if (!(n > 0) || n > 1e8) throw new Error(`seuil « ${k} » invalide`); t[k] = Math.round(n) }
  if (!(t.min <= t.target_min && t.target_min <= t.target_max && t.target_max <= t.max && t.max <= t.exclude)) throw new Error('ordre attendu : minimum ≤ cible basse ≤ cible haute ≤ maximum ≤ seuil d\'exclusion')
  return t
}

module.exports = { DEFAULT_SIZE, CLASS_RANK, CLASS_LABEL, extractAmounts, classify, lotFigure, thresholdsOf, validateThresholds, fmtEur }
