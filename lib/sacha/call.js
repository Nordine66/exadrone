// Sacha — liste « À appeler » : syndics sans adresse générique publiée mais
// avec un standard publié sur leur site. Script d'appel de 30 secondes écrit
// par le code (aucun appel IA) avec les seuls faits validés
// (lib/marco/company-facts.js) et les données publiques du syndic (registre).
// Jamais de formulaire de contact, jamais d'adresse nominative.
const { SENDER, BASES } = require('./config')

const DEP_NAMES = { 75: 'Paris', 77: 'la Seine-et-Marne', 78: 'les Yvelines', 91: "l'Essonne", 92: 'les Hauts-de-Seine', 93: 'la Seine-Saint-Denis', 94: 'le Val-de-Marne', 95: "le Val-d'Oise", 66: 'les Pyrénées-Orientales', 11: "l'Aude", 34: "l'Hérault", 31: 'la Haute-Garonne', 30: 'le Gard', '09': "l'Ariège", 81: 'le Tarn', 82: 'le Tarn-et-Garonne', 12: "l'Aveyron", 46: 'le Lot', 32: 'le Gers', 65: 'les Hautes-Pyrénées', 48: 'la Lozère' }

function areaText(t) {
  const deps = Object.entries(t.by_department || {}).sort((a, b) => b[1] - a[1]).map(([d]) => DEP_NAMES[d] || `le ${d}`).slice(0, 2)
  return deps.length ? deps.join(' et ') : (t.office_commune || 'votre secteur')
}
const baseName = (t) => (t.nearest_base || (t.zone === 'idf' ? 'Paris' : 'Perpignan'))

/** ~75 mots, 30 secondes à voix posée. */
function callScript(t) {
  const copros = t.copros ? `${t.copros} copropriété${t.copros > 1 ? 's' : ''}` : 'des copropriétés'
  return [
    `Bonjour, ${SENDER.name}, d'${SENDER.company}. Je souhaiterais parler à la personne qui s'occupe des travaux d'entretien des copropriétés, s'il vous plaît.`,
    `Vous gérez ${copros} dans ${areaText(t)} : nous nettoyons par drone les façades, toitures, vitres en hauteur et panneaux solaires, depuis le sol, sans échafaudage ni nacelle.`,
    `Nous intervenons depuis notre base de ${baseName(t)}, le devis est gratuit et sans engagement.`,
    `Avez-vous un immeuble pour lequel un nettoyage est envisagé ? Sinon, à quelle adresse puis-je vous envoyer une présentation ?`
  ].join('\n')
}
const SCRIPT_SOURCES = 'Copropriétés : registre national des copropriétés (RNIC). Services, méthode (télépilote au sol, ni échafaudage ni nacelle), bases et devis gratuit : faits validés (lib/marco/company-facts.js).'

/** Affaire pour le pipeline de Margaux, action suivante « Appeler ». */
function callDeal(t, { now = new Date() } = {}) {
  return {
    source: 'sacha', source_id: t.id, channel: 'sacha', company_type: t.kind === 'bailleur' ? 'bailleur' : 'syndic',
    title: `${t.name} — à appeler (Sacha)`, contact_phone: t.phone, city: t.office_commune || null, department: t.department || null,
    stage: 'Nouveau', lead_at: now.toISOString(), next_action: 'Appeler', next_action_due: now.toISOString().slice(0, 10),
    notes: `Standard publié : ${t.phone} (source : ${t.phone_source_url}).\n${t.copros || '—'} copropriété(s) gérée(s) (registre national des copropriétés).\n\nScript (30 s) :\n${callScript(t)}`
  }
}

module.exports = { callScript, callDeal, SCRIPT_SOURCES, areaText }
