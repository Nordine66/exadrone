// Margaux — shared vocabulary of the pipeline (migration 019).
const STAGES = ['Nouveau', 'Qualifié', 'Devis envoyé', 'Relancé', 'Négociation', 'Signé', 'Perdu']
const OPEN_STAGES = ['Nouveau', 'Qualifié', 'Devis envoyé', 'Relancé', 'Négociation']
const QUOTE_STAGES = ['Devis envoyé', 'Relancé', 'Négociation'] // « devis en cours » : valeur du pipeline
const LOST_REASONS = ['prix', 'délai', 'pas de budget', 'concurrent', 'pas de réponse', 'autre']
const COMPANY_TYPES = ['mairie', 'syndic', 'bailleur', 'entreprise', 'particulier', 'partenaire']
const CHANNELS = {
  site_formulaire: 'Formulaire du site',
  devis_instantane: 'Devis instantané',
  victoria: 'Victoria (chat)',
  devis_admin: 'Devis (admin)',
  chloe_hugo: 'Chloé / Hugo (email)',
  alice: "Alice (appels d'offres)",
  telephone: 'Téléphone',
  google_business: 'Google Business',
  bouche_a_oreille: 'Bouche-à-oreille',
  autre: 'Autre',
  paul: 'Paul (partenaires, email)',
  rose: 'Rose (clients existants)',
  sacha: 'Sacha (syndics, email)'
}
const MANUAL_CHANNELS = ['telephone', 'google_business', 'bouche_a_oreille', 'autre']
const SERVICES = ['toiture', 'facade', 'bardage', 'solaire', 'vitrage', 'inspection', 'cartographie', 'autre']

// Date column set automatically when a deal enters a stage.
const STAGE_DATE = {
  'Qualifié': 'qualified_at',
  'Devis envoyé': 'quote_sent_at',
  'Relancé': 'followed_up_at',
  'Négociation': 'negotiation_at',
  'Signé': 'signed_at',
  'Perdu': 'lost_at'
}

// Claude agents whose API cost belongs to an acquisition channel.
const CHANNEL_AGENTS = { victoria: ['victoria'], chloe_hugo: ['chloe', 'hugo'], alice: ['alice'], paul: ['paul'], rose: ['rose'], sacha: ['sacha'] }

const ACTION_KINDS = {
  lead_sans_reponse_24h: 'Demande sans réponse depuis plus de 24 h',
  devis_sans_relance_5j: 'Devis envoyé sans relance depuis plus de 5 jours',
  devis_sans_reponse_15j: 'Devis sans réponse depuis plus de 15 jours',
  action_en_retard: 'Prochaine action en retard'
}

// Paris calendar day of a timestamp, as AAAA-MM-JJ.
const parisDay = (d) => new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })

function guessService(text) {
  const t = String(text || '').toLowerCase()
  if (/solaire|photovolta|panneau/.test(t)) return 'solaire'
  if (/toit|toiture|démouss|demouss|couverture/.test(t)) return 'toiture'
  if (/façade|facade|ravalement/.test(t)) return 'facade'
  if (/bardage/.test(t)) return 'bardage'
  if (/vitr|verri/.test(t)) return 'vitrage'
  if (/cartograph|photogramm|relev/.test(t)) return 'cartographie'
  if (/inspection|thermo|diagnostic/.test(t)) return 'inspection'
  return null
}

function guessCompanyType(text) {
  const t = String(text || '').toLowerCase()
  if (/mairie|commune|collectivit|ville de|communaut/.test(t)) return 'mairie'
  if (/syndic|copropri/.test(t)) return 'syndic'
  if (/bailleur|hlm|habitat|patrimoine/.test(t)) return 'bailleur'
  if (/particulier/.test(t)) return 'particulier'
  if (/btp|entreprise|société|societe|sarl|sas\b|industri|logisti/.test(t)) return 'entreprise'
  return null
}

// « 66000 » → « 66 », « 97411 » → « 974 », « 20000 » → « 2A/2B » inconnu : null.
function departmentFromPostcode(cp) {
  const m = String(cp || '').match(/\b(\d{5})\b/)
  if (!m) return null
  if (m[1].startsWith('97')) return m[1].slice(0, 3)
  if (m[1].startsWith('20')) return null
  return m[1].slice(0, 2)
}

module.exports = {
  STAGES, OPEN_STAGES, QUOTE_STAGES, LOST_REASONS, COMPANY_TYPES, CHANNELS, MANUAL_CHANNELS, SERVICES,
  STAGE_DATE, CHANNEL_AGENTS, ACTION_KINDS, parisDay, guessService, guessCompanyType, departmentFromPostcode
}
