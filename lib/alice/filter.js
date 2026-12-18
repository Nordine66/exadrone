// Alice's code filter, run before any AI call: what a human would discard in
// one glance never reaches Claude (cost) and every rejection has a reason.
// Pure functions, no network.

// Accent- and case-insensitive text: « Façade » and « facade » match alike.
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ')

// Nordine's keyword list (matched on the normalized title + descriptors).
const KEYWORDS = [
  ['nettoyage de façade', /nettoyage\s+(?:et\s+\w+\s+)?(?:de\s+|des\s+|du\s+)?(?:la\s+|les\s+)?facades?/],
  ['ravalement', /ravalement/],
  ['démoussage', /demoussage|anti[\s-]?mousse/],
  ['entretien de toiture', /entretien\s+(?:des\s+|de\s+|du\s+)?(?:la\s+|les\s+)?(?:toitures?|couvertures?)/],
  ['nettoyage de toiture', /nettoyage\s+(?:et\s+\w+\s+)?(?:de\s+|des\s+|du\s+)?(?:la\s+|les\s+)?(?:toitures?|couvertures?)/],
  ['bardage', /bardages?/],
  ['vitrerie', /vitrerie/],
  // « nettoyage des vitres », also « nettoyage et entretien des locaux et des vitres »
  ['nettoyage de vitres', /(?:nettoyage|lavage)\s+(?:\w+\s+){0,6}?(?:de\s+|des\s+)?(?:la\s+|les\s+)?(?:vitres|vitrages|surfaces\s+vitrees|baies\s+vitrees)\b/],
  ['panneaux photovoltaïques', /(?:panneaux?|modules?|centrales?|installations?)\s+(?:solaires?\s+)?photovoltaiques?/],
  ['inspection par drone', /inspection\s+par\s+drones?/],
  ['drone', /\bdrones?\b/],
  ['travaux en hauteur', /travaux\s+en\s+hauteur/],
  ['entretien du patrimoine bâti', /entretien\s+du\s+patrimoine\s+bati/],
  ['monument historique', /monuments?\s+historiques?/]
]
// Strong = Exadrone's own trades; a "weak" match alone (vitrerie, vitres)
// can be dropped by an exclusion rule.
const STRONG = new Set(['entretien de toiture', 'nettoyage de façade', 'ravalement', 'démoussage', 'nettoyage de toiture', 'bardage', 'panneaux photovoltaïques', 'inspection par drone', 'drone', 'travaux en hauteur', 'entretien du patrimoine bâti', 'monument historique'])

// CPV 2008 codes checked one by one against the official list
// (cpv_2008_ver_2013.xlsx, ted.europa.eu, French labels).
const CPV_RELEVANT = {
  45452000: 'Travaux de nettoyage extérieur de bâtiments',
  45452100: 'Nettoyage, au sable, des parties extérieures des bâtiments',
  45443000: 'Travaux de façade',
  45262650: 'Travaux de bardage',
  45261900: 'Réparation et entretien de toiture',
  45261920: "Travaux d'entretien de toiture",
  45441000: 'Travaux de vitrerie',
  90911200: 'Services de nettoyage de bâtiments',
  90911300: 'Services de nettoyage de vitres',
  90690000: "Services d'enlèvement des graffitis",
  71315400: "Services d'inspection et de vérification de bâtiment",
  71631000: "Services d'inspection technique",
  71355100: 'Services de photogrammétrie',
  71354200: 'Services de cartographie aérienne',
  79961200: 'Services de photographie aérienne',
  92522200: 'Services de conservation des monuments historiques'
}
// Works codes also used for new-build lots (a façade or cladding lot of a
// construction project): they count only next to a cleaning/upkeep word.
const CPV_WORKS = new Set(['45443000', '45262650', '45441000', '45261900'])
const UPKEEP_WORD = /nettoyage|entretien|demoussage|ravalement|maintenance|lavage|traitement|hydrogommage|decapage|graffiti/
// Generic inspection codes (electrical checks, sewer CCTV…): only with a
// building-envelope or aerial word.
const CPV_INSPECTION = new Set(['71631000', '71315400'])
const ENVELOPE_WORD = /toiture|couverture|facade|clocher|eglise|charpente|drone|aerien|thermograph|photogramm|ouvrages?\s+d\s+art/

const CPV_EXCLUDED = {
  90919000: 'Nettoyage de bureaux / écoles',
  90919200: 'Services de nettoyage de bureaux',
  90919300: 'Services de nettoyage des écoles',
  90610000: 'Services de voirie et de balayage des rues',
  90612000: 'Services de balayage des rues',
  35613000: 'Véhicules aériens sans pilote (achat)',
  34711200: 'Aéronefs sans pilote (achat)',
  9331200: 'Modules solaires photovoltaïques (fourniture)'
}

const EXCLUSIONS = [
  ['nettoyage courant des locaux', /(?:nettoyage|entretien|proprete|hygiene)\s+(?:courant\s+|quotidien\s+|journalier\s+|regulier\s+)?(?:et\s+\w+\s+)?(?:des\s+|de\s+|du\s+)?(?:locaux|bureaux|ecoles?|batiments\s+communaux\s+et\s+locaux)|bionettoyage|\bmenage\b|prestations?\s+de\s+nettoyage\s+(?:des\s+|de\s+)?(?:locaux|bureaux)/],
  ['nettoyage de voirie', /balayage|nettoiement|proprete\s+urbaine|nettoyage\s+(?:des\s+)?(?:rues|voies|voiries?|espaces\s+publics|plages|avaloirs)|collecte\s+des\s+dechets/],
  ["achat ou location de drone", /(?:acquisition|achat|fourniture|location|livraison)\s+(?:d\s+|de\s+|des\s+|du\s+)?(?:un\s+|une\s+|\d+\s+)?(?:drones?|aeronefs?\s+sans|systemes?\s+de\s+drones?|vecteurs?\s+aeriens)|anti[\s-]?drones?|lutte\s+contre\s+les\s+drones|detection\s+de\s+drones/],
  ['véhicules / textile', /nettoyage\s+(?:des\s+)?(?:vehicules|bus|trains|rames|textiles?|linge|vetements)|blanchisserie|pare[\s-]?brise|vitrages?\s+automobiles?/],
  ['achat de matériel photovoltaïque', /(?:achat|acquisition|fourniture)\s+(?:de\s+|des\s+|d\s+)?(?:\w+\s+)?(?:kits?|panneaux|modules?)\s+(?:\w+\s+)?photovoltaiques?/],
  ['spectacle de drones', /spectacle|drones?\s+lumineux|show\s+(?:de\s+)?drones?/],
  ['installation photovoltaïque (pas de nettoyage)', /^(?!.*(?:nettoyage|entretien|maintenance|lavage)).*(?:installations?\s+photovoltaiques?|travaux\s+photovoltaiques?|solarisation|centrales?\s+solaires?)/],
  ['fourniture / pose de panneaux solaires', /(?:fourniture|installation|pose|construction|realisation)\s+(?:et\s+(?:pose|installation)\s+)?(?:d\s+|de\s+|des\s+|d\s+une\s+)?(?:\w+\s+)?(?:panneaux|centrales?|installations?|ombrieres?)\s+(?:solaires?\s+)?photovoltaiques?/]
]

const CORSICA = new Set(['2A', '2B', '20'])
const isOverseas = (d) => /^9[78]\d$/.test(d)
// Place of work named in the title while BOAMP lists the buyer's head-office
// department too (e.g. an IRD contract in Cayenne listed under 13, 973, 75).
const OUTSIDE_ZONE_WORD = /\b(?:guyane|cayenne|kourou|martinique|fort de france|guadeloupe|pointe a pitre|basse terre|la reunion|ile de la reunion|saint denis de la reunion|mayotte|mamoudzou|polynesie|papeete|nouvelle caledonie|noumea|saint pierre et miquelon|wallis|saint martin|saint barthelemy|corse|ajaccio|bastia)\b/

// « 2026-12-18T11:00:00+00:00 » → « 18/12/2026 à 12 h 00 » (heure de Paris)
function frDeadline(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10)
  const date = d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })
  const time = d.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', ' h ')
  return `${date} à ${time}`
}

function matchKeywords(text) {
  const t = norm(text)
  return KEYWORDS.filter(([, re]) => re.test(t)).map(([label]) => label)
}

/**
 * @returns {{ keep: boolean, kind: 'tender'|'award'|'correction'|'cancellation'|'other', reasons: string[], keywords: string[], cpv: string[] }}
 */
function classify(n, now = new Date()) {
  const reasons = []
  const title = `${n.objet} ${(n.descripteurs || []).join(' ')}`
  const keywords = matchKeywords(title)
  const t = norm(title)
  const cpv = (n.cpv || []).filter(c => CPV_RELEVANT[Number(c)])
    .filter(c => !CPV_WORKS.has(c) || UPKEEP_WORD.test(t))
    .filter(c => !CPV_INSPECTION.has(c) || ENVELOPE_WORD.test(t))
    .map(c => `${c} ${CPV_RELEVANT[Number(c)]}`)
  const cpvExcluded = (n.cpv || []).filter(c => CPV_EXCLUDED[Number(c)])
  const strong = keywords.some(k => STRONG.has(k)) || cpv.some(c => !/^(90911200|90911300|45441000)/.test(c))

  const kind = n.nature === 'ATTRIBUTION' ? 'award'
    : n.nature === 'RECTIFICATIF' || n.nature === 'MODIFICATION' || n.etat === 'RECTIFICATIF' ? 'correction'
    : n.nature === 'ANNULATION' || n.etat === 'ANNULATION' ? 'cancellation'
    : n.nature === 'APPEL_OFFRE' ? 'tender' : 'other'

  // Reasons, most decisive first: zone, deadline, then trade.
  const zone = []
  const timing = []
  const trade = []
  if (kind === 'other') trade.push(`Type d'avis non traité (${n.nature})`)

  const deps = n.departments || []
  if (deps.length && deps.every(d => CORSICA.has(d) || isOverseas(d))) zone.push(`Hors zone : ${deps.map(d => CORSICA.has(d) ? `Corse (${d})` : `outre-mer (${d})`).join(', ')}`)
  else {
    const place = norm(n.objet).match(OUTSIDE_ZONE_WORD)
    if (place) zone.push(`Hors zone : chantier situé « ${place[0]} » d'après l'objet (départements listés : ${deps.join(', ') || 'Non précisé'})`)
  }

  if (kind === 'tender' && n.deadline && new Date(n.deadline) <= now) timing.push(`Date limite dépassée : ${frDeadline(n.deadline)}`)

  if (!keywords.length && !cpv.length) {
    const worksOnly = (n.cpv || []).some(c => CPV_WORKS.has(c) || CPV_INSPECTION.has(c))
    trade.push(worksOnly
      ? "Travaux neufs ou contrôle réglementaire : seul un code CPV de lot (façade, bardage, toiture, inspection) rappelle Exadrone, sans nettoyage ni entretien demandé"
      : "Aucun métier Exadrone dans l'objet (nettoyage de façade, de toiture, de vitres, démoussage, bardage, solaire, drone, travaux en hauteur…) ni code CPV correspondant")
  }
  const excluded = []
  for (const [label, re] of EXCLUSIONS) {
    if (!re.test(t)) continue
    // A façade/roof/drone keyword survives a generic exclusion, except a
    // drone purchase or a panel installation, which are never Exadrone's job.
    if (strong && !/drone|panneaux|photovolta/.test(label)) continue
    excluded.push(label)
  }
  if (excluded.length) trade.push(`Hors métier : ${excluded.join(', ')}`)
  if (cpvExcluded.length && !strong) trade.push(`CPV hors métier : ${cpvExcluded.map(c => CPV_EXCLUDED[Number(c)]).join(', ')}`)

  reasons.push(...zone, ...timing, ...trade)
  return { keep: !reasons.length, kind, reasons, keywords, cpv }
}

// ODSQL where clause sent to BOAMP: broad on purpose (the code above decides).
function serverWhere(fromDate, toDate = null) {
  const likes = ['façade', 'facade', 'ravalement', 'démoussage', 'demoussage', 'toiture', 'couverture', 'bardage', 'vitrerie', 'vitres', 'vitrage', 'photovolta', 'drone', 'travaux en hauteur', 'patrimoine bâti', 'patrimoine bati', 'monument historique', 'monuments historiques']
    .map(k => `objet like "*${k}*"`)
  const cpvLikes = Object.keys(CPV_RELEVANT).map(c => `donnees like "*${c}*"`)
  const natures = ['APPEL_OFFRE', 'ATTRIBUTION', 'RECTIFICATIF', 'MODIFICATION', 'ANNULATION'].map(x => `"${x}"`).join(', ')
  return `dateparution >= "${fromDate}"${toDate ? ` and dateparution <= "${toDate}"` : ''} and nature in (${natures}) and (${[...likes, ...cpvLikes].join(' or ')})`
}

module.exports = { norm, KEYWORDS, CPV_RELEVANT, CPV_EXCLUDED, classify, matchKeywords, serverWhere, isOverseas, CORSICA, frDeadline }
