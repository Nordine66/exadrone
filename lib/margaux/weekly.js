// Margaux — Monday analysis of last week's KPI. Claude only reads the numbers
// given here; every number of the report must appear in them, otherwise the
// report is stored with a « chiffres non retrouvés » warning.
const { callClaude } = require('../claude')
const { computeKpis } = require('./kpi')
const { targetProgress } = require('./targets')
const { ACTION_KINDS, QUOTE_STAGES, OPEN_STAGES } = require('./constants')

const r2 = (n) => Math.round(n * 100) / 100

// Open work grouped by reason and service: « 12 devis toiture sans relance = X € ».
function focusStats(deals, openActions) {
  const live = deals.filter(d => !d.merged_into)
  const byId = new Map(live.map(d => [d.id, d]))
  const groups = {}
  for (const a of openActions) {
    const d = byId.get(a.deal_id); if (!d) continue
    const key = `${a.kind}|${d.service || 'non précisé'}`
    const g = groups[key] || (groups[key] = { motif: ACTION_KINDS[a.kind], prestation: d.service || 'non précisé', affaires: 0, montant_connu_ht: 0, sans_montant: 0 })
    g.affaires++
    if (d.amount_ht != null) g.montant_connu_ht = r2(g.montant_connu_ht + Number(d.amount_ht)); else g.sans_montant++
  }
  const stages = {}
  for (const d of live.filter(x => OPEN_STAGES.includes(x.stage))) {
    const s = stages[d.stage] || (stages[d.stage] = { affaires: 0, montant_connu_ht: 0 })
    s.affaires++; if (d.amount_ht != null) s.montant_connu_ht = r2(s.montant_connu_ht + Number(d.amount_ht))
  }
  return { actions_ouvertes: Object.values(groups).sort((a, b) => b.montant_connu_ht - a.montant_connu_ht), affaires_ouvertes_par_etape: stages, etapes_devis: QUOTE_STAGES }
}

// French, self-explaining labels: the report quotes values, never field names.
const LABELS = {
  leads: 'nouvelles demandes',
  lead_to_quote_pct: '% des demandes de la période ayant reçu un devis',
  quotes_sent: 'devis envoyés dans la période',
  quote_to_signed_pct: '% des devis envoyés dans la période signés depuis (signature éventuellement après la période)',
  signed: 'affaires signées dans la période',
  signed_amount_ht: 'montant signé HT (€)',
  signed_without_amount: 'affaires signées sans montant saisi',
  avg_deal_ht: 'montant moyen par affaire signée HT (€)',
  avg_first_reply_hours: 'délai moyen avant première réponse (heures)',
  first_reply_measured: 'demandes dont la première réponse est datée',
  avg_quote_to_sign_days: 'délai moyen devis → signature (jours)',
  cost_eur: 'coût connu (€)',
  cost_note: 'remarque sur le coût',
  cost_per_lead_eur: 'coût par demande (€)',
  cost_per_signed_eur: 'coût par affaire signée (€)',
  emails_sent: 'premiers emails envoyés dans la période (Paul, Rose)',
  replies: 'réponses reçues dans la période',
  reply_rate_pct: 'taux de réponse aux emails (%)'
}
const label = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [LABELS[k] || k, v ?? 'inconnu']))
const labelTarget = (t) => t.target_ht == null
  ? { mois: t.month, objectif: `aucun objectif saisi pour ce mois`, 'montant signé ce mois HT (€)': t.signed_ht }
  : {
      mois: t.month,
      'objectif du mois HT (€)': t.target_ht,
      'montant signé ce mois HT (€)': t.signed_ht,
      'affaires signées ce mois': t.signed_count,
      'progression vers l\'objectif (%)': t.progress_pct,
      'écart à combler HT (€)': t.gap_ht,
      'jours restants dans le mois': t.days_left,
      'devis envoyés ce mois': t.quotes_sent_this_month,
      'taux devis → signé sur les 90 derniers jours (%)': t.quote_to_signed_pct ?? 'inconnu',
      'devis envoyés sur les 90 derniers jours': t.rate_quotes,
      'dont signés': t.rate_signed,
      'montant moyen signé sur 90 jours HT (€)': t.avg_signed_ht ?? 'inconnu',
      'devis à envoyer pour combler l\'écart (ESTIMATION au taux actuel, pas une prévision)': t.quotes_needed ?? 'incalculable',
      ...(t.why ? { 'pourquoi': t.why } : {})
    }
const labelPipe = (p) => ({ 'devis en cours (aujourd\'hui)': p.open_quotes, 'valeur connue des devis en cours HT (€)': p.value_ht, 'devis en cours sans montant': p.without_amount })

const SYSTEM = `Tu es Margaux, responsable du pipeline commercial d'Exadrone Enterprise. Chaque lundi, tu écris pour Nordine une analyse courte de la semaine passée.
Règles absolues :
- Tu t'appuies UNIQUEMENT sur les chiffres fournis entre balises <kpi>. Chaque recommandation cite le chiffre qui la justifie, recopié tel quel.
- N'invente aucun chiffre, aucune moyenne, aucun pourcentage, aucune projection. Ne calcule rien de nouveau. Une valeur null signifie « inconnue » : dis-le, ne la remplace pas.
- Si les données sont trop peu nombreuses pour conclure, dis-le simplement.
- Cite les valeurs avec des mots français (« 3 devis envoyés », « 10 620 € HT »), jamais les noms des champs ni des guillemets de code.
- Le nombre de devis à envoyer pour combler l'écart est une ESTIMATION au taux actuel : présente-le toujours comme tel, jamais comme une prévision.
- Texte brut, sans markdown (pas d'astérisques, pas de titres #), 300 mots au plus, au format :
Objectif du mois : 1 à 2 phrases (montant signé, objectif, écart, devis à envoyer en estimation ; ou « aucun objectif saisi »)
Ce qui marche : 1 à 3 puces
Ce qui ne marche pas : 1 à 3 puces
Les 3 actions de la semaine (celles qui comblent l'écart le plus vite d'abord : affaires au plus gros montant déjà proches de la signature, puis relances de devis, puis nouveaux devis) : 3 puces numérotées, chacune avec le chiffre qui la justifie.`

// Numbers of the report not found in the KPI payload (small counts ≤ 10 allowed).
function reportCheck(report, payload) {
  const allowed = new Set()
  JSON.stringify(payload).replace(/\d+(?:\.\d+)?/g, (m) => {
    const n = Number(m)
    allowed.add(String(n)); allowed.add(String(Math.round(n))); allowed.add(String(Math.round(n * 10) / 10))
    return m
  })
  const found = (String(report).match(/\d[\d\s  ]*(?:[.,]\d+)?/g) || []).map(s => s.replace(/[\s  ]/g, '').replace(',', '.'))
  const missing = [...new Set(found.filter(s => { const n = Number(s); return Number.isFinite(n) && n > 10 && !allowed.has(String(n)) }))]
  return missing.length ? `Chiffre(s) de l'analyse non retrouvé(s) dans les KPI : ${missing.join(', ')}` : null
}

async function runWeeklyReport({ supabase, dryRun = false, now = new Date(), deals: givenDeals = null, openActions: givenActions = null, ctx: givenCtx = null, targets: givenTargets = null }) {
  const deals = givenDeals || (await supabase.from('deals').select('*').is('merged_into', null).limit(5000)).data || []
  const openActions = givenActions || (await supabase.from('margaux_actions').select('deal_id, kind').eq('status', 'à faire').limit(5000)).data || []
  const ctx = givenCtx || await loadCostContext(supabase)
  const targets = givenTargets || (await supabase.from('revenue_targets').select('month, target_ht').limit(240)).data || []
  const kpi = computeKpis(deals, { kind: 'week', offset: -1, now, ...ctx })
  const target = targetProgress(deals, targets, { now })
  const payload = {
    semaine: kpi.period, semaine_precedente: kpi.previousPeriod,
    objectif_du_mois: labelTarget(target),
    tous_canaux: { semaine: label(kpi.total.current), semaine_precedente: label(kpi.total.previous), devis_en_cours: labelPipe(kpi.total.pipeline) },
    par_canal: kpi.byChannel.filter(c => c.current.leads || c.previous.leads || c.pipeline.open_quotes || c.current.signed).map(c => ({ canal: c.label, semaine: label(c.current), semaine_precedente: label(c.previous), devis_en_cours: labelPipe(c.pipeline) })),
    a_faire: focusStats(deals, openActions),
    affaires_ouvertes_les_plus_grosses: deals.filter(d => !d.merged_into && QUOTE_STAGES.includes(d.stage) && d.amount_ht != null)
      .sort((a, b) => Number(b.amount_ht) - Number(a.amount_ht)).slice(0, 5)
      .map(d => ({ etape: d.stage, prestation: d.service || 'non précisé', 'montant HT (€)': Number(d.amount_ht), ville: d.city || 'non précisée' }))
  }
  const nothing = !deals.length || (!kpi.total.current.leads && !kpi.total.previous.leads && !kpi.total.pipeline.open_quotes && !openActions.length)
  let report, check = null, usage = { input_tokens: 0, output_tokens: 0 }, model = null
  if (nothing) {
    report = 'Pas assez de données pour une analyse : aucune demande la semaine passée ni la précédente, aucun devis en cours et aucune action ouverte. Aucune recommandation chiffrée possible.'
  } else {
    const r = await callClaude({
      agent: 'margaux', supabase: dryRun ? null : supabase, timeoutMs: 120000,
      params: { max_tokens: 8000, system: SYSTEM, messages: [{ role: 'user', content: `<kpi>\n${JSON.stringify(payload, null, 1)}\n</kpi>\n\nÉcris l'analyse de la semaine du ${kpi.period.start} au ${kpi.period.end}.` }] }
    })
    report = r.text.trim(); usage = r.usage; model = r.model
    check = reportCheck(report, payload)
  }
  const row = { period_start: kpi.period.start, period_end: kpi.period.end, kpis: payload, report, report_check: check, dry_run: dryRun, model, input_tokens: usage.input_tokens, output_tokens: usage.output_tokens }
  if (!dryRun) {
    const { error } = await supabase.from('margaux_reports').insert(row)
    if (error) throw new Error(`margaux_reports : ${error.message}`)
  }
  return row
}

// claude_usage rows of the last ~13 months, first tracked day, manual costs.
async function loadCostContext(supabase) {
  const since = new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)
  const [{ data: usage, error: e1 }, { data: first }, { data: costs }] = await Promise.all([
    supabase.from('claude_usage').select('day, agent_slug, model, input_tokens, output_tokens, cache_read_tokens').gte('day', since).limit(20000),
    supabase.from('claude_usage').select('day').order('day', { ascending: true }).limit(1),
    supabase.from('channel_costs').select('channel, month, amount_eur, note').limit(2000)
  ])
  const outreach = await require('./outreach').loadOutreach(supabase)
  return { usage: e1 ? [] : usage || [], usageSince: first?.[0]?.day || null, costs: costs || [], outreach }
}

module.exports = { runWeeklyReport, reportCheck, focusStats, loadCostContext, SYSTEM }
