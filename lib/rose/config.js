// Rose — clients existants : avis Google et contrats d'entretien.
// Règles Google (obligatoires) : demander à TOUS les clients dont le chantier
// est terminé (jamais seulement aux contents), ne rien offrir en échange,
// ne jamais écrire ni suggérer le texte de l'avis. Une seule relance, 5 jours
// après. Rien ne part sans validation de Nordine dans l'onglet « Rose »
// (ce sont ses clients : pas de mode automatique).
const SENDER = {
  name: 'Nordine',
  company: 'Exadrone Enterprise',
  phone: '06 71 31 27 06',
  site: 'https://exadrone-enterprise.com'
}
// Clients existants : depuis le domaine principal (relation déjà établie), pas
// depuis le sous-domaine de prospection. ROSE_FROM pour en choisir un autre.
const fromAddress = () => process.env.ROSE_FROM || `${SENDER.name} - ${SENDER.company} <contact@exadrone-enterprise.com>`
const replyTo = () => process.env.ROSE_REPLY_TO || 'contact@exadrone-enterprise.com'
const reviewUrl = () => { const u = String(process.env.GOOGLE_REVIEW_URL || '').trim(); return /^https:\/\//.test(u) ? u : null }

const TIMING = {
  reviewReminderDays: 5,     // une seule relance de la demande d'avis, 5 jours après
  maintenanceFromMonths: 10, // offre d'entretien entre 10 et 11 mois après le chantier
  maintenanceToMonths: 11
}
// Prestations pour lesquelles un entretien régulier est proposé (brief : toitures, panneaux solaires, vitres).
const MAINTENANCE_SERVICES = { toiture: { label: 'nettoyage de la toiture', page: '/nettoyage-toiture' }, solaire: { label: 'nettoyage des panneaux solaires', page: '/solaire' }, vitrage: { label: 'nettoyage des vitres en hauteur', page: '/nettoyage-vitres-hauteur' } }

// Phrase de recommandation (facultative, cochée par Nordine) : aucune récompense.
const REFERRAL_LINE = 'Si vous connaissez un syndic ou un voisin concerné par ce type de nettoyage, n\'hésitez pas à lui transmettre mon numéro.'

const MODEL = 'claude-sonnet-5-5'
const PRICE = { input: 2 / 1e6, output: 10 / 1e6 }
const usdEur = () => Number(process.env.MARGAUX_USD_EUR) || 0.92
const monthlyBudgetEur = () => { const v = Number(process.env.ROSE_MONTHLY_BUDGET_EUR); return Number.isFinite(v) && v > 0 ? v : 5 }

module.exports = { SENDER, fromAddress, replyTo, reviewUrl, TIMING, MAINTENANCE_SERVICES, REFERRAL_LINE, MODEL, PRICE, usdEur, monthlyBudgetEur }
