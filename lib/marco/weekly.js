// Marco — publication hebdomadaire automatique (décision de Nordine du 26/12/2026).
// Plus de validation manuelle pour ce flux ; Nordine peut toujours dépublier.
//   Dimanche 18 h (Paris) : préparation du prochain sujet du plan (sources,
//     brouillon, vérification des faits, contrôle de doublon, corrections
//     automatiques, règles existantes). Plusieurs passages le dimanche soir :
//     chaque passage reprend où le précédent s'est arrêté (une fonction Vercel
//     dure 300 s au plus).
//   Lundi 6 h : publication SEULEMENT si tous les contrôles passent, puis un
//     email « Nouvel article publié ». Sinon (après 3 corrections) : email
//     « Article bloqué ». Plan terminé : email, jamais de sujet inventé.
// MARCO_AUTOPUBLISH=ON active ce flux et lui seul. Un article par semaine au plus.
const workflow = require('./workflow')
const notify = require('./notify')
const { logActivity } = require('../activity')

const PLAN_STATUSES_DONE = ['publie']
const WEEK_MS = 7 * 86400000
const iso = (d = new Date()) => new Date(d).toISOString()
// Brouillon de la semaine : ouvert et pas encore tranché, ou remis en état par Nordine.
const candidate = (d) => workflow.OPEN_STATUSES.includes(d.status) && (!d.weekly_notified_at || d.status === 'brouillon_pret')

// Début du cycle : le dimanche précédent (ou aujourd'hui), 00:00 Paris ≈ UTC − 1 h.
function cycleStart(now = new Date()) {
  const paris = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Paris' }))
  const back = paris.getDay() // 0 = dimanche
  const d = new Date(now.getTime() - back * 86400000)
  d.setUTCHours(0, 0, 0, 0)
  return new Date(d.getTime() - 2 * 3600000) // marge de fuseau
}

const missingColumn = (e) => e && /weekly_auto|weekly_notified_at/.test(e.message || '')
const MIGRATION_023 = 'Migration 023 non exécutée : la publication hebdomadaire de Marco a besoin des colonnes weekly_auto et weekly_notified_at.'

async function currentWeekly(supabase, now = new Date()) {
  const { data, error } = await supabase.from('marco_drafts').select('*').eq('weekly_auto', true)
    .gte('created_at', iso(new Date(cycleStart(now).getTime() - WEEK_MS))).order('created_at', { ascending: false }).limit(5)
  if (missingColumn(error)) throw new Error(MIGRATION_023)
  return data || []
}

// Statut en lecture seule pour l'admin.
async function weeklyStatus(supabase) {
  const remaining = await workflow.remainingPlanTopics(supabase)
  const { data: plan } = await supabase.from('blog_topics').select('id, status').not('priority', 'is', null).limit(1000)
  const { data: published } = await supabase.from('marco_drafts').select('draft_title, published_at, published_slug, weekly_auto').eq('status', 'publie').order('published_at', { ascending: false }).limit(1)
  const { data: inProgress } = await supabase.from('marco_drafts').select('id, topic, status').in('status', workflow.OPEN_STATUSES).order('created_at', { ascending: true }).limit(5)
  const total = (plan || []).length
  return {
    enabled: workflow.autopublishOn(),
    plan_total: total,
    topics_done: total - (remaining ? remaining.length : 0),
    topics_remaining: remaining ? remaining.length : null,
    next_topic: remaining && remaining[0] ? { topic: remaining[0].topic, kind: remaining[0].kind, priority: remaining[0].priority } : null,
    in_progress: inProgress || [],
    last_published: published?.[0] ? { title: published[0].draft_title, at: published[0].published_at, slug: published[0].published_slug, weekly: !!published[0].weekly_auto } : null
  }
}

async function save(supabase, id, patch) {
  const { data, error } = await supabase.from('marco_drafts').update({ ...patch, updated_at: iso() }).eq('id', id).select('*').single()
  if (missingColumn(error)) throw new Error(MIGRATION_023)
  if (error) throw new Error(error.message)
  return data
}

// Prochain sujet, dans l'ordre du plan (priority) : un brouillon du plan déjà
// ouvert est repris s'il passe avant le prochain sujet restant ; sinon le
// prochain sujet du plan est pris. Un brouillon qui attend Nordine (correction
// épuisée, ou publication hebdomadaire déjà tranchée) ou hors plan ne bloque
// JAMAIS le flux (décision du 27/12/2026). Jamais un sujet hors plan.
const exhausted = (d) => d.status === 'bloque' && !!(d.auto_fix && (d.auto_fix.arret || (d.auto_fix.tentatives || 0) >= workflow.MAX_AUTO_FIX))
// Choix en lecture seule (aucune écriture) : partagé par la préparation du
// dimanche et par Max (« prochaine publication »).
async function chooseTopic(supabase) {
  const remaining = await workflow.remainingPlanTopics(supabase)
  if (remaining === null) return { error: 'Migration 017 absente : pas de plan de sujets.' }
  const { data: open } = await supabase.from('marco_drafts').select('*').in('status', workflow.OPEN_STATUSES).not('blog_topic_id', 'is', null).order('created_at', { ascending: true }).limit(50)
  const resumable = (open || []).filter(d => !exhausted(d) && (!d.weekly_notified_at || d.status === 'brouillon_pret'))
  const prio = new Map()
  if (resumable.length) {
    const { data: topics } = await supabase.from('blog_topics').select('id, priority').in('id', resumable.map(d => d.blog_topic_id))
    ;(topics || []).forEach(t => prio.set(String(t.id), t.priority == null ? 1e9 : t.priority))
  }
  const rank = (d) => prio.has(String(d.blog_topic_id)) ? prio.get(String(d.blog_topic_id)) : 1e9
  const best = resumable.sort((a, b) => rank(a) - rank(b))[0]
  const next = remaining[0]
  if (best && (!next || rank(best) <= (next.priority == null ? 1e9 : next.priority))) return { resume: best }
  if (!next) return { planFinished: true }
  return { propose: next }
}

async function pickTopic(supabase, { log }) {
  const c = await chooseTopic(supabase)
  if (c.error || c.planFinished) return c
  if (c.resume) {
    log(`Sujet du plan déjà en cours repris : « ${c.resume.topic} » (${c.resume.status})`)
    return { draft: await save(supabase, c.resume.id, { weekly_auto: true }) }
  }
  const out = await workflow.proposeTopic(supabase, { ignoreOpen: true })
  if (out.skipped) return { error: out.message, planFinished: /Tous les sujets du plan/.test(out.message) }
  return { draft: await save(supabase, out.draft.id, { weekly_auto: true }) }
}

// Brouillon hebdomadaire déjà prêt (tous les contrôles passés) : c'est l'article
// de la semaine, quelle que soit sa date de création ; rien d'autre ne démarre.
async function readyWeekly(supabase) {
  const { data, error } = await supabase.from('marco_drafts').select('*').eq('weekly_auto', true).eq('status', 'brouillon_pret').not('blog_topic_id', 'is', null).order('created_at', { ascending: true }).limit(1)
  if (missingColumn(error)) throw new Error(MIGRATION_023)
  return (data && data[0]) || null
}

/**
 * Un passage de préparation (dimanche soir). Idempotent : avance le brouillon
 * de la semaine d'autant d'étapes que le temps le permet.
 */
async function prepareStep(supabase, { deadline = Date.now() + 280000, instructions = '', now = new Date(), log = () => {}, sendEmail = null } = {}) {
  if (!workflow.autopublishOn()) return { skipped: true, message: 'MARCO_AUTOPUBLISH n\'est pas à ON : pas de publication hebdomadaire automatique.' }
  const cycle = cycleStart(now)
  const weeklies = await currentWeekly(supabase, now)
  if (weeklies.some(d => d.status === 'publie' && d.published_at && new Date(d.published_at) >= cycle)) return { skipped: true, message: 'Un article a déjà été publié cette semaine.' }
  let draft = (await readyWeekly(supabase)) || weeklies.find(candidate)
  if (!draft) {
    const p = await pickTopic(supabase, { log })
    if (p.planFinished) {
      await notifyPlanFinished(supabase, { now, sendEmail })
      return { planFinished: true, message: 'Plan de sujets terminé : aucun sujet inventé, email envoyé à Nordine.' }
    }
    if (p.error) return { error: p.error }
    draft = p.draft
  }
  const steps = []
  for (let i = 0; i < 8 && Date.now() + 60000 < deadline; i++) {
    if (draft.status === 'sujet_propose') {
      draft = await save(supabase, draft.id, { status: 'sujet_approuve', topic_approved_at: iso() })
      await logActivity(supabase, { agent: 'marco', kind: 'topic_auto_approved', summary: `Publication hebdomadaire : sujet du plan pris automatiquement — « ${draft.topic} »`, meta: { draft_id: draft.id } })
      steps.push('sujet pris')
    } else if (draft.status === 'sujet_approuve') {
      // Recherche web : étape la plus longue. Seule dans son passage, 140 s par
      // essai pour que deux essais tiennent dans une fonction Vercel (300 s).
      if (steps.length > 1 || deadline - Date.now() < 270000) break
      draft = (await workflow.research(supabase, draft, { timeoutMs: 140000 })).draft
      steps.push('sources')
    } else if (draft.status === 'questions_posees') {
      // Pas de validation manuelle : aucune réponse terrain, donc le brouillon
      // ne peut rien affirmer sur les chantiers au-delà des faits validés.
      const questions = (draft.field_questions || []).map(q => ({ question: q.question, reponse: 'Pas de réponse (publication automatique) : ne rien affirmer sur ce point.' }))
      draft = await save(supabase, draft.id, { field_questions: questions, status: 'reponses_donnees' })
      steps.push('questions sans réponse')
    } else if (draft.status === 'reponses_donnees') {
      if (Date.now() + 240000 > deadline) break
      draft = (await workflow.writeDraft(supabase, draft, { instructions })).draft
      steps.push(`brouillon (${draft.status === 'brouillon_pret' ? 'tous les contrôles passent' : `${(draft.blockers || []).length} blocage(s)`})`)
    } else if (draft.status === 'bloque') {
      const af = draft.auto_fix || {}
      if (af.arret || (af.tentatives || 0) >= workflow.MAX_AUTO_FIX) break
      if (Date.now() + 170000 > deadline) break
      draft = (await workflow.autoFix(supabase, draft, { deadline })).draft
      steps.push(`correction automatique n°${draft.auto_fix?.tentatives || '?'}`)
    } else if (draft.status === 'brouillon_pret' && !steps.some(s => s.startsWith('illustration'))) {
      // Une illustration par article (Vertex) ; un échec ne bloque jamais l'article.
      const img = await require('./illustration').ensureImage(supabase, draft, { sendEmail, deadline })
      steps.push(`illustration : ${img.message}`)
    } else break
  }
  return { draft_id: draft.id, topic: draft.topic, status: draft.status, steps }
}

const reasonOf = (d) => {
  if (!d) return 'aucun brouillon préparé'
  if (d.status === 'bloque') return (d.auto_fix && (d.auto_fix.arret || d.auto_fix.explication)) || `contrôles en échec : ${(d.blockers || []).join(' ; ')}`
  if (d.status !== 'brouillon_pret') return `préparation inachevée (étape « ${d.status} »)${d.last_error ? ` — dernière erreur : ${d.last_error}` : ''}`
  return null
}

/**
 * Lundi 6 h : publie le brouillon de la semaine s'il passe tous les contrôles.
 */
async function publishStep(supabase, { deadline = Date.now() + 280000, now = new Date(), sendEmail = null, dryRun = false } = {}) {
  if (!workflow.autopublishOn() && !dryRun) return { skipped: true, message: 'MARCO_AUTOPUBLISH n\'est pas à ON.' }
  const cycle = cycleStart(now)
  const weeklies = await currentWeekly(supabase, now)
  if (weeklies.some(d => d.status === 'publie' && d.published_at && new Date(d.published_at) >= cycle)) return { skipped: true, message: 'Déjà un article publié cette semaine (un par semaine au plus).' }
  // Le brouillon prêt passe en premier ; un ancien brouillon ouvert ne bloque jamais.
  let draft = (await readyWeekly(supabase)) || weeklies.find(candidate)
  if (!draft) {
    const { data: any } = await supabase.from('marco_drafts').select('id').eq('weekly_auto', true).gte('created_at', iso(cycle)).limit(1)
    if (!(any && any.length)) {
      const remaining = await workflow.remainingPlanTopics(supabase)
      if (remaining && !remaining.length) return { skipped: true, message: 'Plan terminé (email déjà envoyé dimanche).' }
    }
    if (sendEmail && !dryRun) await sendEmail(notify.weeklyBlockedEmail({ draft: null, reason: 'aucun brouillon n\'a été préparé dimanche (voir l\'onglet Blog et le journal d\'activité)' }))
    if (!dryRun) await logActivity(supabase, { agent: 'marco', kind: 'weekly_blocked', summary: 'Publication hebdomadaire : aucun brouillon préparé dimanche, rien publié ce lundi' })
    return { blocked: true, reason: 'aucun brouillon préparé' }
  }
  if (!draft) return { blocked: true, reason: 'aucun brouillon préparé' }
  // Dernières corrections possibles avant de trancher (3 au total).
  if (draft.status === 'bloque' && !dryRun) {
    const af = draft.auto_fix || {}
    if (!af.arret && (af.tentatives || 0) < workflow.MAX_AUTO_FIX) draft = (await workflow.autoFix(supabase, draft, { deadline })).draft
  }
  // Contrôles de nouveau juste avant publication (le code refuse aussi tout blocage).
  const blockers = draft.status === 'brouillon_pret' ? workflow.codeBlockers(draft) : draft.blockers || []
  if (draft.status === 'brouillon_pret' && !blockers.length) {
    if (dryRun) return { wouldPublish: true, draft }
    const out = await workflow.publish(supabase, draft, { auto: true })
    const d = await save(supabase, draft.id, { weekly_notified_at: iso() })
    if (sendEmail) await sendEmail(notify.weeklyPublishedEmail({ draft: { ...out.draft, ...d }, url: out.url }))
    return { published: true, url: out.url, draft_id: draft.id }
  }
  const reason = reasonOf(draft.status === 'brouillon_pret' ? { ...draft, status: 'bloque', blockers } : draft)
  if (dryRun) return { blocked: true, reason, draft }
  await save(supabase, draft.id, { weekly_notified_at: iso() })
  if (sendEmail) await sendEmail(notify.weeklyBlockedEmail({ draft, reason }))
  await logActivity(supabase, { agent: 'marco', kind: 'weekly_blocked', summary: `Publication hebdomadaire bloquée : « ${draft.draft_title || draft.topic} » — ${String(reason).slice(0, 200)}`, meta: { draft_id: draft.id } })
  return { blocked: true, reason, draft_id: draft.id }
}

// ── Prochaine publication (pour Max et le point de 8 h) ──────────────────────
// Même logique que le cron du lundi : publishStep en mode simulation (aucune
// écriture, aucun email), les mêmes réglages (MARCO_AUTOPUBLISH, pause de Marco,
// pause générale) et les mêmes créneaux (crons lundi 4 h et 5 h UTC, le code ne
// publie qu'à partir de 6 h, heure de Paris : fenêtre 6 h 00 – 6 h 59).
function parisParts(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false }).formatToParts(d).map(x => [x.type, x.value]))
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) }
}
// Instant UTC correspondant à une date + heure de Paris.
function parisTime(y, m, d, h, min = 0) {
  let t = Date.UTC(y, m - 1, d, h, min)
  for (let i = 0; i < 2; i++) { const q = parisParts(new Date(t)); t -= ((Date.UTC(q.y, q.m - 1, q.d, q.h, q.min) - Date.UTC(y, m - 1, d, h, min))) }
  return new Date(t)
}
const DAYS_FR = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const ddmm = (q) => `${String(q.d).padStart(2, '0')}/${String(q.m).padStart(2, '0')}`

async function nextPublication(supabase, { now = new Date() } = {}) {
  const q = parisParts(now)
  // Lundi visé : aujourd'hui si lundi avant 7 h, sinon le lundi suivant.
  const ahead = q.dow === 1 && q.h < 7 ? 0 : ((8 - q.dow) % 7 || 7)
  const noon = new Date(Date.UTC(q.y, q.m - 1, q.d, 12) + ahead * 86400000)
  const mon = { y: noon.getUTCFullYear(), m: noon.getUTCMonth() + 1, d: noon.getUTCDate() }
  const start = parisTime(mon.y, mon.m, mon.d, 6, 0)
  const fenetre = `${ahead === 0 ? 'aujourd\'hui, ' : ahead === 1 ? 'demain ' : ''}lundi ${ddmm(mon)} entre 6 h 00 et 6 h 59 (heure de Paris)`
  const sun = new Date(start.getTime() - 86400000)
  const sq = parisParts(sun)
  const prepLabel = `dimanche ${ddmm(sq)} entre 18 h et 21 h`
  const prepDone = ahead <= 1 && (ahead === 0 || q.h >= 21) // préparation du dimanche terminée
  const prepRunning = ahead === 1 && q.dow === 0 && q.h >= 18 && q.h < 21

  const out = { fenetre, lundi: `${mon.y}-${String(mon.m).padStart(2, '0')}-${String(mon.d).padStart(2, '0')}`, preparation: prepDone ? 'faite' : prepRunning ? `en cours (${prepLabel})` : `prévue ${prepLabel}` }

  // Déjà publié cette semaine (même règle que le cron : un article par semaine).
  const { data: pub } = await supabase.from('marco_drafts').select('draft_title, topic, published_at, published_slug').eq('status', 'publie').eq('weekly_auto', true).gte('published_at', iso(cycleStart(now))).order('published_at', { ascending: false }).limit(1)
  if (pub && pub[0]) {
    const pq = parisParts(new Date(pub[0].published_at))
    out.deja_publie_cette_semaine = { titre: pub[0].draft_title || pub[0].topic, le: `${DAYS_FR[pq.dow]} ${ddmm(pq)} à ${pq.h} h ${String(pq.min).padStart(2, '0')}`, lien: `https://exadrone-enterprise.com/blog/${pub[0].published_slug}` }
  }

  const blocked = []
  if (!workflow.autopublishOn()) blocked.push('publication hebdomadaire automatique désactivée (MARCO_AUTOPUBLISH n\'est pas à ON)')
  const { isAgentBlocked } = require('../settings')
  if (await isAgentBlocked(supabase, 'marco')) blocked.push('Marco est en pause (ou pause générale ON) : le cron du lundi ne fait rien')

  // Simulation exacte du cron du lundi, à l'heure du créneau.
  const sim = await publishStep(supabase, { dryRun: true, now: new Date(start.getTime() + 30 * 60000) })
  if (sim.wouldPublish) {
    out.brouillon = { titre: sim.draft.draft_title || sim.draft.topic, sujet: sim.draft.topic, type: sim.draft.kind === 'amelioration' ? 'amélioration d\'un article existant' : 'nouvel article' }
    out.tous_les_controles_passes = true
    out.publiera = blocked.length === 0
  } else if (sim.skipped) {
    out.publiera = false
    out.raison = sim.message
  } else {
    out.tous_les_controles_passes = false
    out.publiera = false
    if (sim.draft || sim.draft_id) out.brouillon = { titre: (sim.draft && (sim.draft.draft_title || sim.draft.topic)) || null, etape: sim.draft && sim.draft.status }
    if (!prepDone && !(sim.draft && sim.draft.status === 'brouillon_pret')) {
      // Rien de prêt avant la préparation du dimanche : sujet qu'elle prendra.
      const c = await chooseTopic(supabase)
      out.raison = `pas encore préparé : la préparation a lieu ${prepLabel}`
      out.sujet_prevu = c.resume ? { sujet: c.resume.topic, deja_commence: true, etape: c.resume.status } : c.propose ? { sujet: c.propose.topic, deja_commence: false } : c.planFinished ? 'plan terminé : aucun sujet' : null
      out.publiera = null // dépendra de la préparation
      out.tous_les_controles_passes = null // pas encore vérifiés
      delete out.brouillon
    } else {
      out.raison = sim.reason
      if (sim.draft && sim.draft.status === 'bloque') {
        const af = sim.draft.auto_fix || {}
        if (!af.arret && (af.tentatives || 0) < workflow.MAX_AUTO_FIX) out.note = 'une dernière correction automatique sera tentée juste avant la publication'
      }
    }
  }
  if (blocked.length) { out.publiera = false; out.empeche_par = blocked }
  return out
}

async function notifyPlanFinished(supabase, { now, sendEmail }) {
  const { data: agent } = await supabase.from('agents').select('config').eq('slug', 'marco').single()
  const week = iso(cycleStart(now)).slice(0, 10)
  if (agent?.config?.weekly_plan_done_week === week) return
  if (sendEmail) await sendEmail(notify.planFinishedEmail(await weeklyStatus(supabase)))
  await supabase.from('agents').update({ config: { ...(agent?.config || {}), weekly_plan_done_week: week } }).eq('slug', 'marco')
}

module.exports = { prepareStep, publishStep, weeklyStatus, cycleStart, reasonOf, pickTopic, chooseTopic, readyWeekly, nextPublication, parisParts, parisTime, MIGRATION_023 }
