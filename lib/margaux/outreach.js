// Margaux — emails sent and replies per acquisition channel, for the reply
// rate of the KPI tab. Only real sends count (test-mode copies redirected to
// Nordine are left out). A table that does not exist yet (migration not run)
// is simply skipped: its channel shows « — ».
//   paul : premiers emails aux partenaires (paul_emails step 1) ; réponses = paul_targets.replied_at
//   rose : offres d'entretien aux clients (rose_emails kind « entretien ») ; réponses = rose_emails.replied_at
const since = () => new Date(Date.now() - 400 * 86400000).toISOString()

const SOURCES = {
  paul: async (supabase) => {
    const [{ data: sent, error }, { data: rep, error: e2 }] = await Promise.all([
      supabase.from('paul_emails').select('sent_at').eq('step', 1).in('status', ['envoyé', 'rebond', 'plainte']).not('redirected', 'is', true).gte('sent_at', since()).limit(20000),
      supabase.from('paul_targets').select('replied_at').not('replied_at', 'is', null).gte('replied_at', since()).limit(20000)
    ])
    if (error || e2) return null
    return { sent: (sent || []).map(r => r.sent_at), replies: (rep || []).map(r => r.replied_at) }
  },
  rose: async (supabase) => {
    const { data, error } = await supabase.from('rose_emails').select('sent_at, replied_at').eq('kind', 'entretien').eq('status', 'envoyé').not('redirected', 'is', true).gte('sent_at', since()).limit(20000)
    if (error) return null
    return { sent: (data || []).map(r => r.sent_at), replies: (data || []).filter(r => r.replied_at).map(r => r.replied_at) }
  }
}

async function loadOutreach(supabase) {
  const out = {}
  await Promise.all(Object.entries(SOURCES).map(async ([channel, load]) => {
    try { const r = await load(supabase); if (r) out[channel] = r } catch (e) { /* table absente */ }
  }))
  return out
}

module.exports = { loadOutreach }
