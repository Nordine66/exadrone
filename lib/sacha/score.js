// Sacha — score 0-100 of a syndic, from public data only. Weights in
// config.WEIGHTS (shown in the « Sacha » tab with the detail of each criterion).
const { WEIGHTS, CRITERIA_LABELS, BASES, ZONES, zoneOfDepartment, departmentOfPostcode } = require('./config')

function km(a, b) {
  const R = 6371, rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function nearestBase(point) {
  if (!point?.lat || !point?.lng) return null
  const list = Object.entries(BASES).map(([k, b]) => ({ base: k, name: b.name, km: Math.round(km(point, b)) }))
  return list.sort((a, b) => a.km - b.km)[0]
}

/**
 * @param {object} t  { copros, lots, zone, network, office: {lat,lng,code_postal} }
 */
function scoreTarget(t, weights = WEIGHTS) {
  const office = t.office || {}
  const base = nearestBase(office)
  const officeZone = zoneOfDepartment(departmentOfPostcode(office.code_postal)) || t.zone
  const avgLots = t.copros ? t.lots / t.copros : 0
  const crit = {
    copros: Math.min(1, Math.log10(1 + (t.copros || 0)) / Math.log10(301)),          // 300 copros et plus = 100
    taille: Math.min(1, avgLots / 60),                                                // 60 lots en moyenne et plus = 100
    proximite: (ZONES[officeZone]?.weight ?? 0.3) * (base ? Math.max(0.5, 1 - base.km / 400) : 0.75),
    independant: t.network ? 0.3 : 1
  }
  const total = Object.keys(weights).reduce((s, k) => s + weights[k], 0)
  const score = Math.round(Object.keys(weights).reduce((s, k) => s + weights[k] * crit[k], 0) / total * 100)
  const detail = Object.fromEntries(Object.keys(weights).map(k => [k, { label: CRITERIA_LABELS[k], value: Math.round(crit[k] * 100), weight: weights[k] }]))
  return { score, detail: { criteria: detail, avg_lots: Math.round(avgLots * 10) / 10, nearest_base: base, zone: officeZone, network: t.network || null } }
}

module.exports = { scoreTarget, nearestBase, km }
