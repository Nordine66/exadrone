#!/usr/bin/env node
// READ-ONLY: what Supabase still holds about Victoria (site chat) since the
// retired model stopped answering (default 2026-11-30). Contacts no one,
// writes nothing. Prints to the terminal only.
//
//   SUPABASE_URL=… SUPABASE_SERVICE_KEY=… node scripts/victoria-lost-requests.js [2026-11-30]
//
// Why so little can be recovered: the old api/agents/chat.js saved a lead and
// its conversation only AFTER a successful Claude reply (the LEAD_DATA block).
// When the call failed it logged only the error object (console.error('Chat
// stream error:', error)) — never the visitor's messages, email or phone.
const { createClient } = require('@supabase/supabase-js')

const since = process.argv[2] || '2026-11-30'
if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
  console.error('SUPABASE_URL et SUPABASE_SERVICE_KEY sont nécessaires (lecture seule).')
  process.exit(1)
}
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY)
const day = (d) => (d ? new Date(d).toLocaleString('fr-FR', { timeZone: 'Europe/Paris' }) : '—')

async function main() {
  console.log(`Victoria — ce que la base contient depuis le ${since} (lecture seule)\n`)

  const chat = await supabase.from('leads').select('id, created_at, name, company, email, phone, project_type, message')
    .eq('source', 'chatbot').gte('created_at', since).order('created_at')
  console.log(`1. Demandes enregistrées par le chat : ${chat.error ? 'erreur ' + chat.error.message : chat.data.length}`)
  for (const l of chat.data || []) console.log(`   - ${day(l.created_at)} · ${l.name || l.company || '?'} · ${l.email || ''} ${l.phone || ''} · ${l.project_type || ''}`)

  const conv = await supabase.from('conversations').select('id, created_at, lead_id, messages').gte('created_at', since).order('created_at')
  console.log(`\n2. Conversations enregistrées : ${conv.error ? 'erreur ' + conv.error.message : conv.data.length}`)
  for (const c of conv.data || []) {
    const firstUser = (c.messages || []).find(m => m.role === 'user')
    console.log(`   - ${day(c.created_at)} · lead ${c.lead_id || 'aucun'} · « ${String(firstUser?.content || '').slice(0, 100)} »`)
  }

  const act = await supabase.from('agent_activity').select('created_at, kind, summary').eq('agent_slug', 'victoria').gte('created_at', since).order('created_at')
  console.log(`\n3. Journal d'activité de Victoria : ${act.error ? 'erreur ' + act.error.message : act.data.length} ligne(s)`)
  for (const a of act.data || []) console.log(`   - ${day(a.created_at)} · ${a.kind} · ${String(a.summary || '').slice(0, 140)}`)

  // Not lost, but useful to cross-check: visitors who gave up on the chat may
  // have used the contact form or the instant quote instead.
  const other = await supabase.from('leads').select('created_at, source, name, company, email').neq('source', 'chatbot').gte('created_at', since).order('created_at')
  console.log(`\n4. Pour recoupement — demandes par formulaire / devis sur la même période : ${other.error ? 'erreur ' + other.error.message : other.data.length}`)
  for (const l of other.data || []) console.log(`   - ${day(l.created_at)} · ${l.source || '?'} · ${l.name || l.company || '?'} · ${l.email || ''}`)

  console.log('\nRien n\'a été modifié et personne n\'a été contacté.')
}

main().catch((e) => { console.error(e.message); process.exit(1) })
