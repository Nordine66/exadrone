// Rose — essai à blanc : écrit 2 exemples (demande d'avis, offre d'entretien)
// pour un client FICTIF clairement marqué comme tel. Aucune écriture en base,
// aucun email : la clé Resend est retirée de l'environnement avant tout.
//   ANTHROPIC_API_KEY=… node scripts/rose-dry-run.js [--json=chemin]
delete process.env.RESEND_API_KEY
delete process.env.NOTIFICATION_EMAIL
process.env.CLAUDE_ALERTS = 'off'
const fs = require('fs')
const { writeEmail } = require('../lib/rose/writer')
const { compose } = require('../lib/rose/mail')
const { Meter, SERVICE_LABEL } = require('../lib/rose')

// Client d'exemple : AUCUNE donnée réelle.
const SAMPLE = { id: 'exemple', name: '[Client fictif]', greeting_name: null, company: '[Copropriété d\'exemple]', email: 'client.exemple@example.invalid', city: 'Paris', service: 'toiture', job_done_at: '2027-02-15' }

;(async () => {
  const meter = new Meter({ capEur: 1 })
  const out = []
  for (const kind of ['avis', 'entretien']) {
    const client = { ...SAMPLE, service_label: SERVICE_LABEL[SAMPLE.service] }
    const d = await writeEmail(kind, client, { meter })
    const m = compose({ client: SAMPLE, kind, objet: d.objet, texte: d.texte, referral: kind === 'entretien' })
    out.push({ kind, subject: d.objet, check: d.check || null, text: m.text })
    console.log(`\n===== ${kind} =====\nObjet : ${d.objet}\nContrôle : ${d.check || 'OK'}\n\n${m.text}`)
  }
  console.log(`\nCoût : ${meter.runEur.toFixed(4)} €`)
  const j = process.argv.find(a => a.startsWith('--json='))
  if (j) fs.writeFileSync(j.slice(7), JSON.stringify({ emails: out, cost_eur: meter.runEur }, null, 2))
})().catch(e => { console.error(e.message); process.exit(1) })
