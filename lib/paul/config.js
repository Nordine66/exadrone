// Paul — partenariats B2B avec les entreprises qui ont déjà les clients :
// installateurs photovoltaïques (RGE), couvreurs, étancheurs, peintres et
// façadiers, nettoyage spécialisé, maintenance de bâtiments. Réglages en un seul
// endroit : métiers (codes NAF), zones, poids du score, expéditeur, horaires,
// budget. Règles (B2B, comme Sacha) : coordonnées professionnelles publiées par
// l'entreprise elle-même, message lié à son métier, expéditeur identifié,
// désinscription en un clic, désinscriptions gardées pour toujours, opposition
// SIRENE respectée, jamais de particulier ni d'entrepreneur individuel.

// ── Métiers visés ────────────────────────────────────────────────────────────
// fit : intérêt du métier pour un partenariat (0-1). offer : ce que leurs
// clients leur demandent et que nous faisons par drone.
const ACTIVITIES = {
  solaire: { label: 'Installateur photovoltaïque (RGE)', source: 'rge', rgeDomain: 'Panneaux solaires photovoltaïques', naf: [], fit: 1, offer: 'le nettoyage des panneaux solaires de leurs clients (après la pose, puis chaque année)', trade: /photovolta|solaire|panneau|énergie|energie|rge|qualipv/i },
  couverture: { label: 'Couvreur', source: 'sirene', naf: ['43.91B'], fit: 1, offer: 'le nettoyage et le démoussage des toitures de leurs clients (avant ou après travaux, ou en entretien)', trade: /couvreur|couverture|toiture|toit|zinguerie|charpent|démoussage|demoussage/i },
  etancheite: { label: 'Étanchéité', source: 'sirene', naf: ['43.99A'], fit: 0.8, offer: 'le nettoyage des toitures-terrasses et des toitures de leurs clients', trade: /étanch|etanch|toiture|terrasse|couverture/i },
  peinture: { label: 'Peinture et ravalement de façade', source: 'sirene', naf: ['43.34Z'], fit: 0.85, offer: 'le nettoyage des façades en hauteur (avant un ravalement ou en entretien), sans échafaudage', trade: /peinture|peintre|façade|facade|ravalement|décoration|decoration|revêtement|revetement/i },
  nettoyage: { label: 'Nettoyage spécialisé', source: 'sirene', naf: ['81.22Z'], fit: 0.9, offer: 'les nettoyages en hauteur qu\'ils ne font pas eux-mêmes (façades, toitures, vitres en hauteur, panneaux solaires)', trade: /nettoyage|propreté|proprete|entretien|vitre|vitrerie|hygiène|hygiene/i },
  maintenance: { label: 'Maintenance et services aux bâtiments', source: 'sirene', naf: ['81.10Z'], fit: 0.7, offer: 'le nettoyage en hauteur des bâtiments qu\'ils entretiennent (façades, toitures, vitres, panneaux solaires)', trade: /maintenance|multiservice|multi-service|entretien|facility|services? aux|bâtiment|batiment/i }
}

// Répartition d'un lot de nouvelles cibles entre les métiers (somme = 1).
const MIX = { solaire: 0.28, couverture: 0.24, peinture: 0.16, nettoyage: 0.16, maintenance: 0.1, etancheite: 0.06 }

// ── Zones (règle 2 du brief : Île-de-France d'abord, puis Pyrénées-Orientales
// et Occitanie, puis les autres grandes villes) ────────────────────────────────
const BASES = { paris: { name: 'Paris', lat: 48.8566, lng: 2.3522 }, perpignan: { name: 'Perpignan', lat: 42.6887, lng: 2.8948 } }
const ZONES = {
  idf: { label: 'Île-de-France', departments: ['75', '92', '93', '94', '77', '78', '91', '95'], weight: 1 },
  po: { label: 'Pyrénées-Orientales', departments: ['66'], weight: 0.9 },
  occitanie: { label: 'Occitanie', departments: ['11', '34', '31', '30', '09', '81', '82', '12', '46', '32', '65', '48'], weight: 0.7 },
  villes: { label: 'Autres grandes villes', departments: ['69', '13', '33', '44', '59', '67', '06'], weight: 0.45 }
}
const zoneOfDepartment = (dep) => Object.keys(ZONES).find(z => ZONES[z].departments.includes(String(dep))) || null
const departmentOfPostcode = (cp) => { const s = String(cp || '').trim(); return /^\d{5}$/.test(s) ? (s.startsWith('97') ? s.slice(0, 3) : s.slice(0, 2)) : null }

// ── Score (0-100), poids visibles dans l'onglet « Paul » ───────────────────────
const WEIGHTS = {
  activite: 35,   // métier le plus proche de nos prestations
  taille: 20,     // effectif salarié (SIRENE) : une équipe de 3 à 49 personnes a des clients et sous-traite
  proximite: 30,  // Île-de-France, puis Pyrénées-Orientales, Occitanie, grandes villes ; distance à la base la plus proche
  rge_solaire: 15 // qualifié RGE photovoltaïque (en premier pour l'offre solaire)
}
const CRITERIA_LABELS = { activite: 'Métier', taille: 'Taille (salariés)', proximite: 'Proximité de nos bases', rge_solaire: 'RGE photovoltaïque' }

// Tranches d'effectif SIRENE → libellé et note de taille.
const SIZE = {
  NN: ['non renseigné', 0.3], '00': ['0 salarié', 0.25], '01': ['1 ou 2 salariés', 0.55], '02': ['3 à 5 salariés', 0.85], '03': ['6 à 9 salariés', 1],
  11: ['10 à 19 salariés', 1], 12: ['20 à 49 salariés', 0.95], 21: ['50 à 99 salariés', 0.8], 22: ['100 à 199 salariés', 0.65], 31: ['200 à 249 salariés', 0.5],
  32: ['250 à 499 salariés', 0.45], 41: ['500 à 999 salariés', 0.4], 42: ['1 000 à 1 999 salariés', 0.35], 51: ['2 000 à 4 999 salariés', 0.3], 52: ['5 000 à 9 999 salariés', 0.3], 53: ['10 000 salariés et plus', 0.3]
}
// Recherche SIRENE : entreprises employeuses seulement (elles ont des chantiers et des clients).
const EMPLOYER_RANGES = ['01', '02', '03', '11', '12', '21', '22', '31', '32']

// ── Expéditeur (règle 3 : clairement identifié) ─────────────────────────────────
const SENDER = {
  name: 'Nordine',
  company: 'Exadrone Enterprise',
  phone: '06 71 31 27 06',
  site: 'https://exadrone-enterprise.com'
}
// Règle 4 : envoi depuis le sous-domaine de prospection une fois vérifié dans
// Resend (PROSPECT_FROM, ex. « Nordine - Exadrone Enterprise <nordine@prospection.exadrone-enterprise.com> »).
// Tant qu'il n'est pas réglé : rien ne part vers un partenaire (mode test seulement).
const prospectFrom = () => String(process.env.PROSPECT_FROM || '').trim() || null
const fromAddress = () => prospectFrom() || `${SENDER.name} - ${SENDER.company} <contact@exadrone-enterprise.com>`
const replyTo = () => process.env.PROSPECT_REPLY_TO || 'contact@exadrone-enterprise.com'

// ── Envois (règle 5 du brief) ──────────────────────────────────────────────────
const SCHEDULE = {
  days: [1, 2, 3, 4],           // lundi → jeudi
  start: '08:30', end: '11:30', // heure de Paris
  minGapMinutes: 4,             // espacement aléatoire, jamais deux envois à moins de 4 min
  validationDraftsPerDay: 20,   // mode validation : 20 brouillons par jour, approuvés dans l'onglet « Paul »
  autoMaxPerDay: 25,            // mode automatique (activé par Nordine) : 25 nouveaux emails par jour au plus
  followupAfterDays: 7          // une seule relance, 7 jours après, sans réponse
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
const usdEur = () => Number(process.env.PAUL_USD_EUR || process.env.MARGAUX_USD_EUR) || 0.92
const monthlyBudgetEur = () => { const v = Number(process.env.PAUL_MONTHLY_BUDGET_EUR); return Number.isFinite(v) && v > 0 ? v : 15 }

// Lecteur de pages publiques : identifié, respecte robots.txt.
const USER_AGENT = 'ExadronePaulBot/1.0 (recherche de l\'adresse de contact professionnelle publique ; respecte robots.txt ; +https://exadrone-enterprise.com/contact)'
const BOT_TOKEN = 'exadronepaulbot'

const RGE = {
  api: 'https://data.ademe.fr/data-fair/api/v1/datasets/liste-des-entreprises-rge-2/lines',
  dataset: 'https://data.ademe.fr/datasets/liste-des-entreprises-rge-2',
  label: 'Liste des entreprises RGE (ADEME / France Rénov\')'
}

// Entreprises hors cible repérées à l'essai du 29/12/2026 : jamais contactées.
// (Le bouton « Exclure » de l'onglet Paul fait la même chose pour les suivantes.)
const EXCLUDED_SIRENS = {
  '528655202': 'IPS&CPS (emballage industriel) : hors cible',
  '798191904': 'Talk : hors cible',
  '807700653': 'SRO Race Centre (sport automobile) : hors cible'
}

module.exports = { EXCLUDED_SIRENS, ACTIVITIES, MIX, BASES, ZONES, zoneOfDepartment, departmentOfPostcode, WEIGHTS, CRITERIA_LABELS, SIZE, EMPLOYER_RANGES, SENDER, prospectFrom, fromAddress, replyTo, SCHEDULE, DELIVERABILITY, MODELS, MODEL_PRICES, SEARCH_PRICE, priceOf, usdEur, monthlyBudgetEur, USER_AGENT, BOT_TOKEN, RGE }
