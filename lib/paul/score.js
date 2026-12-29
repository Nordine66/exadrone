// Paul — score 0-100 of a partner company, from public data only. Weights in
// config.WEIGHTS (shown in the « Paul » tab with the detail of each criterion).
const { WEIGHTS, CRITERIA_LABELS, BASES, ZONES, ACTIVITIES, SIZE, zoneOfDepartment, departmentOfPostcode } = require('./config')

function km(a, b) {
  const R = 6371, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
function nearestBase(point) {
  if (!point?.lat || !point?.lng) return null
  return Object.entries(BASES).map(([k, b]) => ({ base: k, name: b.name, km: Math.round(km(point, b)) })).sort((a, b) => a.km - b.km)[0]
}

/** @param {object} t { activity, effectif, rge_solar, rge, office: {lat,lng,code_postal} } */
function scoreTarget(t, weights = WEIGHTS) {
  const office = t.office || {}
  const base = nearestBase(office)
  const zone = zoneOfDepartment(departmentOfPostcode(office.code_postal)) || t.zone || null
  const crit = {
    activite: ACTIVITIES[t.activity]?.fit ?? 0.5,
    taille: (SIZE[t.effectif] || SIZE.NN)[1],
    proximite: (ZONES[zone]?.weight ?? 0.3) * (base ? Math.max(0.5, 1 - base.km / 500) : 0.75),
    rge_solaire: t.rge_solar ? 1 : t.rge ? 0.4 : 0
  }
  const total = Object.values(weights).reduce((s, v) => s + v, 0)
  const score = Math.round(Object.keys(weights).reduce((s, k) => s + weights[k] * crit[k], 0) / total * 100)
  const detail = Object.fromEntries(Object.keys(weights).map(k => [k, { label: CRITERIA_LABELS[k], value: Math.round(crit[k] * 100), weight: weights[k] }]))
  return { score, detail: { criteria: detail, nearest_base: base, zone, size: (SIZE[t.effectif] || SIZE.NN)[0] } }
}

module.exports = { scoreTarget, nearestBase, km }
