#!/usr/bin/env node
// Paul — dry run: 30 partner companies in Île-de-France and 20 in
// Pyrénées-Orientales / Occitanie from public data (SIRENE by NAF code, ADEME
// RGE list), their public contact address, 3 example emails, cost estimate.
// WITHOUT any email and WITHOUT any database write.
//   ANTHROPIC_API_KEY=… node scripts/paul-dry-run.js [--idf=30] [--sud=20] [--emails=3] [--json=out.json]
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const fs = require('fs')
const { discoverZone } = require('../lib/paul')
const { findContact } = require('../lib/paul/contact')
const { writeEmail } = require('../lib/paul/writer')
const { compose } = require('../lib/paul/mail')
const { Meter } = require('../lib/paul/meter')
const { ACTIVITIES, SCHEDULE } = require('../lib/paul/config')

const argv = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || `--${k}=${d}`).split('=')[1]
const nIdf = Number(argv('idf', 30)), nSud = Number(argv('sud', 20)), nEmails = Number(argv('emails', 3)), jsonOut = argv('json', '')
const log = (s) => process.stderr.write(`  · ${s}\n`)

;(async () => {
  if (!process.env.ANTHROPIC_API_KEY) { console.error('ANTHROPIC_API_KEY requise.'); process.exit(1) }
  const meter = new Meter({ spentBeforeEur: 0, capEur: 15 })
  const t0 = Date.now()
  const idf = await discoverZone('idf', { want: nIdf, log })
  const known = new Set(idf.targets.map(t => t.siren))
  const po = await discoverZone('po', { want: Math.ceil(nSud * 0.6), knownSirens: known, log })
  po.targets.forEach(t => known.add(t.siren))
  const occ = await discoverZone('occitanie', { want: nSud - po.targets.length, knownSirens: known, log, departments: ['11', '34', '31'] })
  const sud = { targets: [...po.targets, ...occ.targets], excluded: [...po.excluded, ...occ.excluded] }
  const tDiscover = (Date.now() - t0) / 1000

  // Contacts (same code as production). 3 at a time.
  const all = [...idf.targets, ...sud.targets]
  let next = 0, searches = 0
  const worker = async () => {
    while (next < all.length) {
      const t = all[next++]
      try { const c = await findContact(t, { meter }); t.contact = c; if (c.searched) searches++ } catch (e) { t.contact = { email: null, email_status: 'non trouvé', why: `erreur : ${e.message}` } }
      log(`${t.name} → ${t.contact.email || t.contact.why}`)
    }
  }
  await Promise.all([worker(), worker(), worker()])
  const contactEur = meter.runEur

  // Example emails: one solar installer, one roofer, one façade/cleaning company, with a contact if possible.
  const pickOne = (acts) => all.find(t => acts.includes(t.activity) && t.contact?.email) || all.find(t => acts.includes(t.activity))
  const examples = [pickOne(['solaire']), pickOne(['couverture', 'etancheite']), pickOne(['peinture', 'nettoyage', 'maintenance'])].filter(Boolean).slice(0, nEmails)
  const before = meter.runEur
  const emails = []
  for (const t of examples) {
    const d = await writeEmail(t, { meter })
    const m = compose({ to: t.contact?.email || 'adresse@exemple.fr', objet: d.objet, texte: d.texte, activity: t.activity, rge: t.rge })
    emails.push({ to: t.contact?.email || '(pas d\'adresse trouvée)', name: t.name, activity: ACTIVITIES[t.activity].label, city: t.office_commune, subject: d.objet, body: d.texte, words: d.texte.split(/\s+/).length, check: d.check, full: m.text })
  }
  const perDraft = emails.length ? (meter.runEur - before) / emails.length : 0

  const row = (t) => ({ score: t.score, name: t.name, activity: ACTIVITIES[t.activity].label, rge_solar: t.rge_solar, city: t.office_commune, department: t.department, size: t.score_detail.size, source: t.activity === 'solaire' ? 'RGE (ADEME) + SIRENE' : `SIRENE (NAF ${t.naf})`, website: t.contact?.website || null, website_source: t.contact?.website_source || null, email: t.contact?.email || null, email_status: t.contact?.email_status, why: t.contact?.why })
  const out = {
    run_at: new Date().toISOString(), discover_seconds: Math.round(tDiscover),
    idf: idf.targets.map(row), sud: sud.targets.map(row),
    excluded: { idf: idf.excluded.length, sud: sud.excluded.length, reasons: [...idf.excluded, ...sud.excluded].reduce((c, x) => { const k = x.reason.replace(/ :.*/, ''); c[k] = (c[k] || 0) + 1; return c }, {}) },
    contacts: { checked: all.length, with_email: all.filter(t => t.contact?.email).length, verified: all.filter(t => t.contact?.email_status === 'vérifié').length, web_searches: searches, cost_eur: contactEur },
    emails, cost: { contacts_eur: contactEur, per_contact_eur: contactEur / Math.max(1, all.length), per_search_eur: searches ? contactEur / searches : 0, per_draft_eur: perDraft, total_eur: meter.runEur, tokens: meter.byModel },
    schedule: SCHEDULE
  }
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 2))
  console.log(JSON.stringify({ ...out, idf: out.idf.length, sud: out.sud.length, emails: out.emails.map(e => ({ ...e, full: undefined })) }, null, 1))
})().catch(e => { console.error(e); process.exit(1) })
