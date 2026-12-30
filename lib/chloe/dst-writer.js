// Chloé — premier email aux services techniques d'une commune (règle du
// 30/12/2026) : moins de 110 mots, un seul bénéfice pour les bâtiments
// publics, faits validés seulement, et toujours la même question finale.
// L'origine de l'adresse, la politique de confidentialité et la
// désinscription en un clic sont ajoutées par le code (pied d'email), jamais
// laissées à l'IA.
const { callClaude } = require('../claude')

const QUESTION = 'Avez-vous un bâtiment communal à nettoyer ou à démousser en 2027 ?'
const MAX_WORDS = 110
const PRIVACY_URL = 'https://exadrone-enterprise.com/politique-de-confidentialite.html'

// Faits que Chloé peut affirmer (repris de lib/marco/company-facts.js).
const FACTS = [
  'Exadrone Enterprise nettoie et démousse par drone les toitures, façades, bardages, vitres en hauteur et panneaux solaires.',
  'Le télépilote reste au sol, dans un périmètre sécurisé ; ni échafaudage ni nacelle ne sont installés : aucun agent ne monte en hauteur.',
  'Exadrone intervient partout en France métropolitaine (hors Corse), depuis ses bases de Perpignan et de Paris.',
  'Le devis est gratuit et sans engagement.',
  'Exadrone cale la date d\'intervention selon la météo et la reporte si la météo est défavorable.',
  'Chaque intervention est couverte par une assurance responsabilité civile professionnelle spécifique à l\'activité aéronautique.'
]

const SYSTEM = `Tu es Chloé, chargée des relations avec les collectivités chez Exadrone Enterprise. Tu écris le premier email au service technique d'une commune.

Faits autorisés (aucun autre : pas de client, de chantier, de chiffre, de délai, de prix) :
${FACTS.map(f => `- ${f}`).join('\n')}

Règles :
- Moins de ${MAX_WORDS} mots au total, « Bonjour… » compris. Deux ou trois paragraphes courts, aucune liste.
- Dans l'ordre : qui tu es (Chloé, Exadrone Enterprise, nettoyage par drone) ; pourquoi tu écris (l'entretien des bâtiments communaux : écoles, gymnases, églises, mairie) ; UN SEUL bénéfice pour un bâtiment public, tiré des faits (par exemple : ni échafaudage ni nacelle, aucun agent en hauteur) ; le devis gratuit.
- Dernière phrase, mot pour mot : « ${QUESTION} ». Aucune autre question dans l'email.
- Salutation : si <interlocuteur> donne un nom, « Bonjour <ce nom tel quel>, » (jamais Madame, Monsieur, M. ni Mme) ; si le type est « générale », la première phrase après « Bonjour, » est « Merci de transmettre ce message au Directeur des services techniques. » (une phrase affirmative, jamais une question) ; sinon « Bonjour, » et tu t'adresses aux services techniques.
- Si <deja_contactee> est vrai : la commune a déjà reçu un email d'Exadrone à l'adresse générale de la mairie. Dis-le en une phrase simple (« Nous avions déjà écrit à la mairie ; je m'adresse cette fois directement à vos services techniques. »), sans dire quand, sans reprocher l'absence de réponse.
- Vouvoiement, ton institutionnel, mots simples ; jamais « n'hésitez pas », « je me permets », superlatif ni compliment. N'invente rien sur la commune (pas de bâtiment cité comme s'il était à elle).
- Aucun lien, aucun numéro de téléphone, aucune signature : ils sont ajoutés automatiquement.
- Objet : moins de 50 caractères, sans chiffre ni point d'exclamation (ex. « Entretien de vos bâtiments communaux »).`

const SCHEMA = { type: 'object', additionalProperties: false, required: ['objet', 'texte'], properties: { objet: { type: 'string' }, texte: { type: 'string', description: 'Corps du message en texte brut, paragraphes séparés par une ligne vide, sans signature' } } }

const words = (s) => String(s || '').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length
const FORBIDDEN = /\b(nos clients|références?|chantiers? réalisés?|déjà (équipé|travaillé)|leader|n°\s?1|garanti(e|s)? \d|n'hésitez|je me permets)\b/i

function checkDraft(d, ctx = {}) {
  const issues = []
  const text = String(d.texte || '').trim()
  if (words(text) >= MAX_WORDS) issues.push(`${words(text)} mots (moins de ${MAX_WORDS} demandés)`)
  if (!text.endsWith(QUESTION)) issues.push(`ne se termine pas par la question « ${QUESTION} »`)
  if ((text.match(/\?/g) || []).length !== 1) issues.push('une seule question attendue')
  if (!/^bonjour/i.test(text)) issues.push('ne commence pas par « Bonjour »')
  if (/\b(madame|monsieur|mme)\b|\bM\. ?[A-ZÉ]/i.test(text)) issues.push('« Madame » ou « Monsieur » : écrire le nom tel quel')
  if (ctx.type === 'd' && !/directeur des services techniques/i.test(text)) issues.push('adresse générale : demander de transmettre au Directeur des services techniques')
  if (ctx.deja_contactee && !/(déjà|avions|avons) (écrit|contacté)|écrit à la mairie/i.test(text)) issues.push('ne dit pas que la mairie a déjà reçu un email')
  if (/https?:\/\/|www\.|\b0\d[\s.]?\d\d/i.test(text)) issues.push('lien ou téléphone dans le texte')
  if (/[%€]|\d{2,}/.test(text.replace(/2027/g, '')) || /[\d!]/.test(String(d.objet || ''))) issues.push('chiffre, prix ou pourcentage non validé')
  if (FORBIDDEN.test(text)) issues.push('formule interdite ou affirmation non étayée')
  if (String(d.objet || '').length >= 50) issues.push('objet trop long')
  return issues.length ? issues.join(' ; ') : null
}

// commune : { nom }, contact : { type a|b|c|d, nom, fonction }, deja_contactee : bool
async function writeEmail(commune, contact, { dejaContactee = false, supabase = null, meter = null } = {}) {
  const typeLabel = { a: 'services techniques', b: 'services techniques (avis de marché)', c: 'nominative', d: 'générale' }[contact.type]
  const input = `<commune>${commune.nom}</commune>\n<type_adresse>${typeLabel}</type_adresse>${contact.type === 'c' && contact.nom ? `\n<interlocuteur>${JSON.stringify({ nom: contact.nom, fonction: contact.fonction })}</interlocuteur>` : ''}\n<deja_contactee>${dejaContactee}</deja_contactee>`
  let feedback = ''
  let last = null
  for (let attempt = 0; attempt < 2; attempt++) {
    meter?.guard?.(0.02)
    const { text, usage, model } = await callClaude({ agent: 'chloe', supabase, timeoutMs: 90000, params: { max_tokens: 2000, output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } }, system: SYSTEM, messages: [{ role: 'user', content: `${input}\n\nÉcris l'email.${feedback}` }] } })
    meter?.add?.(usage, 0, model)
    const d = JSON.parse(text)
    d.objet = String(d.objet || '').trim(); d.texte = String(d.texte || '').trim()
    const check = checkDraft(d, { type: contact.type, deja_contactee: dejaContactee })
    last = { ...d, check, model }
    if (!check) break
    feedback = `\n\nTon brouillon précédent ne respectait pas ces règles : ${check}. Corrige-le.`
  }
  // L'adresse générale arrive à l'accueil : l'objet dit tout de suite pour qui.
  if (contact.type === 'd' && !/services techniques/i.test(last.objet)) last.objet = `À l'attention du Directeur des services techniques — ${last.objet}`
  return last
}

// Ligne d'origine du pied d'email : où l'adresse a été trouvée, et la
// politique de confidentialité (en texte et en HTML).
function originLine(sourceUrl) {
  const where = /lannuaire\.service-public/.test(sourceUrl || '')
    ? 'l\'annuaire officiel de l\'administration (service-public.fr)'
    : /boamp\.fr/.test(sourceUrl || '') ? `un avis de marché public publié au BOAMP : ${sourceUrl}` : `cette page publique de votre commune : ${sourceUrl}`
  return {
    text: `Votre adresse figure sur ${where}. Données traitées selon notre politique de confidentialité : ${PRIVACY_URL}`,
    html: `Votre adresse figure sur ${where.replace(/(https?:\/\/\S+)/, '<a href="$1" style="color:#94a3b8">$1</a>')}. Données traitées selon notre <a href="${PRIVACY_URL}" style="color:#94a3b8">politique de confidentialité</a>.`
  }
}

const toHtml = (texte) => String(texte).split(/\n\s*\n/).map(p => `<p>${p.trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>`).join('\n')

module.exports = { writeEmail, checkDraft, originLine, toHtml, words, QUESTION, MAX_WORDS, SYSTEM, FACTS, PRIVACY_URL }
