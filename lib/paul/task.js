// Paul — cron / admin entry (api/agents/tasks.js?agent=paul&action=prepare|daily).
const paul = require('./index')
const { logActivity } = require('../activity')

const migrationMessage = 'Migration 025 non exécutée dans Supabase : Paul n\'est pas encore disponible.'
const isMigrationError = (e) => /paul_|relation|does not exist|schema cache/i.test(e?.message || '')

async function run({ supabase, action = 'daily', trigger = 'cron', settings, cron = false }) {
  const notify = cron ? paul.nordineNotifier() : null
  if (action === 'prepare') {
    const r = await paul.runPrepare({ supabase, trigger, notify })
    await logActivity(supabase, { agent: 'paul', kind: 'paul_prepare', summary: `Paul : ${r.discovered} nouvelle(s) entreprise(s), ${r.enriched} site(s) consulté(s), ${r.with_email} adresse(s) générique(s) trouvée(s)${r.budget_stopped ? ' — budget atteint' : ''}`, meta: r })
    return r
  }
  const r = await paul.runDaily({ supabase, trigger, notify, settings })
  await logActivity(supabase, { agent: 'paul', kind: 'paul_daily', summary: `Paul (${r.mode}) : ${r.drafts} brouillon(s), ${r.followups} relance(s), ${r.schedule?.scheduled || 0} email(s) programmé(s)${r.stopped ? ' — en pause' : ''}${r.budget_stopped ? ' — budget atteint' : ''}`, meta: r })
  return r
}

module.exports = { run, migrationMessage, isMigrationError }
