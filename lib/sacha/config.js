// Sacha — prospection B2B des syndics de copropriété, gestionnaires et
// bailleurs (contrats de gré à gré, pas d'appels d'offres). Réglages en un seul
// endroit : zones, poids du score, réseaux nationaux, expéditeur, horaires,
// budget. Règles CNIL (B2B) : coordonnées professionnelles d'entreprises
// uniquement, message lié à leur métier, expéditeur identifié, désinscription
// en un clic dans chaque email, jamais de particulier ni d'adresse devinée.

// ── Zones ────────────────────────────────────────────────────────────────────
const BASES = { paris: { name: 'Paris', lat: 48.8566, lng: 2.3522 }, perpignan: { name: 'Perpignan', lat: 42.6887, lng: 2.8948 } }
const ZONES = {
  idf: { label: 'Île-de-France', departments: ['75', '92', '93', '94', '77', '78', '91', '95'], weight: 1 },
  po: { label: 'Pyrénées-Orientales', departments: ['66'], weight: 0.85 },
  occitanie: { label: 'Occitanie', departments: ['11', '34', '31', '30', '09', '81', '82', '12', '46', '32', '65', '48'], weight: 0.65 }
}
const zoneOfDepartment = (dep) => Object.keys(ZONES).find(z => ZONES[z].departments.includes(String(dep))) || null
const departmentOfPostcode = (cp) => { const s = String(cp || '').trim(); return /^\d{5}$/.test(s) ? (s.startsWith('97') ? s.slice(0, 3) : s.slice(0, 2)) : null }

// ── Score (0-100), poids visibles dans l'onglet « Sacha » ──────────────────────
const WEIGHTS = {
  copros: 35,      // copropriétés gérées dans la zone (registre RNIC, mandats en cours)
  taille: 15,      // taille moyenne des immeubles (lots par copropriété)
  proximite: 30,   // Île-de-France d'abord, puis Pyrénées-Orientales, puis Occitanie ; distance à la base la plus proche
  independant: 20  // syndic indépendant d'abord, grands réseaux nationaux ensuite
}
const CRITERIA_LABELS = { copros: 'Copropriétés gérées dans la zone', taille: 'Taille des immeubles', proximite: 'Proximité de nos bases', independant: 'Syndic indépendant' }

// Grands réseaux nationaux (franchises et groupes) : contactés en second.
// Reconnus par mot entier dans la raison sociale ; une entreprise de catégorie
// ETI ou GE (SIRENE) est aussi comptée comme réseau.
const NETWORKS = [
  'FONCIA', 'NEXITY', 'CITYA', 'ORALIA', 'SERGIC', 'SQUARE HABITAT', 'IMMO DE FRANCE', 'LOISELET', 'LAMY', 'GESTRIM', 'ICADE',
  'LAFORET', 'ORPI', 'CENTURY 21', 'GUY HOQUET', 'STEPHANE PLAZA', 'ERA IMMOBILIER', 'MATERA', 'BELLMAN', 'HELLOSYNDIC', 'URBANIA', 'NESTENN', 'ARTHURIMMO', 'L ADRESSE'
]

// ── Expéditeur (règle 2 : clairement identifié) ─────────────────────────────────
const SENDER = {
  name: 'Nordine Berkane',
  company: 'Exadrone Enterprise',
  phone: '06 71 31 27 06',
  site: 'https://exadrone-enterprise.com'
}
const fromAddress = () => process.env.SACHA_FROM || `${SENDER.name} - ${SENDER.company} <contact@exadrone-enterprise.com>`
const replyTo = () => process.env.SACHA_REPLY_TO || 'contact@exadrone-enterprise.com'

// ── Envois ─────────────────────────────────────────────────────────────────────
const SCHEDULE = {
  days: [1, 2, 3, 4],          // lundi → jeudi
  start: '08:30', end: '11:30', // heure de Paris
  minGapMinutes: 4,            // espacement aléatoire, jamais deux envois à moins de 4 min
  validationDraftsPerDay: 20,  // semaines 1-2 : mode validation
  autoMaxPerDay: 25,           // mode automatique : nouveaux emails par jour au plus
  followupAfterDays: 7,        // une seule relance, 7 jours après, sans réponse
  validationWeeks: 2           // le mode automatique ne s'ouvre qu'après 14 jours d'envois validés
}
const DELIVERABILITY = { maxBounceRate: 0.05, minSentForRate: 20, windowDays: 30 }

// ── Modèles et coûts ───────────────────────────────────────────────────────────
// Haiku pour la recherche du site web (tâche légère), Sonnet pour écrire les emails.
const MODELS = { light: 'claude-haiku-5-5', strong: 'claude-sonnet-5-5' }
const MODEL_PRICES = {
  'claude-haiku-5-5': { input: 0.10 / 1e6, output: 0.50 / 1e6 },
  'claude-sonnet-5-5': { input: 2 / 1e6, output: 10 / 1e6 }
}
const SEARCH_PRICE = 10 / 1000 // $ par recherche web
const priceOf = (model) => MODEL_PRICES[model] || (/haiku-5-5/.test(model || '') ? MODEL_PRICES['claude-haiku-5-5'] : MODEL_PRICES[MODELS.strong])
const usdEur = () => Number(process.env.SACHA_USD_EUR) || 0.92
const monthlyBudgetEur = () => { const v = Number(process.env.SACHA_MONTHLY_BUDGET_EUR); return Number.isFinite(v) && v > 0 ? v : 20 } // décision du 26/12/2026 : 20 € par mois

// Lecteur de pages publiques : identifié, respecte robots.txt.
const USER_AGENT = 'ExadroneSachaBot/1.0 (recherche de l\'adresse de contact professionnelle publique ; respecte robots.txt ; +https://exadrone-enterprise.com/contact)'
const BOT_TOKEN = 'exadronesachabot'

// Sources publiques
const RNIC = {
  dataset: 'https://www.data.gouv.fr/fr/datasets/62da71c068871f4c54258c7c/',
  resource: 'cc062fa7-4a80-449c-ab73-d2856b455ec9', // « Registre d'Immatriculation des Copropriétés T3 2025 - nouveau format »
  label: 'Registre national d\'immatriculation des copropriétés (ANAH, data.gouv.fr)'
}

module.exports = { BASES, ZONES, zoneOfDepartment, departmentOfPostcode, WEIGHTS, CRITERIA_LABELS, NETWORKS, SENDER, fromAddress, replyTo, SCHEDULE, DELIVERABILITY, MODELS, MODEL_PRICES, SEARCH_PRICE, priceOf, usdEur, monthlyBudgetEur, USER_AGENT, BOT_TOKEN, RNIC }
