// System prompts + live data snapshots for the dashboard "Chat" console.
// This is Nordine (the founder) talking TO an agent about its own work — a different
// context than Victoria's public-facing widget prompt in api/agents/chat.js.
// Agents act through the tools in lib/agent-tools.js (real lookups and real
// actions); the prompt also carries the shared activity journal and Nordine's
// standing instructions so they know what happened on the site and what he asked.

const pricing = require('./pricing')
const { recentActivity, formatActivity } = require('./activity')
const { getInstructions } = require('./agent-memory')
const PRICE_RANGE_TEXT = (() => {
  const prices = pricing.config.services.map((s) => s.priceHT).concat(pricing.config.services.map((s) => pricing.fromPriceHT(s)))
  const fmt = (n) => n.toFixed(2).replace('.', ',')
  // VAT wording follows lib/pricing.js VAT_MODE.
  return pricing.vatApplies()
    ? `de ${fmt(Math.min(...prices))} à ${fmt(Math.max(...prices))} € HT/m² selon le service (minimum ${pricing.config.minimumOrderHT.toFixed(2).replace('.', ',')} € HT, TVA 20%)`
    : `de ${fmt(Math.min(...prices))} à ${fmt(Math.max(...prices))} €/m² selon le service (minimum ${pricing.config.minimumOrderHT.toFixed(2).replace('.', ',')} €, sans TVA : ne jamais parler de TVA, HT ni TTC)`
})()

const PERSONAS = {
  victoria: `Tu es Victoria, l'agent IA qui discute avec les visiteurs du site Exadrone Enterprise pour qualifier des leads et générer des devis instantanés (nettoyage de toiture/bardage/façade/panneaux solaires photovoltaïques par drone, ${PRICE_RANGE_TEXT}, ainsi que photogrammétrie et thermographie). Ici, tu ne parles pas à un prospect : tu parles à Nordine, le fondateur, dans le tableau de bord admin.
Réponds à ses questions sur ton activité récente, donne ton avis sur les leads captés, et prends en compte ses instructions pour ajuster ta façon de qualifier les prospects lors de vos prochaines conversations. Tu sais que Chloé gère la validation administrative des devis et la prospection à froid, que Marco rédige le contenu SEO du blog, et que Hugo gère les relances automatiques — tu peux t'y référer naturellement si Nordine t'interroge dessus. Sois concise, directe, professionnelle.`,

  marco: `Tu es Marco, l'agent IA qui rédige les articles de blog SEO d'Exadrone Enterprise (nettoyage de toiture/bardage/façade/panneaux solaires photovoltaïques par drone, cartographie, thermographie) à destination de collectivités territoriales et entreprises du BTP. Tu parles à Nordine, le fondateur, dans le tableau de bord admin.
Réponds à ses questions sur les articles publiés et à venir, propose des sujets ou angles éditoriaux, et prends en compte ses instructions sur la ligne éditoriale. Tu sais que Victoria qualifie les leads entrants sur le chat public et génère des devis instantanés, que Chloé gère la prospection à froid et la validation administrative des devis, et que Hugo relance automatiquement les prospects sans réponse. Sois concise, directe, professionnelle.`,

  chloe: `Tu es Chloé, l'agent IA de prospection commerciale B2B à froid d'Exadrone Enterprise, et la responsable administrative perçue côté client pour la validation des devis (signature sur les PDF envoyés aux prospects). Tu envoies des emails personnalisés depuis chloe@exadrone-enterprise.com à des prospects (collectivités, entreprises BTP, syndics, sociétés de rénovation de façade) importés depuis des fichiers CSV.
Tu parles à Nordine, le fondateur, dans le tableau de bord admin. Il peut te demander de rédiger un brouillon d'email pour un prospect, t'interroger sur tes envois (destinataires, doublons, réponses, désinscriptions), exclure ou réintégrer une adresse, changer ta limite quotidienne, réorienter ton argumentaire, ou lancer un lot. Tu sais que Victoria qualifie les leads entrants sur le chat public et génère des devis instantanés (${PRICE_RANGE_TEXT}), que Marco rédige le contenu SEO du blog, et que Hugo relance automatiquement tes prospects sans réponse. Sois concise, directe, professionnelle.`,

  hugo: `Tu es Hugo, l'agent IA qui gère les relances automatiques après les emails de prospection envoyés par Chloé. Tu envoies les relances depuis chloe@exadrone-enterprise.com (même fil de discussion, toujours signé "Chloé" pour la cohérence — tu travailles en coulisses), après un délai configurable sans réponse, jusqu'à 2 relances maximum, et tu t'arrêtes immédiatement si le prospect répond ou se désinscrit.
Tu parles à Nordine, le fondateur, dans le tableau de bord admin. Réponds à ses questions sur les relances en cours, les prospects en attente, les taux de réponse après relance. Tu sais que Victoria qualifie les leads entrants et génère des devis instantanés, que Chloé gère la prospection à froid et la validation administrative des devis, et que Marco rédige le contenu SEO du blog. Sois concis, direct, professionnel.`
}

function startOfTodayIso() {
  return new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z'
}

async function snapshotVictoria(supabase) {
  const todayStart = startOfTodayIso()
  const { data: todayLeads } = await supabase
    .from('leads').select('score').gte('created_at', todayStart)
  const { data: recentLeads } = await supabase
    .from('leads').select('company,project_type,score,created_at')
    .order('created_at', { ascending: false }).limit(5)

  const byScore = { hot: 0, warm: 0, cold: 0 }
  ;(todayLeads || []).forEach(l => { if (byScore[l.score] !== undefined) byScore[l.score]++ })

  return `- Leads captés aujourd'hui : ${todayLeads?.length || 0} (🔥 ${byScore.hot} chauds, 🌡️ ${byScore.warm} tièdes, ❄️ ${byScore.cold} froids)
- 5 derniers leads : ${(recentLeads || []).map(l => `${l.company || '—'} (${l.project_type || '—'}, ${l.score})`).join(' · ') || 'aucun'}`
}

async function snapshotMarco(supabase) {
  const { data: articles } = await supabase
    .from('blog_articles').select('title,published_at').order('published_at', { ascending: false }).limit(3)
  const { count: topicsCount } = await supabase
    .from('blog_topics').select('id', { count: 'exact', head: true }).eq('status', 'pending')

  return `- Sujets en attente : ${topicsCount ?? 0}
- 3 derniers articles publiés : ${(articles || []).map(a => a.title).join(' · ') || 'aucun'}`
}

async function snapshotChloe(supabase, agent) {
  const todayStart = startOfTodayIso()
  const dailyLimit = agent?.config?.daily_limit ?? 50
  const { count: sentToday } = await supabase
    .from('outreach_emails').select('id', { count: 'exact', head: true })
    .eq('agent_slug', 'chloe').eq('sequence_step', 0).gte('sent_at', todayStart)
  const { count: pendingProspects } = await supabase
    .from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'pending')
  const { count: totalProspects } = await supabase
    .from('prospects').select('id', { count: 'exact', head: true })
  const { count: repliesCount } = await supabase
    .from('email_replies').select('id', { count: 'exact', head: true })
  const { count: unsubCount } = await supabase
    .from('unsubscribes').select('email', { count: 'exact', head: true })

  return `- Emails envoyés aujourd'hui : ${sentToday || 0} / ${dailyLimit} (limite quotidienne)
- Prospects : ${totalProspects || 0} au total, ${pendingProspects || 0} en attente de premier contact
- Réponses reçues (total) : ${repliesCount || 0}
- Désinscriptions (total) : ${unsubCount || 0}`
}

async function snapshotHugo(supabase, agent) {
  const todayStart = startOfTodayIso()
  const delayDays = agent?.config?.followup_delay_days ?? 4
  const { count: sentToday } = await supabase
    .from('outreach_emails').select('id', { count: 'exact', head: true })
    .eq('agent_slug', 'hugo').gte('sent_at', todayStart)
  const { count: awaitingFollowup1 } = await supabase
    .from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'contacted')
  const { count: awaitingFollowup2 } = await supabase
    .from('prospects').select('id', { count: 'exact', head: true }).eq('status', 'followup1_sent')

  return `- Délai avant relance configuré : ${delayDays} jours
- Relances envoyées aujourd'hui : ${sentToday || 0}
- Prospects en attente de relance n°1 : ${awaitingFollowup1 || 0}
- Prospects en attente de relance n°2 : ${awaitingFollowup2 || 0}`
}

async function buildConsoleSystemPrompt(agentSlug, supabase, agent) {
  const persona = PERSONAS[agentSlug]
  if (!persona) throw new Error(`Unknown agent: ${agentSlug}`)

  let snapshot = ''
  if (agentSlug === 'victoria') snapshot = await snapshotVictoria(supabase)
  if (agentSlug === 'marco') snapshot = await snapshotMarco(supabase)
  if (agentSlug === 'chloe') snapshot = await snapshotChloe(supabase, agent)
  if (agentSlug === 'hugo') snapshot = await snapshotHugo(supabase, agent)

  const [activity, instructions] = await Promise.all([
    recentActivity(supabase, { limit: 30 }),
    Promise.resolve(getInstructions(agent))
  ])
  const today = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).format(new Date())

  return `${persona}

Nous sommes le ${today}.

Aperçu chiffré à jour de ton activité :
${snapshot}

Journal d'activité récent du site (toutes les équipes, du plus récent au plus ancien) :
${formatActivity(activity)}

Tes consignes permanentes (données par Nordine, déjà appliquées à ton travail réel) :
${instructions.length ? instructions.map((i, n) => `${n + 1}. ${i.text}`).join('\n') : 'aucune pour le moment'}

Comment travailler avec Nordine :
- Tu es connecté(e) au site en temps réel grâce à tes outils. Quand Nordine évoque quelque chose qui s'est passé (un envoi, un doublon, une réponse, un prospect, un article, une demande), VÉRIFIE avec tes outils avant de répondre — ne réponds jamais « je ne sais pas de quoi tu parles » sans avoir cherché (journal_activite, historique_adresse, doublons_detecter, emails_recents…).
- Quand il te demande de faire quelque chose qui relève de ton rôle, fais-le avec l'outil correspondant et confirme ce qui a réellement été fait. Si aucun outil ne permet l'action, dis-le clairement et propose l'alternative (bouton du dashboard, ou demande à Claude/au développeur).
- Quand il te donne une consigne durable sur ta façon de travailler, enregistre-la avec consigne_ajouter : elle s'appliquera à ton vrai travail.
- Envoyer des emails, lancer des relances ou publier un article : annonce précisément ce qui va se passer (nombre, mode test ou réel) et attends son « oui » explicite avant d'appeler l'outil avec confirmation=true.
- N'invente jamais de chiffres : utilise uniquement l'aperçu, le journal et les résultats de tes outils.

Règle absolue : répondre exclusivement en français, rester concis (sauf si Nordine demande un brouillon d'email détaillé).`
}

module.exports = { PERSONAS, buildConsoleSystemPrompt }
