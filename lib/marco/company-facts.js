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
    'Exadrone n\'a encore aucun chantier publié : aucune référence client, aucun résultat chiffré de chantier ne peut être cité.'
  ]
}

module.exports = { companyFacts, QUALIFICATIONS_FACT }
