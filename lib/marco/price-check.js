// Contrôle des prix des brouillons de Marco (décision du 19/12/2026) :
// seuls les prix de lib/pricing.js sont autorisés, dans le texte comme dans la
// meta description. Le prix le plus bas d'un service (« dès … ») n'est valable
// qu'à partir d'une surface : il doit être cité avec cette condition.
const pricing = require('../pricing')

const SERVICE_BY_PAGE = {
  '/nettoyage-facade': 'facade',
  '/nettoyage-toiture': 'toiture',
  '/solaire': 'solaire',
  '/nettoyage-bardage': 'bardage',
  '/nettoyage-vitres-hauteur': 'vitrage'
}

const fmt = (n) => Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')
const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

// Services dont les prix sont autorisés pour un brouillon lié à cette page.
function servicesFor(servicePage) {
  const page = String(servicePage || '').replace(/^https:\/\/exadrone-enterprise\.com/, '').replace(/\.html$/, '').replace(/#.*$/, '')
  if (page === '/tarifs') return pricing.config.services
  const id = SERVICE_BY_PAGE[page]
  return id ? pricing.config.services.filter(s => s.id === id) : []
}

// Grille lisible, pour les consignes données à Claude.
function priceGridText(servicePage) {
  const services = servicesFor(servicePage)
  if (!services.length) return `Aucun prix publié pour cette prestation : écris « sur devis » ou « devis gratuit », jamais un montant. Seul montant autorisé : le forfait minimum de commande de ${fmt(pricing.config.minimumOrderHT)} €.`
  return services.map(s => {
    const tiers = s.tiers || []
    const parts = [`${fmt(s.priceHT)} €/m² sous ${num(tiers[0] ? tiers[0].from : 0)} m²`]
      .concat(tiers.map((t, i) => `${fmt(t.priceHT)} €/m² ${tiers[i + 1] ? `de ${num(t.from)} à ${num(tiers[i + 1].from - 1)} m²` : `à partir de ${num(t.from)} m²`}`))
    return `${s.label} : ${parts.join(' ; ')}`
  }).join('\n') + `\nForfait minimum de commande : ${fmt(pricing.config.minimumOrderHT)} €. Le prix le plus bas (« dès X €/m² ») s'écrit toujours avec sa condition de surface (« à partir de 2 000 m² »).`
}

const plain = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;| | /g, ' ').replace(/\s+/g, ' ')

// Montants en euros trouvés dans le texte : « 4,90 €/m² », « 390 € », « 12 000 euros ».
function findAmounts(text) {
  const out = []
  const re = /(\d{1,3}(?:[ .]\d{3})+|\d+)(?:,(\d{1,2}))?\s*(?:€|euros?\b)/gi
  let m
  while ((m = re.exec(text))) {
    const value = parseFloat(m[1].replace(/[ .]/g, '') + (m[2] ? '.' + m[2] : ''))
    out.push({ value, raw: m[0].trim(), index: m.index })
  }
  return out
}

// Renvoie la liste des problèmes de prix (vide si tout est conforme).
function priceIssues({ title = '', meta = '', html = '', servicePage = '' }) {
  const services = servicesFor(servicePage)
  const allowed = new Set([pricing.config.minimumOrderHT])
  const lowest = []
  for (const s of services) {
    allowed.add(s.priceHT)
    for (const t of s.tiers || []) allowed.add(t.priceHT)
    const tiers = s.tiers || []
    if (tiers.length) lowest.push({ price: tiers[tiers.length - 1].priceHT, from: tiers[tiers.length - 1].from })
  }
  const issues = []
  for (const [where, text] of [['meta description', plain(meta)], ['titre', plain(title)], ['texte', plain(html)]]) {
    for (const a of findAmounts(text)) {
      const ok = [...allowed].some(p => Math.abs(p - a.value) < 0.001)
      if (!ok) { issues.push(`Prix non validé dans ${where} : « ${a.raw} » (absent de la grille de prix)`); continue }
      const low = lowest.find(l => Math.abs(l.price - a.value) < 0.001)
      if (low) {
        const around = text.slice(Math.max(0, a.index - 120), a.index + 140)
        const cond = new RegExp(`${num(low.from).replace(' ', '[\\s ]?')}\\s*m²`, 'i')
        if (!cond.test(around)) issues.push(`Prix d'appel sans sa condition dans ${where} : « ${a.raw} » n'est valable qu'à partir de ${num(low.from)} m²`)
      }
    }
  }
  return [...new Set(issues)]
}

module.exports = { priceIssues, priceGridText, servicesFor, findAmounts }
