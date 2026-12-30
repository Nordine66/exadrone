// Max — accès aux données et aux actions des autres agents.
// Liste FERMÉE : Max n'a que ces fonctions. Il ne touche ni au code, ni au
// déploiement, ni aux secrets, et n'écrit aucune requête SQL : il passe par
// l'API interne du dashboard (mêmes chiffres que l'admin) et par les modules
// existants des agents. Chaque action à effet externe est d'abord PRÉPARÉE
// (résumé + boutons), puis EXÉCUTÉE seulement après « ✅ Confirmer ».
'use strict'

const PARIS = 'Europe/Paris'
const parisDay = (d = new Date()) => new Date(d).toLocaleDateString('fr-CA', { timeZone: PARIS })
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', timeZone: PARIS }) : null
const fmtDateTime = (d) => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: PARIS }) : null
const eur = (n) => n == null ? null : `${Math.round(Number(n)).toLocaleString('fr-FR')} €`
const short = (s, n = 140) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }

const AGENT_NAMES = { victoria: 'Victoria', marco: 'Marco', chloe: 'Chloé', hugo: 'Hugo', alice: 'Alice', margaux: 'Margaux', oscar: 'Oscar', sacha: 'Sacha', max: 'Max', paul: 'Paul', rose: 'Rose' }
const PAUSABLE = ['victoria', 'marco', 'chloe', 'hugo', 'alice', 'margaux', 'oscar', 'sacha', 'paul', 'rose']

// Appel interne du dashboard (api/admin/dashboard.js), côté serveur seulement.
function dashboardCaller() {
  return (resource, { method = 'GET', query = {}, body = null } = {}) => new Promise((resolve, reject) => {
    const handler = require('../../api/admin/dashboard')
    const res = {
      statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this },
      json(o) { resolve({ status: this.statusCode, data: o }) }, send(o) { resolve({ status: this.statusCode, data: o }) }, end() { resolve({ status: this.statusCode, data: null }) }
    }
    Promise.resolve(handler({ method, query: { resource, ...query }, body, headers: { 'x-admin-token': process.env.ADMIN_SECRET || '' } }, res)).catch(reject)
  })
}

function create({ supabase, dash = dashboardCaller(), now = () => new Date() } = {}) {
  const get = async (resource, opts) => {
    const r = await dash(resource, opts)
    if (r.status === 401) throw new Error('accès interne au dashboard refusé (ADMIN_SECRET absent)')
    if (r.status >= 400) throw new Error((r.data && r.data.error) || `erreur ${r.status}`)
    return r.data || {}
  }

  // ── Lecture ────────────────────────────────────────────────────────────────
  async function kpi() {
    const d = await get('margaux', { query: { view: 'kpi', period: 'month' } })
    if (d.migrationMissing) return { indisponible: d.message }
    const t = d.target || {}, cur = d.kpi?.total?.current || {}, prev = d.kpi?.total?.previous || {}, pipe = d.kpi?.total?.pipeline || {}
    return {
      mois: t.month,
      objectif_ht: t.target_ht, signe_ht: t.signed_ht, affaires_signees: t.signed_count, signees_sans_montant: t.signed_without_amount,
      progression_pct: t.progress_pct, reste_a_signer_ht: t.gap_ht, jours_restants: t.days_left,
      devis_necessaires_estimes: t.quotes_needed, pourquoi_pas_d_estimation: t.why || null,
      taux_devis_signe_90j_pct: t.quote_to_signed_pct, montant_moyen_signe_ht: t.avg_signed_ht,
      ce_mois: { demandes: cur.leads, devis_envoyes: cur.quotes_sent, signes: cur.signed, montant_signe_ht: cur.signed_amount_ht, delai_moyen_reponse_h: cur.avg_first_reply_hours },
      mois_precedent: { demandes: prev.leads, devis_envoyes: prev.quotes_sent, signes: prev.signed, montant_signe_ht: prev.signed_amount_ht },
      pipeline: { devis_en_cours: pipe.open_quotes, valeur_ht: pipe.value_ht, sans_montant: pipe.without_amount }
    }
  }

  async function actions() {
    const d = await get('margaux')
    if (d.migrationMissing) return { indisponible: d.message }
    const deals = d.deals || []
    const byId = new Map(deals.map(x => [x.id, x]))
    const kinds = (d.meta && d.meta.actionKinds) || {}
    const list = (d.actions || []).map(a => {
      const deal = byId.get(a.deal_id) || {}
      return { id: a.id, type: kinds[a.kind] || a.kind, raison: a.reason, affaire: short(deal.title || deal.company || '', 80), societe: deal.company || null, telephone: deal.phone || null, brouillon: a.draft_kind || null, creee_le: fmtDate(a.created_at) }
    })
    const open = deals.filter(x => ['Nouveau', 'Qualifié', 'Devis envoyé', 'Relancé', 'Négociation'].includes(x.stage))
    const stages = open.reduce((c, x) => { c[x.stage] = (c[x.stage] || 0) + 1; return c }, {})
    return { actions_a_faire: list.length, actions: list.slice(0, 15), pipeline_par_etape: stages, affaires_ouvertes: open.length }
  }

  async function tenders({ periode = 'semaine', taille = '' } = {}) {
    const size = ['cible', 'hors', 'inconnu', 'all'].includes(taille) ? taille : ''
    const d = await get('tenders', { query: size ? { size } : {} })
    const days = periode === 'jour' ? 1 : periode === 'mois' ? 31 : 7
    const since = parisDay(new Date(now().getTime() - (days - 1) * 86400000))
    const rows = (d.data || []).filter(t => !t.cancelled && t.published_on && String(t.published_on).slice(0, 10) >= since)
    return {
      periode: periode === 'jour' ? 'aujourd\'hui' : periode === 'mois' ? '31 derniers jours' : '7 derniers jours',
      nombre: rows.length,
      par_taille: rows.reduce((c, t) => { c[t.size_label || t.size_class || '?'] = (c[t.size_label || t.size_class || '?'] || 0) + 1; return c }, {}),
      appels: rows.slice(0, 10).map(t => ({ objet: short(t.objet, 120), acheteur: short(t.buyer, 60), departements: t.departments, date_limite: fmtDate(t.deadline), note: t.score, avis_alice: t.decision, montant: t.amount_label || null, taille: t.size_label || null, statut: t.status, lien: t.url }))
    }
  }

  // Dernier passage d'Alice (alice_runs) : pour le point de 8 h.
  async function aliceRun() {
    const d = await get('tenders', { query: { view: 'runs' } })
    const runs = (d.data || []).filter(r => !r.dry_run)
    const today = parisDay(now())
    const last = runs[0]
    if (!last) return { aucun_passage: true }
    return {
      aujourdhui: parisDay(new Date(last.started_at)) === today,
      termine: !!last.finished_at,
      lus: last.fetched || 0, retenus: (last.kept_tenders || 0) + (last.kept_awards || 0), appels: last.kept_tenders || 0,
      recapitulatif: last.digest_sent ? last.digest_count || 0 : 0,
      probleme: last.error || null, le: last.started_at
    }
  }

  async function competitors({ jours = 7 } = {}) {
    const d = await get('oscar')
    if (d.migrationMissing) return { indisponible: d.message }
    const since = new Date(now().getTime() - jours * 86400000)
    const byId = new Map((d.competitors || []).map(c => [c.id, c]))
    const changes = (d.changes || []).filter(c => new Date(c.detected_at) >= since)
    return {
      periode_jours: jours,
      changements: changes.length,
      importants: changes.filter(c => c.relevance === 'high').length,
      liste: changes.slice(0, 10).map(c => ({ concurrent: (byId.get(c.competitor_id) || {}).name || (byId.get(c.competitor_id) || {}).domain || 'nouveau concurrent', type: c.kind, resume: short(c.summary, 160), importance: c.relevance, pourquoi: short(c.reason, 120), le: fmtDate(c.detected_at), source: c.source_url })),
      top_concurrents: (d.competitors || []).filter(c => c.status === 'approuvé').slice(0, 5).map(c => ({ nom: c.name || c.domain, site: c.domain, score: c.score, categorie: c.category })),
      budget_oscar: d.budget ? { plafond_eur: d.budget.cap_eur, depense_eur: d.budget.spent_eur } : null
    }
  }

  // Oscar — blogs concurrents (migration 027) : lecture seule.
  async function contentGap({ vue = 'sujets' } = {}) {
    const d = await get('oscar-content')
    if (d.migrationMissing) return { indisponible: 'analyse des blogs concurrents pas encore en base (migration 027)' }
    const line = (s) => `${s.kind === 'improve' ? 'Renforcer' : 'Nouveau'} : ${short(s.topic, 90)} — « ${s.target_keyword} », ${s.competitors_count} concurrent(s), score ${s.score}${s.status === 'approuvé' ? ' (déjà approuvé)' : ''}`
    const open = (d.suggestions || []).filter(s => ['proposé', 'approuvé'].includes(s.status) && s.list !== 'avantage')
    const top = [...open.filter(s => s.list === 'manquant'), ...open.filter(s => s.list === 'renforcer')].sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 5)
    const out = { a_valider_dans_l_onglet_blog: open.filter(s => s.status === 'proposé').length, top5_sujets: top.map(line), derniere_analyse: d.lastReport ? fmtDate(d.lastReport.created_at) : null }
    if (vue === 'concurrents') {
      out.blogs = (d.inventory || []).sort((a, b) => b.articles - a.articles).map(c => `${c.name || c.domain} : ${c.articles} articles${c.city_pages ? ` + ${c.city_pages} pages de ville` : ''}, ${c.recent} sur 31 jours${c.top_clusters?.length ? ` (surtout ${c.top_clusters.map(x => x.cluster).join(', ')})` : ''}`)
    }
    return out
  }

  async function marco() {
    const d = await get('marco')
    if (d.migrationMissing) return { indisponible: d.message }
    const w = d.weekly || {}
    const drafts = d.drafts || []
    const blocked = drafts.filter(x => x.status === 'bloque')
    const lastPub = drafts.filter(x => x.status === 'publie' && x.published_at).sort((a, b) => new Date(b.published_at) - new Date(a.published_at))[0]
    return {
      statut_marco: d.marcoStatus, pause_generale: d.pausedAll, publication_hebdo_active: !!w.enabled,
      dernier_article: lastPub ? { titre: lastPub.draft_title, publie_le: fmtDateTime(lastPub.published_at), lien: `https://exadrone-enterprise.com/blog/${lastPub.published_slug}` } : (w.last_published ? { titre: w.last_published.title, publie_le: fmtDateTime(w.last_published.at) } : null),
      prochain_sujet_du_plan: w.next_topic ? w.next_topic.topic : null,
      sujets_restants: w.topics_remaining, sujets_faits: w.topics_done,
      en_cours: (w.in_progress || []).map(x => ({ sujet: x.topic, etape: x.status })),
      brouillons_bloques: blocked.slice(0, 5).map(x => ({ titre: x.draft_title || x.topic, blocages: (x.blockers || []).slice(0, 3) }))
    }
  }

  // Prochaine publication de Marco : même logique que le cron de publication (lun./mer./ven.)
  // (lib/marco/weekly.js nextPublication, simulation sans écriture).
  async function marcoNext() {
    return require('../marco/weekly').nextPublication(supabase, { now: now() })
  }

  function sachaLive() {
    try { require.resolve('../sacha'); return true } catch { return false }
  }

  async function sacha() {
    const count = async (q) => { const { count, error } = await q; if (error) throw error; return count || 0 }
    try {
      const [sent, toValidate, replied, unsub, bounced, agent] = await Promise.all([
        count(supabase.from('sacha_emails').select('id', { count: 'exact', head: true }).eq('status', 'envoyé').not('redirected', 'is', true)),
        count(supabase.from('sacha_emails').select('id', { count: 'exact', head: true }).eq('status', 'à valider')),
        count(supabase.from('sacha_targets').select('id', { count: 'exact', head: true }).eq('status', 'répondu')),
        count(supabase.from('sacha_targets').select('id', { count: 'exact', head: true }).eq('status', 'désinscrit')),
        count(supabase.from('sacha_emails').select('id', { count: 'exact', head: true }).eq('status', 'rebond')),
        supabase.from('agents').select('status').eq('slug', 'sacha').maybeSingle().then(r => r.data)
      ])
      return {
        sacha_en_service: sachaLive(), statut: agent ? agent.status : 'absent',
        emails_envoyes: sent, a_valider: toValidate, reponses: replied, desinscriptions: unsub, rebonds: bounced,
        taux_rebond_pct: sent ? Math.round(1000 * bounced / sent) / 10 : null,
        note: sachaLive() ? null : 'Sacha n\'est pas encore en service (code non déployé) : chiffres de la base seulement.'
      }
    } catch (e) {
      return { indisponible: 'Sacha n\'est pas encore en service (tables absentes).' }
    }
  }

  // Paul (partenaires) et Rose (clients existants) : chiffres de leurs tables.
  const live = (slug) => { try { require.resolve(`../${slug}`); return true } catch { return false } }
  const countOf = async (q) => { const { count, error } = await q; if (error) throw error; return count || 0 }

  async function paul() {
    try {
      const [sent, toValidate, replied, unsub, bounced, ready, agent] = await Promise.all([
        countOf(supabase.from('paul_emails').select('id', { count: 'exact', head: true }).eq('status', 'envoyé').eq('step', 1).not('redirected', 'is', true)),
        countOf(supabase.from('paul_emails').select('id', { count: 'exact', head: true }).eq('status', 'à valider')),
        countOf(supabase.from('paul_targets').select('id', { count: 'exact', head: true }).eq('status', 'répondu')),
        countOf(supabase.from('paul_targets').select('id', { count: 'exact', head: true }).eq('status', 'désinscrit')),
        countOf(supabase.from('paul_emails').select('id', { count: 'exact', head: true }).eq('status', 'rebond')),
        countOf(supabase.from('paul_targets').select('id', { count: 'exact', head: true }).eq('status', 'à contacter')),
        supabase.from('agents').select('status, config').eq('slug', 'paul').maybeSingle().then(r => r.data)
      ])
      return {
        paul_en_service: live('paul'), statut: agent ? agent.status : 'absent', mode: agent?.config?.mode === 'auto' ? 'automatique' : 'validation',
        expediteur_verifie: !!process.env.PROSPECT_FROM,
        premiers_emails_envoyes: sent, a_valider: toValidate, partenaires_prets: ready, reponses: replied, desinscriptions: unsub, rebonds: bounced,
        taux_reponse_pct: sent ? Math.round(1000 * replied / sent) / 10 : null,
        taux_rebond_pct: sent ? Math.round(1000 * bounced / sent) / 10 : null,
        note: process.env.PROSPECT_FROM ? null : 'PROSPECT_FROM non réglé : aucun email ne part vers les partenaires (mode test seulement).'
      }
    } catch (e) {
      return { indisponible: 'Paul n\'est pas encore en service (migration 025 non exécutée).' }
    }
  }

  async function rose() {
    try {
      const month = parisDay(now()).slice(0, 7) + '-01'
      const [clients, done, toValidate, reviewsAsked, reviews, reviewsMonth, agent] = await Promise.all([
        countOf(supabase.from('rose_clients').select('id', { count: 'exact', head: true })),
        countOf(supabase.from('rose_clients').select('id', { count: 'exact', head: true }).not('job_done_at', 'is', null)),
        countOf(supabase.from('rose_emails').select('id', { count: 'exact', head: true }).eq('status', 'à valider')),
        countOf(supabase.from('rose_emails').select('id', { count: 'exact', head: true }).eq('kind', 'avis').eq('status', 'envoyé').not('redirected', 'is', true)),
        countOf(supabase.from('rose_reviews').select('id', { count: 'exact', head: true })),
        countOf(supabase.from('rose_reviews').select('id', { count: 'exact', head: true }).gte('reported_at', `${month}T00:00:00+01:00`)),
        supabase.from('agents').select('status').eq('slug', 'rose').maybeSingle().then(r => r.data)
      ])
      return {
        rose_en_service: live('rose'), statut: agent ? agent.status : 'absent', lien_avis_google_regle: !!process.env.GOOGLE_REVIEW_URL,
        clients: clients, chantiers_termines: done, emails_a_valider: toValidate, demandes_d_avis_envoyees: reviewsAsked,
        avis_google_signales: reviews, avis_google_ce_mois: reviewsMonth,
        note: 'Rose n\'envoie rien sans validation de Nordine dans l\'onglet Rose ; les avis sont signalés à la main (bouton « Avis reçu »).'
      }
    } catch (e) {
      return { indisponible: 'Rose n\'est pas encore en service (migration 026 non exécutée).' }
    }
  }

  async function agents() {
    const month = parisDay(now()).slice(0, 7) + '-01'
    const [ag, st, health, usage] = await Promise.all([
      supabase.from('agents').select('slug, name, status'),
      supabase.from('settings').select('paused_all, auto_send, test_mode').eq('id', true).maybeSingle(),
      supabase.from('agent_health').select('agent_slug, last_success_at, last_error_at, last_error'),
      supabase.from('claude_usage').select('agent_slug, model, input_tokens, output_tokens, cache_read_tokens').gte('day', month)
    ])
    const { CLAUDE_PRICE } = require('../margaux/kpi')
    const rate = Number(process.env.MARGAUX_USD_EUR) || 0.92
    const cost = {}
    for (const u of usage.data || []) {
      const p = /haiku/.test(u.model) ? { input: 0.1 / 1e6, output: 0.5 / 1e6, cacheRead: 0.01 / 1e6 } : CLAUDE_PRICE
      cost[u.agent_slug] = (cost[u.agent_slug] || 0) + (Number(u.input_tokens) * p.input + Number(u.output_tokens) * p.output + Number(u.cache_read_tokens || 0) * p.cacheRead) * rate
    }
    const h = new Map((health.data || []).map(x => [x.agent_slug, x]))
    return {
      pause_generale: !!st.data?.paused_all, envois_automatiques: st.data ? st.data.auto_send !== false : null, mode_test: !!st.data?.test_mode,
      agents: (ag.data || []).map(a => {
        const x = h.get(a.slug) || {}
        const failing = x.last_error_at && (!x.last_success_at || x.last_error_at > x.last_success_at)
        return { agent: AGENT_NAMES[a.slug] || a.name, slug: a.slug, statut: a.status === 'active' ? 'actif' : 'pause', dernier_succes: fmtDateTime(x.last_success_at), en_erreur: !!failing, derniere_erreur: failing ? short(x.last_error, 120) : null, cout_claude_mois_eur: cost[a.slug] != null ? Math.round(cost[a.slug] * 100) / 100 : 0 }
      }),
      cout_claude_total_mois_eur: Math.round(Object.values(cost).reduce((a, b) => a + b, 0) * 100) / 100,
      cout_note: usage.error ? 'coûts Claude indisponibles (migration 019)' : 'tarif public Claude, depuis le 1er du mois'
    }
  }

  async function leads({ jours = 7 } = {}) {
    const since = new Date(now().getTime() - jours * 86400000).toISOString()
    const { data, error } = await supabase.from('leads').select('id, created_at, name, company, email, phone, project_type, organization_type, source, score, status, message').gte('created_at', since).order('created_at', { ascending: false }).limit(30)
    if (error) throw new Error(error.message)
    return {
      periode_jours: jours, nombre: (data || []).length,
      demandes: (data || []).slice(0, 15).map(l => ({ le: fmtDateTime(l.created_at), nom: l.name, societe: l.company, telephone: l.phone, email: l.email, projet: l.project_type, origine: l.source, chaleur: l.score, statut: l.status, message: short(l.message, 160) }))
    }
  }

  async function planTopics() {
    const workflow = require('../marco/workflow')
    const rest = await workflow.remainingPlanTopics(supabase)
    if (!rest) return { indisponible: 'plan de sujets absent' }
    return { restants: rest.length, prochains: rest.slice(0, 5).map(t => ({ sujet: t.topic, type: t.kind === 'nouvel' ? 'nouvel article' : 'amélioration', priorite: t.priority })) }
  }

  // ── Actions : préparation (aucun effet) ───────────────────────────────────
  async function prepare(tool, args = {}) {
    if (tool === 'marco_preparer_article') {
      const { data: open } = await supabase.from('marco_drafts').select('topic, status').in('status', require('../marco/workflow').OPEN_STATUSES).limit(1)
      if (open && open.length) return { refused: `Marco a déjà un sujet en cours (« ${open[0].topic} », étape ${open[0].status}) : il le termine avant d'en prendre un autre.` }
      const p = await planTopics()
      if (!p.prochains || !p.prochains.length) return { refused: 'Plus aucun sujet dans le plan de Marco : rien à préparer (je n\'invente pas de sujet).' }
      const t = p.prochains[0]
      return { summary: `Marco prend le prochain sujet du plan : « ${t.sujet} » (${t.type}).\nIl le prépare au prochain passage du soir (dimanche, mardi ou jeudi, 18 h : sources, rédaction, vérifications) et le publie le lendemain à 6 h (lundi, mercredi ou vendredi) seulement si tous les contrôles passent.`, args: {} }
    }
    if (tool === 'margaux_action_faite') {
      const { data: a } = await supabase.from('margaux_actions').select('id, reason, status, deal_id').eq('id', String(args.action_id || '')).maybeSingle()
      if (!a) return { refused: 'Action introuvable : demande-moi /actions pour la liste à jour.' }
      if (a.status !== 'à faire') return { refused: `Cette action est déjà « ${a.status} ».` }
      const { data: deal } = await supabase.from('deals').select('title, company').eq('id', a.deal_id).maybeSingle()
      return { summary: `Marquer comme faite l'action de Margaux :\n• ${a.reason}${deal ? `\n• Affaire : ${deal.company || deal.title}` : ''}`, args: { action_id: a.id } }
    }
    if (tool === 'agent_pause' || tool === 'agent_reprendre') {
      const slug = String(args.agent || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      if (!PAUSABLE.includes(slug)) return { refused: `Agent inconnu : ${args.agent}. Agents possibles : ${PAUSABLE.map(s => AGENT_NAMES[s]).join(', ')}.` }
      const { data: ag } = await supabase.from('agents').select('status').eq('slug', slug).maybeSingle()
      if (!ag) return { refused: `${AGENT_NAMES[slug]} n'est pas dans la liste des agents.` }
      const pause = tool === 'agent_pause'
      if (pause && ag.status === 'paused') return { refused: `${AGENT_NAMES[slug]} est déjà en pause.` }
      if (!pause && ag.status === 'active') return { refused: `${AGENT_NAMES[slug]} est déjà actif.` }
      let summary = `${pause ? 'Mettre en pause' : 'Réactiver'} ${AGENT_NAMES[slug]}.`
      if (!pause && slug === 'paul' && !process.env.PROSPECT_FROM) summary += '\n• PROSPECT_FROM non réglé : Paul prépare ses cibles et ses brouillons, mais aucun email ne part vers les partenaires (mode test seulement).'
      if (!pause && slug === 'sacha') return { refused: 'Sacha reste en pause tant que le sous-domaine d\'envoi n\'est pas vérifié et que tu n\'as pas validé sa mise en service.' }
      if (!pause && (slug === 'chloe' || slug === 'hugo')) {
        const h = await get('agent-health')
        const s = h.settings || {}
        const auto = s.auto_send !== false
        if (slug === 'chloe') {
          const q = (h.queue && h.queue.chloe) || {}
          summary += `\n• Prospects en attente : ${q.pending ?? 'inconnu'} ; Chloé envoie au plus ${q.dailyLimit ?? '?'} emails par jour.`
          summary += auto ? `\n• Envois automatiques ON : jusqu'à ${q.dailyLimit ?? '?'} emails de prospection partiront dès demain matin.` : '\n• Envois automatiques OFF : aucun email ne partira tout seul tant que tu ne les remets pas sur ON.'
        } else {
          const q = (h.queue && h.queue.hugo) || {}
          summary += `\n• Relances dues maintenant : ${q.totalDue ?? 'inconnu'} ; Hugo en envoie au plus ${q.dailyLimit ?? '?'} par jour (≈ ${q.daysToClear ?? '?'} jour(s) pour tout écouler).`
          summary += auto ? `\n• Envois automatiques ON : jusqu'à ${Math.min(q.totalDue ?? 0, q.dailyLimit ?? 0)} relances partiront dès demain matin.` : '\n• Envois automatiques OFF : aucune relance ne partira toute seule tant que tu ne les remets pas sur ON.'
        }
        if (s.test_mode) summary += '\n• Mode test ON : les emails seraient redirigés vers toi, pas vers les prospects.'
      }
      return { summary, args: { agent: slug } }
    }
    if (tool === 'marco_depublier') {
      const { data } = await supabase.from('marco_drafts').select('id, draft_title, published_slug, published_at').eq('status', 'publie').order('published_at', { ascending: false }).limit(1)
      if (!data || !data.length) return { refused: 'Aucun article publié par Marco à dépublier.' }
      const x = data[0]
      return { summary: `Dépublier le dernier article de Marco :\n• « ${x.draft_title} »\n• https://exadrone-enterprise.com/blog/${x.published_slug} (publié le ${fmtDateTime(x.published_at)})\nL'ancienne version est remise en ligne (ou l'article retiré s'il était nouveau).`, args: { draft_id: x.id } }
    }
    if (tool === 'paul_valider_emails' || tool === 'paul_rejeter_emails') {
      if (!live('paul')) return { refused: 'Paul n\'est pas encore en service : rien à valider pour l\'instant.' }
      let { data, error: e28 } = await supabase.from('paul_emails').select('id, to_email, subject, draft_check, paul_targets(email_status, contact_kind)').eq('status', 'à valider').order('created_at', { ascending: true }).limit(50)
      if (e28) ({ data } = await supabase.from('paul_emails').select('id, to_email, subject, draft_check, paul_targets(email_status)').eq('status', 'à valider').order('created_at', { ascending: true }).limit(50)) // migration 028 absente
      const ok = tool === 'paul_valider_emails'
      let list = Array.isArray(args.ids) && args.ids.length ? (data || []).filter(e => args.ids.includes(e.id)) : (data || [])
      // Brouillon avec alerte, ou adresse « à vérifier » (site non confirmé) : à relire dans l'onglet Paul, jamais validé en lot.
      const needsReview = (e) => !!e.draft_check || e.paul_targets?.email_status !== 'vérifié' || e.paul_targets?.contact_kind === 'nominatif'
      const flagged = ok ? list.filter(needsReview).length : 0
      if (ok) list = list.filter(e => !needsReview(e))
      if (!list.length) return { refused: flagged ? `Les ${flagged} brouillon(s) de Paul en attente ont une alerte ou une adresse à vérifier : à relire dans l'onglet Paul de l'admin.` : 'Aucun email de Paul en attente de validation.' }
      return { summary: `${ok ? 'Valider' : 'Rejeter'} ${list.length} email(s) de Paul (partenaires) :\n${list.slice(0, 8).map(e => `• ${e.to_email} — ${short(e.subject, 60)}`).join('\n')}${list.length > 8 ? `\n• … et ${list.length - 8} autre(s)` : ''}${ok ? `\nIls partiront du lundi au jeudi entre 8 h 30 et 11 h 30${process.env.PROSPECT_FROM ? '' : ' — mais PROSPECT_FROM n\'est pas réglé : rien ne part vers les partenaires tant que le sous-domaine n\'est pas vérifié'}.` : ''}${flagged ? `\n(${flagged} brouillon(s) avec alerte ou adresse à vérifier laissé(s) de côté : onglet Paul.)` : ''}`, args: { ids: list.map(e => e.id) } }
    }
    if (tool === 'sacha_valider_emails' || tool === 'sacha_rejeter_emails') {
      if (!sachaLive()) return { refused: 'Sacha n\'est pas encore en service : rien à valider pour l\'instant.' }
      let { data: raw, error: e28 } = await supabase.from('sacha_emails').select('id, to_email, subject, sacha_targets(contact_kind)').eq('status', 'à valider').order('created_at', { ascending: true }).limit(50)
      if (e28) ({ data: raw } = await supabase.from('sacha_emails').select('id, to_email, subject').eq('status', 'à valider').order('created_at', { ascending: true }).limit(50)) // migration 028 absente
      // Contact nominatif : validé un par un dans l'onglet Sacha, jamais en lot.
      const data = (raw || []).filter(e => e.sacha_targets?.contact_kind !== 'nominatif')
      const ids = Array.isArray(args.ids) && args.ids.length ? (data || []).filter(e => args.ids.includes(e.id)) : (data || [])
      if (!ids.length) return { refused: 'Aucun email de Sacha en attente de validation.' }
      const ok = tool === 'sacha_valider_emails'
      return { summary: `${ok ? 'Valider' : 'Rejeter'} ${ids.length} email(s) de Sacha :\n${ids.slice(0, 8).map(e => `• ${e.to_email} — ${short(e.subject, 60)}`).join('\n')}${ids.length > 8 ? `\n• … et ${ids.length - 8} autre(s)` : ''}${ok ? '\nIls partiront aux créneaux prévus par Sacha.' : ''}`, args: { ids: ids.map(e => e.id) } }
    }
    return { refused: `Action inconnue : ${tool}` }
  }

  // ── Actions : exécution (seulement après « ✅ Confirmer ») ─────────────────
  async function execute(tool, args = {}) {
    const { logActivity } = require('../activity')
    const log = (summary, agent = 'max') => logActivity(supabase, { agent, kind: 'max_action', summary: `Max (Telegram, confirmé par Nordine) : ${summary}` })
    if (tool === 'marco_preparer_article') {
      const workflow = require('../marco/workflow')
      const out = await workflow.proposeTopic(supabase)
      if (out.skipped) return out.message
      const { error } = await supabase.from('marco_drafts').update({ status: 'sujet_approuve', topic_approved_at: new Date().toISOString(), weekly_auto: true, updated_at: new Date().toISOString() }).eq('id', out.draft.id)
      if (error) throw new Error(error.message)
      await log(`sujet confié à Marco — « ${out.draft.topic} »`, 'marco')
      return `C'est noté : Marco prépare « ${out.draft.topic} ». Préparation au prochain passage du soir (dimanche, mardi ou jeudi, 18 h), publication le lendemain à 6 h si tous les contrôles passent.`
    }
    if (tool === 'margaux_action_faite') {
      await get('margaux', { method: 'POST', body: { action: 'action-done', action_id: args.action_id } })
      await log('action de Margaux marquée comme faite', 'margaux')
      return 'Action marquée comme faite.'
    }
    if (tool === 'agent_pause' || tool === 'agent_reprendre') {
      const status = tool === 'agent_pause' ? 'paused' : 'active'
      await get('agents', { method: 'PATCH', body: { target: 'agent', slug: args.agent, status } })
      await log(`${AGENT_NAMES[args.agent]} ${status === 'paused' ? 'mis(e) en pause' : 'réactivé(e)'}`, args.agent)
      return `${AGENT_NAMES[args.agent]} est maintenant ${status === 'paused' ? 'en pause' : 'actif'}.`
    }
    if (tool === 'marco_depublier') {
      const r = await get('marco', { method: 'POST', body: { action: 'unpublish', id: args.draft_id } })
      await log('dernier article de Marco dépublié', 'marco')
      return r.message || 'Article dépublié.'
    }
    if (tool === 'paul_valider_emails' || tool === 'paul_rejeter_emails') {
      const r = await get('paul', { method: 'POST', body: tool === 'paul_valider_emails' ? { action: 'approve', ids: args.ids || [] } : { action: 'reject_many', ids: args.ids || [] } })
      await log(`emails de Paul ${tool === 'paul_valider_emails' ? 'validés' : 'rejetés'} (${(args.ids || []).length})`, 'paul')
      return r.message || r.error || 'Fait.'
    }
    if (tool === 'sacha_valider_emails' || tool === 'sacha_rejeter_emails') {
      if (!sachaLive()) throw new Error('Sacha n\'est pas encore en service')
      const ok = tool === 'sacha_valider_emails'
      const { data, error } = await supabase.from('sacha_emails').update(ok ? { status: 'approuvé', approved_at: new Date().toISOString(), updated_at: new Date().toISOString() } : { status: 'rejeté', updated_at: new Date().toISOString() }).in('id', args.ids || []).eq('status', 'à valider').select('id')
      if (error) throw new Error(error.message)
      await log(`${(data || []).length} email(s) de Sacha ${ok ? 'validé(s)' : 'rejeté(s)'}`, 'sacha')
      return `${(data || []).length} email(s) ${ok ? 'validé(s)' : 'rejeté(s)'}.`
    }
    throw new Error(`Action inconnue : ${tool}`)
  }

  return { kpi, actions, tenders, aliceRun, competitors, contentGap, marco, marcoNext, sacha, paul, rose, agents, leads, planTopics, prepare, execute }
}

module.exports = { create, dashboardCaller, AGENT_NAMES, PAUSABLE, fmtDateTime, eur, short, parisDay }
