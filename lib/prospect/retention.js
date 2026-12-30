// Durée de conservation des contacts de prospection (règle du 30/12/2026),
// pour Sacha et Paul :
// - jamais contacté (aucun email envoyé) : supprimé 6 mois après son ajout ;
// - contacté sans jamais répondre : supprimé 3 ans après le premier email ;
// - liste d'opposition (table unsubscribes) et entreprises exclues
//   (opposition SIRENE, refus publié, désinscription, plainte) : conservées,
//   pour ne jamais recontacter ;
// - un contact qui a répondu devient une affaire (pipeline) : non concerné.
// Les emails liés partent avec la cible (clé étrangère « on delete cascade »).
'use strict'
const KEEP = ['exclu', 'désinscrit', 'plainte', 'répondu']
const DAY = 86400000

async function purge(supabase, { now = new Date(), dryRun = false } = {}) {
  const sixMonths = new Date(now.getTime() - 182 * DAY).toISOString()
  const threeYears = new Date(now.getTime() - 3 * 365 * DAY).toISOString()
  const out = {}
  for (const table of ['sacha_targets', 'paul_targets']) {
    const never = await supabase.from(table).select('id').is('first_sent_at', null).lt('created_at', sixMonths).not('status', 'in', `(${KEEP.map(s => `"${s}"`).join(',')})`).limit(2000)
    const silent = await supabase.from(table).select('id').not('first_sent_at', 'is', null).lt('first_sent_at', threeYears).is('replied_at', null).not('status', 'in', `(${KEEP.map(s => `"${s}"`).join(',')})`).limit(2000)
    if (never.error || silent.error) { out[table] = { erreur: (never.error || silent.error).message }; continue }
    const ids = [...(never.data || []), ...(silent.data || [])].map(r => r.id)
    if (ids.length && !dryRun) {
      for (let i = 0; i < ids.length; i += 200) await supabase.from(table).delete().in('id', ids.slice(i, i + 200))
    }
    out[table] = { jamais_contactes_6_mois: (never.data || []).length, sans_reponse_3_ans: (silent.data || []).length, supprimes: dryRun ? 0 : ids.length }
  }
  return out
}

module.exports = { purge }
