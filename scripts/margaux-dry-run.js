#!/usr/bin/env node
// Margaux — daily routine (step 3) + weekly analysis (step 4), WITHOUT any
// email and WITHOUT any database write. Prints counts only (no personal data).
//   node scripts/margaux-dry-run.js [--max-drafts=5] [--demo] [--date=2027-01-20]
// --date simulates « today » (the 2027 targets start in January).
// With SUPABASE_URL + SUPABASE_SERVICE_KEY: reads the real data (read-only).
//   If migration 019 is not run yet, the deals are rebuilt in memory from the
//   sources (leads, devis, réponses, appels d'offres suivis).
// Without them (or with --demo): runs on an anonymous DEMO set, clearly labelled.
// With ANTHROPIC_API_KEY: real Claude calls (drafts + report), measured tokens.
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const { collectSources } = require('../lib/margaux/sync')
const { runDailyRoutine } = require('../lib/margaux/routine')
const { runWeeklyReport } = require('../lib/margaux/weekly')
const { computeKpis, CLAUDE_PRICE } = require('../lib/margaux/kpi')
const { ACTION_KINDS, CHANNELS } = require('../lib/margaux/constants')
const { targetProgress, DEFAULT_TARGETS } = require('../lib/margaux/targets')

const maxDrafts = Number((process.argv.find(a => a.startsWith('--max-drafts=')) || '--max-drafts=5').split('=')[1])
const demo = process.argv.includes('--demo') || !process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY
const dateArg = (process.argv.find(a => a.startsWith('--date=')) || '').split('=')[1]
const now = dateArg ? new Date(`${dateArg}T09:00:00Z`) : new Date()
const ago = (d, h = 0) => new Date(now - d * 86400000 - h * 3600000).toISOString()
const dueAgo = (d) => ago(d).slice(0, 10)

// Anonymous demo set: one deal per situation Margaux must catch, plus a few
// closed ones so the weekly KPI have something to read. NOT real data.
function demoDeals() {
  const base = { merged_into: null, first_reply_at: null, qualified_at: null, quote_sent_at: null, followed_up_at: null, signed_at: null, next_action: null, next_action_due: null, contact_phone: null, contact_email: 'x@example.invalid', city: null, notes: null }
  return [
    { ...base, id: 'd1', title: 'Commune A — démoussage toiture école', channel: 'site_formulaire', company_type: 'mairie', service: 'toiture', department: '66', amount_ht: null, stage: 'Nouveau', lead_at: ago(2) },
    { ...base, id: 'd2', title: 'Syndic B — façade résidence', channel: 'victoria', company_type: 'syndic', service: 'facade', department: '75', amount_ht: null, stage: 'Nouveau', lead_at: ago(1, 6), contact_phone: '0600000000' },
    { ...base, id: 'd3', title: 'Entreprise C — toiture entrepôt 1 800 m²', channel: 'devis_instantane', company_type: 'entreprise', service: 'toiture', department: '11', amount_ht: 10620, stage: 'Devis envoyé', lead_at: ago(12), first_reply_at: ago(11), quote_sent_at: ago(8) },
    { ...base, id: 'd4', title: 'Commune D — toitures et façades salle polyvalente', channel: 'devis_admin', company_type: 'mairie', service: 'toiture', department: '31', amount_ht: 9900, stage: 'Relancé', lead_at: ago(30), first_reply_at: ago(29), quote_sent_at: ago(20), followed_up_at: ago(12), contact_phone: '0500000000' },
    { ...base, id: 'd5', title: 'Bailleur E — panneaux solaires', channel: 'chloe_hugo', company_type: 'bailleur', service: 'solaire', department: '34', amount_ht: 2500, stage: 'Négociation', lead_at: ago(25), first_reply_at: ago(24), quote_sent_at: ago(15), next_action: 'Rappeler pour la date de visite', next_action_due: dueAgo(2) },
    { ...base, id: 'd6', title: 'Commune F — façade mairie', channel: 'telephone', company_type: 'mairie', service: 'facade', department: '66', amount_ht: 4800, stage: 'Signé', lead_at: ago(14), first_reply_at: ago(14), quote_sent_at: ago(10), signed_at: ago(3) },
    { ...base, id: 'd7', title: 'Entreprise G — bardage', channel: 'site_formulaire', company_type: 'entreprise', service: 'bardage', department: '13', amount_ht: 3100, stage: 'Perdu', lost_reason: 'prix', lead_at: ago(9), first_reply_at: ago(8), quote_sent_at: ago(6), lost_at: ago(4) },
    { ...base, id: 'd8', title: 'Particulier H — toiture maison', channel: 'devis_instantane', company_type: 'particulier', service: 'toiture', department: '66', amount_ht: 390, stage: 'Qualifié', lead_at: ago(5), first_reply_at: ago(4, 20) }
  ]
}

async function realDeals() {
  const { getSupabase } = require('../lib/supabase')
  const supabase = getSupabase()
  const { data, error } = await supabase.from('deals').select('*').is('merged_into', null).limit(5000)
  const { rows, warnings } = await collectSources(supabase)
  if (error) { // migration 019 pas encore exécutée : affaires reconstruites en mémoire
    return { supabase, migration: false, warnings, deals: rows.map((r, i) => ({ id: `mem-${i}`, merged_into: null, first_reply_at: null, quote_sent_at: null, followed_up_at: null, signed_at: null, ...r })) }
  }
  const known = new Set((data || []).map(d => `${d.source}|${d.source_id}`))
  const fresh = rows.filter(r => !known.has(`${r.source}|${r.source_id}`)).map((r, i) => ({ id: `mem-${i}`, merged_into: null, ...r }))
  return { supabase, migration: true, warnings, deals: [...(data || []), ...fresh], fresh: fresh.length }
}

;(async () => {
  const src = demo ? { deals: demoDeals(), migration: null, warnings: [] } : await realDeals()
  console.log(demo
    ? '══ Données de DÉMONSTRATION anonymes (Supabase non configuré en local) — pas les vraies affaires ══'
    : `══ Données réelles, lecture seule${src.migration ? '' : ' (migration 019 non exécutée : affaires reconstruites en mémoire depuis les sources)'} ══`)
  if (src.warnings.length) console.log(`Avertissements de lecture : ${src.warnings.join(' | ')}`)

  const deals = src.deals
  const byStage = {}; const byChannel = {}
  deals.forEach(d => { byStage[d.stage] = (byStage[d.stage] || 0) + 1; byChannel[d.channel] = (byChannel[d.channel] || 0) + 1 })
  console.log(`\nAffaires : ${deals.length}${src.fresh ? ` (dont ${src.fresh} nouvelles depuis les sources)` : ''}`)
  console.log(`  par étape : ${Object.entries(byStage).map(([k, v]) => `${k} ${v}`).join(' · ') || '—'}`)
  console.log(`  par canal : ${Object.entries(byChannel).map(([k, v]) => `${CHANNELS[k] || k} ${v}`).join(' · ') || '—'}`)

  // Étape 3 — routine quotidienne (aucune écriture, aucun email)
  const hasKey = !!process.env.ANTHROPIC_API_KEY
  const routine = await runDailyRoutine({ supabase: null, dryRun: true, maxDrafts: hasKey ? maxDrafts : 0, deals, history: [], now })
  console.log(`\n══ Routine quotidienne ══`)
  console.log(`Actions détectées : ${routine.detected}`)
  Object.entries(routine.by_kind).forEach(([k, v]) => console.log(`  - ${ACTION_KINDS[k]} : ${v}`))
  console.log(`Brouillons rédigés : ${routine.drafted}${hasKey ? ` (plafond ${maxDrafts} pour ce test)` : ' (ANTHROPIC_API_KEY absente)'} · en échec : ${routine.draft_errors} · signalés « à vérifier » : ${routine.flagged}`)
  console.log(`Email du matin : ${routine.email ? `serait envoyé à Nordine — objet « ${routine.email.subject} »` : 'aucun (rien à faire)'} — NON envoyé (essai)`)
  if (demo) {
    const sample = routine.items.find(i => i.draft_text)
    if (sample) console.log(`\nExemple de brouillon (affaire de démonstration « ${sample.deal.title} », ${sample.draft_kind}) :\n${sample.draft_subject ? `Objet : ${sample.draft_subject}\n` : ''}${sample.draft_text}${sample.draft_check ? `\n⚠️ ${sample.draft_check}` : ''}`)
  }

  // Objectif du mois (revenue_targets ; valeurs de la migration 019 si la table n'existe pas encore)
  let targets = DEFAULT_TARGETS, targetsFrom = 'objectifs 2027 de la migration 019 (table pas encore créée ou données de démonstration)'
  if (!demo && src.migration) {
    const { data, error } = await src.supabase.from('revenue_targets').select('month, target_ht').limit(240)
    if (!error) { targets = data || []; targetsFrom = 'table revenue_targets' }
  }
  const tp = targetProgress(deals, targets, { now })
  console.log(`\n══ Objectif de ${tp.month} (${targetsFrom}) ══`)
  if (tp.target_ht == null) console.log(`Aucun objectif pour ce mois. Signé : ${tp.signed_ht} € HT.`)
  else {
    console.log(`Signé ${tp.signed_ht} € HT sur ${tp.target_ht} € (${tp.progress_pct} %) · écart ${tp.gap_ht} € · ${tp.days_left} jour(s) restant(s) · ${tp.quotes_sent_this_month} devis envoyé(s) ce mois`)
    console.log(`Taux devis → signé (90 j) : ${tp.quote_to_signed_pct ?? '—'} % (${tp.rate_signed}/${tp.rate_quotes}) · montant moyen signé : ${tp.avg_signed_ht ?? '—'} € · devis à envoyer (estimation au taux actuel) : ${tp.quotes_needed ?? '—'}${tp.why ? ` — ${tp.why}` : ''}`)
  }

  // Étape 4 — analyse hebdomadaire (non enregistrée)
  const ctx = { usage: [], usageSince: null, costs: [] }
  const openActions = routine.items.map(i => ({ deal_id: i.deal.id, kind: i.kind }))
  const kpiWeek = computeKpis(deals, { kind: 'week', offset: -1, now, ...ctx })
  console.log(`\n══ KPI semaine du ${kpiWeek.period.start} au ${kpiWeek.period.end} (tous canaux) ══`)
  const t = kpiWeek.total.current
  console.log(`Leads ${t.leads} · lead→devis ${t.lead_to_quote_pct ?? '—'} % · devis ${t.quotes_sent} · devis→signé ${t.quote_to_signed_pct ?? '—'} % · signés ${t.signed} (${t.signed_amount_ht} € HT) · 1re réponse ${t.avg_first_reply_hours ?? '—'} h · devis en cours ${kpiWeek.total.pipeline.open_quotes} (${kpiWeek.total.pipeline.value_ht} € HT)`)
  const report = await runWeeklyReport({ supabase: null, dryRun: true, now, deals, openActions, ctx, targets })
  console.log(`\n══ Analyse hebdomadaire (non enregistrée) ══`)
  if (demo || !hasKey) console.log(report.report)
  else console.log(`${report.report.length} caractères rédigés (contenu non affiché : données réelles)`)
  console.log(report.report_check ? `⚠️ ${report.report_check}` : 'Contrôle : tous les chiffres de l\'analyse se retrouvent dans les KPI.')

  // Coût mesuré + estimation mensuelle
  const tin = routine.input_tokens + report.input_tokens, tout = routine.output_tokens + report.output_tokens
  const perDraft = routine.drafted ? (routine.input_tokens * CLAUDE_PRICE.input + routine.output_tokens * CLAUDE_PRICE.output) / routine.drafted : null
  const perReport = report.input_tokens ? report.input_tokens * CLAUDE_PRICE.input + report.output_tokens * CLAUDE_PRICE.output : null
  console.log(`\n══ Coût Claude (claude-sonnet-5-5, 2 $ / 10 $ par million de tokens) ══`)
  console.log(`Mesuré sur ce test : ${tin} tokens entrée / ${tout} sortie = ${((tin * CLAUDE_PRICE.input + tout * CLAUDE_PRICE.output)).toFixed(3)} $`)
  if (perDraft) console.log(`Par brouillon : ${(perDraft * 100).toFixed(2)} ct$ · par analyse : ${perReport ? (perReport * 100).toFixed(2) + ' ct$' : '—'}`)
  if (perDraft) {
    for (const perDay of [3, 10, 15]) console.log(`  si ${perDay} nouvelle(s) action(s) par jour : ≈ ${(perDraft * perDay * 30 + (perReport || 0) * 4.3).toFixed(2)} $ / mois (analyses du lundi comprises)`)
  }
  console.log('\nAucun email envoyé, aucune écriture en base.')
})().catch(e => { console.error(e.message); process.exit(1) })
