// Rose — cron / admin entry (api/agents/tasks.js?agent=rose&action=daily).
// Synchronise les clients (affaires « Signé ») et prépare les brouillons dus ;
// n'envoie JAMAIS rien (l'envoi se fait au clic de Nordine dans l'onglet Rose).
const rose = require('./index')
const { logActivity } = require('../activity')

const migrationMessage = 'Migration 026 non exécutée dans Supabase : Rose n\'est pas encore disponible.'
const isMigrationError = (e) => /rose_|relation|does not exist|schema cache/i.test(e?.message || '')

async function run({ supabase, trigger = 'cron' }) {
  const r = await rose.runDaily({ supabase, trigger })
  const k = r.by_kind || {}
  await logActivity(supabase, { agent: 'rose', kind: 'rose_drafts', summary: `${r.drafts} brouillon(s) à valider (${k.avis || 0} demande(s) d'avis, ${k.avis_relance || 0} relance(s), ${k.entretien || 0} offre(s) d'entretien)${r.budget_stopped ? ' — budget atteint' : ''}`, meta: { ...r, count: r.drafts } })
  return r
}

module.exports = { run, migrationMessage, isMigrationError }
