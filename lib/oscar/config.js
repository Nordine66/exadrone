// Oscar — veille concurrentielle : vocabulaire, mots-clés, poids du score,
// budget. Les poids par défaut sont ici ; Nordine peut les modifier dans
// l'onglet « Concurrents » (agents.config.weights, migration 020).

// Nos mots-clés : chaque service, avec et sans « drone », en France, à Paris /
// Île-de-France et à Perpignan / Pyrénées-Orientales.
const SERVICES = [
  'nettoyage façade', 'nettoyage toiture', 'démoussage toiture', 'nettoyage panneaux solaires',
  'nettoyage vitres en hauteur', 'cartographie photogrammétrie'
]
const LOCATIONS = [
  { key: 'France', suffix: '', user_location: { type: 'approximate', country: 'FR', timezone: 'Europe/Paris' } },
  { key: 'Paris', suffix: ' Paris Île-de-France', user_location: { type: 'approximate', city: 'Paris', region: 'Île-de-France', country: 'FR', timezone: 'Europe/Paris' } },
  { key: 'Perpignan', suffix: ' Perpignan Pyrénées-Orientales', user_location: { type: 'approximate', city: 'Perpignan', region: 'Occitanie', country: 'FR', timezone: 'Europe/Paris' } }
]
function keywordQueries() {
  const out = []
  for (const s of SERVICES) for (const withDrone of [true, false]) for (const loc of LOCATIONS) {
    const base = s === 'cartographie photogrammétrie' ? (withDrone ? 'cartographie photogrammétrie drone' : 'relevé photogrammétrie bâtiment') : (withDrone ? `${s} drone` : s)
    out.push({ query: `${base}${loc.suffix}`.trim(), location: loc.key, user_location: loc.user_location, service: s, drone: withDrone })
  }
  return out // 6 × 2 × 3 = 36 requêtes, un lundi sur deux
}

// Identité du lecteur de pages (règle 2) : clair, avec un moyen de contact.
const USER_AGENT = 'ExadroneOscarBot/1.0 (veille concurrentielle sur pages publiques ; respecte robots.txt ; +https://exadrone-enterprise.com/contact)'
const BOT_TOKEN = 'exadroneoscarbot'
const OWN_DOMAIN = 'exadrone-enterprise.com'

// Annuaires, places de marché, médias, réseaux sociaux, administrations :
// jamais des concurrents (ils peuvent l'être des « canaux », pas des entreprises).
const NOT_COMPETITORS = [
  'pagesjaunes.fr', 'habitatpresto.com', 'travaux.com', 'quotatis.fr', 'starofservice.com', 'ootravaux.fr', 'houzz.fr', 'hellopro.fr',
  'leboncoin.fr', 'facebook.com', 'instagram.com', 'linkedin.com', 'youtube.com', 'tiktok.com', 'x.com', 'twitter.com', 'pinterest.com', 'pinterest.fr',
  'wikipedia.org', 'google.com', 'google.fr', 'societe.com', 'pappers.fr', 'infogreffe.fr', 'verif.com', 'manageo.fr', 'mappy.com', 'yelp.fr',
  'indeed.com', 'fr.indeed.com', 'welcometothejungle.com', 'ouest-france.fr', 'lefigaro.fr', 'leparisien.fr', 'lindependant.fr', 'midilibre.fr', 'ladepeche.fr',
  'service-public.fr', 'legifrance.gouv.fr', 'ecologie.gouv.fr', 'economie.gouv.fr', 'gouv.fr', 'ademe.fr', 'amazon.fr', 'leroymerlin.fr', 'castorama.fr',
  'manomano.fr', 'batiweb.com', 'batiactu.com', 'lemoniteur.fr', 'kompass.com', 'cylex-france.fr', '118712.fr', 'justacote.com', 'trustpilot.com',
  'reddit.com', 'quelleenergie.fr', 'hellowatt.fr', 'effy.fr', 'travaux-toiture.com', 'prix-travaux-m2.com', 'mon-batiment.fr', 'ootravaux.com'
]

// Critères du score (0-100). Poids relatifs : un critère inconnu est retiré du
// calcul (le score est la moyenne pondérée des critères connus).
const DEFAULT_WEIGHTS = {
  services: 15,      // nombre de nos services qu'il propose
  zones: 15,         // couvre Paris/IDF, Perpignan/66, la France entière
  prix: 10,          // publie des prix
  avis: 15,          // note et nombre d'avis Google visibles dans la recherche
  visibilite: 20,    // fréquence d'apparition dans nos recherches (approximation)
  contenu: 10,       // rythme de publication (blog / actualités)
  publicite: 5,      // publicités vues par Nordine dans les bibliothèques publiques
  reseaux: 5,        // présence sur les réseaux sociaux (liens publics du site)
  arguments: 5       // garanties, délais, certifications mis en avant
}
const CRITERIA_LABELS = {
  services: 'Services proposés', zones: 'Zones couvertes', prix: 'Prix publiés', avis: 'Avis Google (visibles en recherche)',
  visibilite: 'Visibilité dans nos recherches (approximation)', contenu: 'Activité de contenu', publicite: 'Publicité visible',
  reseaux: 'Réseaux sociaux', arguments: 'Offres et arguments'
}

// Modèles (décision de Nordine du 24/12/2026) : claude-haiku-5-5 pour la
// détection des changements et les classements de pertinence (recherches,
// tri des candidats, jugement des changements) ; claude-sonnet-5-5 seulement
// pour le score (relevé des faits, avis) et les fiches stratégie.
const MODELS = { light: 'claude-haiku-5-5', strong: 'claude-sonnet-5-5' }

// Coût : tarifs publics en $ par token (Haiku 5.5 : prix des requêtes de moins
// de 100 000 tokens, toujours notre cas) et de l'outil de recherche web
// (10 $ les 1 000 recherches), convertis en euros.
const MODEL_PRICES = {
  'claude-haiku-5-5': { input: 0.10 / 1e6, output: 0.50 / 1e6 },
  'claude-sonnet-5-5': { input: 2 / 1e6, output: 10 / 1e6 }
}
const PRICE = { ...MODEL_PRICES['claude-sonnet-5-5'], search: 10 / 1000 }
// Unknown or dated ID: priced by family, Sonnet when unsure (never under-counted).
const priceOf = (model) => MODEL_PRICES[model] || (/haiku-5-5/.test(model || '') ? MODEL_PRICES['claude-haiku-5-5'] : MODEL_PRICES[MODELS.strong])

// Recherches sur nos mots-clés : toutes les deux semaines (lundi des semaines
// paires comptées depuis le lundi 4 janvier 2027). La « semaine » stockée dans
// competitor_serp est le lundi qui ouvre la quinzaine.
const SEARCH_EVERY_DAYS = 14
const SEARCH_EPOCH = '2027-01-04'
const usdEur = () => Number(process.env.OSCAR_USD_EUR) || 0.92
const monthlyBudgetEur = () => { const v = Number(process.env.OSCAR_MONTHLY_BUDGET_EUR); return Number.isFinite(v) && v > 0 ? v : 15 }

module.exports = { SERVICES, LOCATIONS, keywordQueries, USER_AGENT, BOT_TOKEN, OWN_DOMAIN, NOT_COMPETITORS, DEFAULT_WEIGHTS, CRITERIA_LABELS, MODELS, MODEL_PRICES, PRICE, priceOf, SEARCH_EVERY_DAYS, SEARCH_EPOCH, usdEur, monthlyBudgetEur }
