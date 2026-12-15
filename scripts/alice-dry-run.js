#!/usr/bin/env node
// Alice on the last N days of REAL BOAMP data — no email, no database write.
//   node scripts/alice-dry-run.js [jours=30] [--max=60]
// Without ANTHROPIC_API_KEY: code filter only (+ rough cost estimate).
// With it: one real Claude scoring call per kept notice, measured tokens.
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const { fetchAll, normalize } = require('../lib/alice/boamp')
const { classify, serverWhere } = require('../lib/alice/filter')
const { scoreNotice, daysLeft, noticeForPrompt, SYSTEM } = require('../lib/alice/score')

const days = Number(process.argv.find(a => /^\d+$/.test(a)) || 30)
const max = Number((process.argv.find(a => a.startsWith('--max=')) || '--max=60').slice(6))
const PRICE_IN = 2 / 1e6, PRICE_OUT = 10 / 1e6 // claude-sonnet-5-5, $ per token

;(async () => {
  const now = new Date()
  const from = new Date(now - days * 86400000).toISOString().slice(0, 10)
  const { records, truncated } = await fetchAll(serverWhere(from))
  const items = records.map(r => { const n = normalize(r); return { n, c: classify(n, now) } })
  const kept = items.filter(i => i.c.keep && i.c.kind === 'tender')
  const rejected = items.filter(i => !i.c.keep && i.c.kind === 'tender')
  console.log(`BOAMP ${from} → ${now.toISOString().slice(0, 10)} : ${records.length} avis pré-sélectionnés par l'API${truncated ? ' (TRONQUÉ)' : ''}`)
  console.log(`Appels d'offres : ${kept.length} gardés par le filtre, ${rejected.length} rejetés · attributions gardées : ${items.filter(i => i.c.keep && i.c.kind === 'award').length} · rectificatifs : ${items.filter(i => i.c.kind === 'correction').length}\n`)

  const scored = []
  let tin = 0, tout = 0
  if (process.env.ANTHROPIC_API_KEY) {
    const todo = kept.slice(0, max)
    let next = 0
    const worker = async () => {
      while (next < todo.length) {
        const { n, c } = todo[next++]
        try {
          const { result, usage } = await scoreNotice(n, c)
          tin += usage.input_tokens; tout += usage.output_tokens
          scored.push({ n, r: result })
        } catch (e) { scored.push({ n, error: e.message }) }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    const ok = scored.filter(s => s.r).sort((a, b) => (b.r.score - a.r.score) || ((daysLeft(a.n.deadline) ?? 999) - (daysLeft(b.n.deadline) ?? 999)))
    console.log('══ TOP 10 ══')
    ok.filter(s => s.r.decision !== 'Ignorer').slice(0, 10).forEach((s, i) => {
      const d = daysLeft(s.n.deadline)
      console.log(`${i + 1}. [${s.r.score}] ${s.r.decision} — ${s.n.objet.slice(0, 120)}
   ${s.r.acheteur} · dép. ${s.r.departement} · limite ${s.n.deadline ? s.n.deadline.slice(0, 10) + ` (${d} j${d < 10 ? ' ⚠️' : ''})` : 'Non précisé'} · montant ${s.r.montant_estime}
   ${s.r.resume}
   Bloquant : ${s.r.point_bloquant} → ${s.r.action_recommandee}
   ${s.n.url}`)
    })
    console.log('\n══ Ignorés par Claude (motif) ══')
    ok.filter(s => s.r.decision === 'Ignorer').slice(0, 10).forEach(s => console.log(`- [${s.r.score}] ${s.n.objet.slice(0, 100)} → ${s.r.justification_score}`))
    const errs = scored.filter(s => s.error)
    if (errs.length) console.log(`\n${errs.length} notation(s) en échec : ${errs.slice(0, 3).map(e => e.error).join(' | ')}`)
  } else {
    console.log('(ANTHROPIC_API_KEY absente : pas de notation Claude, filtre seul)\n══ Gardés par le filtre (20 premiers) ══')
    kept.slice(0, 20).forEach(({ n, c }) => console.log(`- ${n.objet.slice(0, 110)} · dép. ${n.departments.join(',') || '?'} · limite ${n.deadline?.slice(0, 10) || 'Non précisé'} · ${[...c.keywords, ...c.cpv.map(x => 'CPV ' + x.slice(0, 8))].join(', ')}`))
  }

  console.log('\n══ 10 rejets du filtre, avec le motif ══')
  // One example per kind of reason first, then fill up to 10.
  const pick = [], seen = new Set()
  for (const r of rejected) { const k = r.c.reasons.map(x => x.split(' :')[0].replace(/\s*\(.*$/, '')).join('+'); if (!seen.has(k)) { pick.push(r); seen.add(k) } }
  for (const r of rejected) { if (pick.length >= 10) break; if (!pick.includes(r)) pick.push(r) }
  pick.splice(10)
  pick.forEach(({ n, c }) => console.log(`- ${n.objet.slice(0, 100)} → ${c.reasons.join(' ; ')}`))

  // Monthly cost: measured tokens when available, else a rough estimate.
  const perMonth = kept.length * (30 / days)
  if (scored.length && tin) {
    const per = (tin * PRICE_IN + tout * PRICE_OUT) / scored.length
    console.log(`\nCoût MESURÉ : ${scored.length} notations, ${tin} tokens entrée / ${tout} sortie → ${(per * 100).toFixed(2)} ct$ par avis → ≈ ${(per * perMonth).toFixed(2)} $ / mois pour ~${Math.round(perMonth)} avis notés/mois (hors brouillons « Préparer la réponse »).`)
  } else {
    const avgChars = kept.reduce((s, { n, c }) => s + noticeForPrompt(n, c).length, 0) / Math.max(1, kept.length) + SYSTEM.length
    const estIn = avgChars / 3.2, estOut = 2500
    const per = estIn * PRICE_IN + estOut * PRICE_OUT
    console.log(`\nCoût ESTIMÉ (non mesuré) : ~${Math.round(estIn)} tokens entrée + ~${estOut} sortie (réflexion comprise) par avis → ≈ ${(per * 100).toFixed(1)} ct$ par avis → ≈ ${(per * perMonth).toFixed(2)} $ / mois pour ~${Math.round(perMonth)} avis/mois.`)
  }
  console.log('Aucun email envoyé, aucune écriture en base.')
})().catch(e => { console.error(e); process.exit(1) })
