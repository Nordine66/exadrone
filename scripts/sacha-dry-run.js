#!/usr/bin/env node
// Sacha — dry run: 30 target syndics in Île-de-France and 20 in
// Pyrénées-Orientales / Occitanie from the public registers (RNIC + SIRENE),
// their public contact address, 3 example emails, DNS check, cost estimate.
// WITHOUT any email and WITHOUT any database write.
//   node scripts/sacha-dry-run.js [--idf=30] [--sud=20] [--contacts=50] [--emails=3]
// Needs ANTHROPIC_API_KEY (web searches and drafts, measured cost).
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const { discoverZone } = require('../lib/sacha')
const { findContact } = require('../lib/sacha/contact')
const { writeEmail } = require('../lib/sacha/writer')
const { compose } = require('../lib/sacha/mail')
const { dnsCheck } = require('../lib/sacha/deliverability')
const { Meter } = require('../lib/sacha/meter')
const { usdEur, SCHEDULE, WEIGHTS, RNIC } = require('../lib/sacha/config')

const arg = (k, d) => Number((process.argv.find(a => a.startsWith(`--${k}=`)) || `--${k}=${d}`).split('=')[1])
const nIdf = arg('idf', 30), nSud = arg('sud', 20), nContacts = arg('contacts', 50), nEmails = arg('emails', 3)
const eur = (n) => `${n.toFixed(n > 0 && n < 0.1 ? 4 : 2).replace('.', ',')} €`
const log = (s) => process.stderr.write(`  · ${s}\n`)

;(async () => {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY requise.'); process.exit(1) }
  const meter = new Meter({ spentBeforeEur: 0, capEur: 30 })

  // 1. Cibles
  const t0 = Date.now()
  const idf = await discoverZone('idf', { want: nIdf, log })
  const po = await discoverZone('po', { want: nSud, log })
  const occ = await discoverZone('occitanie', { want: Math.ceil(nSud / 2), log })
  const sud = [...po.targets, ...occ.targets].sort((a, b) => ((a.network ? 1 : 0) - (b.network ? 1 : 0)) || (b.score - a.score)).slice(0, nSud)
  const all = [...idf.targets.slice(0, nIdf), ...sud]
  const excluded = [...idf.excluded, ...po.excluded, ...occ.excluded]
  console.log(`══ Sources : ${RNIC.label}, fichier T3 2025 (${RNIC.dataset}) + API Recherche d'entreprises (SIRENE) — lus en ${Math.round((Date.now() - t0) / 1000)} s ══`)
  console.log(`Syndics professionnels avec mandat en cours trouvés : Île-de-France ${idf.rnicCount}, Pyrénées-Orientales ${po.rnicCount}, reste de l'Occitanie ${occ.rnicCount}`)
  console.log(`Écartés après vérification SIRENE (parmi les mieux classés) : ${excluded.length}${excluded.length ? ` — ${[...new Set(excluded.map(x => x.reason))].join(' ; ')}` : ''}`)
  console.log(`Poids du score : ${Object.entries(WEIGHTS).map(([k, v]) => `${k} ${v}`).join(' · ')}`)

  // 2. Contacts (site officiel + adresse générique publiée)
  const tc = Date.now(), before = meter.runEur
  const contacts = new Map(); let next = 0
  const list = all.slice(0, nContacts)
  const worker = async () => { while (next < list.length) { const t = list[next++]; try { contacts.set(t.siren, await findContact(t, { meter })) } catch (e) { contacts.set(t.siren, { email_status: 'non trouvé', why: `erreur : ${e.message}` }) } } }
  await Promise.all([worker(), worker(), worker()])
  const contactCost = meter.runEur - before

  const show = (title, rows) => {
    console.log(`\n══ ${title} ══`)
    rows.forEach((t, i) => {
      const c = contacts.get(t.siren) || {}
      console.log(`${String(i + 1).padStart(2)}. ${t.name} — ${t.office_commune || '—'} (${t.department || '—'}) — score ${t.score}/100 — ${t.copros} copropriété(s), ${t.lots} lots${t.network ? ` — réseau : ${t.network}` : ' — indépendant'}`)
      console.log(`    Source : RNIC ${Object.entries(t.by_department).map(([d, n]) => `${d}:${n}`).join(' ')} · SIRENE ${t.facts[1]?.source_url || '—'}`)
      console.log(`    Contact : ${c.email ? `${c.email} (${c.email_status} — ${c.why}) — publié sur ${c.email_source_url}` : `aucune adresse retenue — ${c.why || 'non cherché'}`}${c.website && !c.email ? ` — site ${c.website}` : ''}`)
    })
  }
  show(`${Math.min(nIdf, idf.targets.length)} syndics cibles en Île-de-France`, all.slice(0, Math.min(nIdf, idf.targets.length)))
  show(`${sud.length} syndics cibles en Pyrénées-Orientales / Occitanie`, sud)
  const found = list.filter(t => contacts.get(t.siren)?.email)
  const verified = found.filter(t => contacts.get(t.siren).email_status === 'vérifié')
  console.log(`\nAdresses génériques trouvées : ${found.length}/${list.length} (dont ${verified.length} sur un site confirmé par SIREN ou nom + activité) — ${Math.round((Date.now() - tc) / 1000)} s, ${eur(contactCost)}`)
  const why = {}; list.forEach(t => { const c = contacts.get(t.siren); if (!c?.email) why[c?.why || '—'] = (why[c?.why || '—'] || 0) + 1 })
  console.log(`Sans adresse : ${Object.entries(why).map(([k, v]) => `${k} (${v})`).join(' ; ') || '—'}`)

  // 3. Exemples d'emails (non envoyés)
  const pick = [found.find(t => t.zone === 'idf' && !t.network), found.find(t => t.zone === 'po' && !t.network), found.find(t => t.zone === 'occitanie') || found.find(t => t.zone === 'idf' && t !== found[0])].filter(Boolean)
  for (const t of found) if (pick.length < nEmails && !pick.includes(t)) pick.push(t)
  const draftCosts = []
  let firstDraft = null
  for (const [i, t] of pick.slice(0, nEmails).entries()) {
    const b = meter.runEur
    const d = await writeEmail(t, { step: 1, meter })
    draftCosts.push(meter.runEur - b)
    const m = compose({ to: contacts.get(t.siren).email, objet: d.objet, texte: d.texte })
    console.log(`\n══ Exemple d'email ${i + 1} — ${t.name} (${t.office_commune}) — NON envoyé ══`)
    console.log(`À : ${contacts.get(t.siren).email}\nObjet : ${m.subject}\n\n${m.text}`)
    console.log(`[${d.texte.split(/\s+/).length} mots dans le corps · contrôle : ${d.check || 'OK'}]`)
    if (!firstDraft) firstDraft = { t, d }
  }
  let followCost = 0
  if (firstDraft) {
    const b = meter.runEur
    const f = await writeEmail(firstDraft.t, { step: 2, previous: firstDraft.d, meter })
    followCost = meter.runEur - b
    console.log(`\n══ Relance (J+7, seulement sans réponse) pour ${firstDraft.t.name} — NON envoyée ══\nObjet : ${f.objet}\n\n${f.texte}\n[contrôle : ${f.check || 'OK'}]`)
  }

  // 4. Délivrabilité
  const dnsr = await dnsCheck()
  console.log(`\n══ Délivrabilité du domaine d'envoi (${dnsr.domain}) ══`)
  dnsr.checks.forEach(c => console.log(`${c.ok ? '✓' : '✗'} ${c.label} : ${c.detail}`))
  dnsr.advice.forEach(a => console.log(`→ ${a}`))

  // 5. Coût
  const perContact = list.length ? contactCost / list.length : 0
  const perDraft = draftCosts.length ? draftCosts.reduce((a, b) => a + b, 0) / draftCosts.length : 0
  const yieldRate = list.length ? found.length / list.length : 0.5
  // Hypothèses : 4 jours d'envoi par semaine, 4,33 semaines par mois ; une relance pour ~85 % des premiers emails (les autres répondent, se désinscrivent ou rebondissent).
  const month = (perDay) => { const firsts = perDay * 4 * 4.33; return { firsts, total: firsts * perDraft + firsts * 0.85 * followCost + (firsts / Math.max(yieldRate, 0.2)) * perContact } }
  console.log(`\n══ Coût ══`)
  console.log(`Mesuré sur ce test : ${eur(meter.runEur)} (${meter.searches} recherches web, ${meter.input} tokens entrée / ${meter.output} sortie, 1 $ = ${usdEur()} €)`)
  for (const [m, u] of Object.entries(meter.byModel)) console.log(`   ${m} : ${u.calls} appel(s), ${u.input} / ${u.output} tokens, ${u.searches} recherche(s)`)
  console.log(`Par recherche de contact : ${eur(perContact)} (rendement ${Math.round(yieldRate * 100)} %) · par premier email : ${eur(perDraft)} · par relance : ${eur(followCost)}`)
  for (const [label, perDay] of [['mode validation (20 brouillons/jour)', SCHEDULE.validationDraftsPerDay], ['mode automatique (25 emails/jour)', SCHEDULE.autoMaxPerDay]]) {
    const r = month(perDay); console.log(`Estimation mensuelle, ${label} : ≈ ${eur(r.total)} pour ≈ ${Math.round(r.firsts)} premiers emails + relances`)
  }
  console.log(`Plafond SACHA_MONTHLY_BUDGET_EUR = ${process.env.SACHA_MONTHLY_BUDGET_EUR || 10} € · les envois eux-mêmes passent par Resend (pas de coût IA).`)
  console.log('\nAucun email envoyé, aucune écriture en base.')
})().catch(e => { console.error(e.stack || e.message); process.exit(1) })
