// Oscar — competitor score 0-100 from public facts only. Each criterion gives
// a value between 0 and 1 (or null = unknown, left out of the average); the
// score is the weighted average of the known criteria. Weights: config.js,
// overridable from the admin (agents.config.weights).
const { DEFAULT_WEIGHTS, CRITERIA_LABELS } = require('./config')

const SERVICE_RE = {
  toiture: /toit|démouss|demouss|couverture/i, facade: /façade|facade|ravalement/i, solaire: /solaire|photovolta/i,
  vitres: /vitre|vitrage|verri/i, cartographie: /cartograph|photogramm|relev|topograph/i, bardage: /bardage/i
}
const ZONE_RE = { paris: /paris|île-de-france|ile-de-france|\b75\b|\b9[1-5]\b|\b7[78]\b/i, perpignan: /perpignan|pyrénées-orientales|pyrenees-orientales|\b66\b|occitanie/i, national: /france entière|toute la france|national|partout en france|france métropolitaine/i }

const current = (facts, kind) => facts.filter(f => f.kind === kind && !f.superseded_at)

/**
 * @param {object} c          competitor row (ads_seen)
 * @param {object[]} facts    current facts (avis carries meta {rating, count}; contenu meta {recentPosts})
 * @param {object} visibility { appearances, totalQueries } over the latest week of searches
 */
function scoreCompetitor(c, facts, visibility, weights = DEFAULT_WEIGHTS) {
  const w = { ...DEFAULT_WEIGHTS, ...(weights || {}) }
  const services = current(facts, 'service').map(f => `${f.value} ${f.evidence || ''}`).join(' ')
  const zones = current(facts, 'zone').map(f => `${f.value} ${f.evidence || ''}`).join(' ')
  const avis = current(facts, 'avis')[0]
  const contenu = current(facts, 'contenu')[0]
  const crit = {
    services: services ? Object.values(SERVICE_RE).filter(re => re.test(services)).length / Object.keys(SERVICE_RE).length : null,
    zones: zones ? Math.min(1, Object.values(ZONE_RE).filter(re => re.test(zones)).length / 2) : null,
    prix: facts.length ? (current(facts, 'prix').length ? 1 : 0) : null,
    avis: avis?.meta?.rating != null ? (avis.meta.rating / 5) * Math.min(1, Math.log10(1 + avis.meta.count) / Math.log10(201)) : null,
    visibilite: visibility && visibility.totalQueries ? Math.min(1, visibility.appearances / Math.max(6, visibility.totalQueries * 0.25)) : null,
    contenu: contenu?.meta?.recentPosts != null ? Math.min(1, contenu.meta.recentPosts / 6) : null,
    publicite: c.ads_seen == null ? null : (c.ads_seen ? 1 : 0),
    reseaux: facts.length ? Math.min(1, current(facts, 'social').length / 3) : null,
    arguments: facts.length ? Math.min(1, current(facts, 'argument').length / 4) : null
  }
  let num = 0, den = 0
  const detail = {}
  for (const [k, v] of Object.entries(crit)) {
    detail[k] = { label: CRITERIA_LABELS[k], value: v == null ? null : Math.round(v * 100), weight: w[k] || 0 }
    if (v == null || !w[k]) continue
    num += v * w[k]; den += w[k]
  }
  const score = den ? Math.round(100 * num / den) : null
  const unknown = Object.entries(crit).filter(([, v]) => v == null).map(([k]) => CRITERIA_LABELS[k])
  return { score, detail: { criteria: detail, unknown, visibility_note: 'Visibilité = part de nos 36 recherches de la dernière quinzaine où le site sort dans les 10 premiers résultats : approximation, pas un classement Google officiel.', weights: w } }
}

module.exports = { scoreCompetitor, SERVICE_RE, ZONE_RE }
