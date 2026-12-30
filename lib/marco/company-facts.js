// Faits sur Exadrone Enterprise que les agents (Marco, Margaux, Oscar…) peuvent
// affirmer sans autre source
// (décision du 19/12/2026, correction automatique des brouillons).
// Chaque ligne reprend ce qui est déjà publié sur le site et validé par Nordine.
// N'ajoutez une ligne qu'avec son accord : toute autre affirmation sur
// l'entreprise (chantier, client, délai, résultat, chiffre) reste « non étayée ».
const pricing = require('../pricing')

const fmt = (n) => Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ',')

// Certificats du télépilote, aussi donnés à Victoria (chat) et Alice (appels d'offres).
const QUALIFICATIONS_FACT = 'Le télépilote d\'Exadrone est titulaire du BAPD et du CATS (certificats de télépilote à distance) et opère dans le cadre de la réglementation européenne (EASA).'

function companyFacts() {
  return [
    'Le devis est gratuit et sans engagement ; un devis instantané est disponible en ligne.',
    'Les tarifs sont au m², dégressifs selon la surface (grille de prix ci-dessous), avec un forfait minimum de commande de ' + fmt(pricing.config.minimumOrderHT) + ' €. Un devis est valable ' + pricing.config.quoteValidityDays + ' jours.',
    'Un devis précis dépend de la surface, de la hauteur et de l\'accessibilité du bâtiment ; pour les panneaux solaires, aussi du niveau d\'encrassement.',
    'Exadrone intervient partout en France métropolitaine (hors Corse), depuis ses bases de Perpignan et de Paris ; délai habituel : une semaine.',
    // Confirmé par Nordine le 24/12/2026 : il est lui-même titulaire des deux certificats.
    QUALIFICATIONS_FACT,
    'Chaque intervention est couverte par une assurance responsabilité civile professionnelle spécifique à l\'activité aéronautique.',
    'Les traitements de nettoyage sont agréés Certibiocide.',
    'Le nettoyage est réalisé avec un drone Aeotic Aerobotic Spray SR (pression de 140 bars) ; l\'inspection et la cartographie avec un DJI Matrice 4E.',
    'Le télépilote reste au sol, dans un périmètre sécurisé ; ni échafaudage ni nacelle ne sont installés.',
    'À la réception, un contrôle photo avant/après est fait avec le client.',
    'Exadrone n\'a encore aucun chantier publié : aucune référence client, aucun résultat chiffré de chantier ne peut être cité.',
    // Prestations validées par Nordine le 29/12/2026. Prix : « sur devis »
    // seulement, tant qu'ils ne sont pas dans lib/pricing.js (NEW_SERVICES).
    ...NEW_SERVICES.map(s => `Exadrone propose aussi : ${s.label} (prix sur devis).`),
    // Validé par Nordine le 30/12/2026 (organisation des interventions).
    'Exadrone cale la date d\'intervention selon la météo.',
    'Exadrone reporte l\'intervention si la météo est défavorable.',
    // Le DJI Matrice 4E n'a pas de caméra thermique (règle du 29/12/2026).
    'Le DJI Matrice 4E d\'Exadrone n\'a pas de caméra thermique : Exadrone ne fait ni thermographie ni inspection thermique.',
    // Seul chiffre validé sur l'encrassement des panneaux solaires (déjà publié sur /solaire et /faq).
    SOILING_FACT
  ]
}

// Prestations ajoutées le 29/12/2026 : jamais de prix inventé. Tant qu'un prix
// n'est pas dans lib/pricing.js, le texte dit « sur devis » (contrôle du code
// dans lib/marco/workflow.js, contentRuleIssues).
const NEW_SERVICES = [
  { id: 'hydrofuge', label: 'l\'application d\'un hydrofuge après le nettoyage d\'une toiture ou d\'une façade', re: /hydrofug/i },
  { id: 'fenetres_toit', label: 'le nettoyage des fenêtres de toit et des puits de lumière', re: /fen[êe]tres? de toit|puits de lumi[èe]re|velux|lanterneau|skydome|coupole/i },
  { id: 'degriseur', label: 'l\'éclaircissement des bardages bois (dégriseur)', re: /d[ée]gris|[ée]claircissement du bois|bardages? bois|bois gris[ée]/i },
  // Toujours « sur devis », même si lib/pricing.js publie un prix pour les
  // vitrages : le prix des vitrages ne vaut jamais pour une véranda ou une
  // verrière (décision du 30/12/2026).
  { id: 'verriere', label: 'le nettoyage des toitures de véranda et des verrières', re: /v[ée]randa|verri[èe]re/i, alwaysQuote: true }
]

const SOILING_FACT = 'Selon l\'IEA PVPS (rapport 2022, https://iea-pvps.org/wp-content/uploads/2023/01/IEA-PVPS-T13-21-2022-REPORT-Soiling-Losses-PV-Plants.pdf), l\'encrassement coûte en moyenne 3 à 4 % de la production photovoltaïque mondiale, et bien davantage en zone sèche sans nettoyage. C\'est le seul chiffre autorisé sur les pertes dues à l\'encrassement.'

// Prestation nouvelle encore sans prix dans lib/pricing.js.
const pricedIds = () => new Set((pricing.config.services || []).map(s => s.id))
const unpricedNewServices = () => NEW_SERVICES.filter(s => s.alwaysQuote || !pricedIds().has(s.id))

module.exports = { companyFacts, QUALIFICATIONS_FACT, NEW_SERVICES, SOILING_FACT, unpricedNewServices }
