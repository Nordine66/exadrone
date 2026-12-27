// Stockage de Max : mémoire de conversation, actions en attente, messages des
// heures calmes, mises à jour Telegram déjà vues (migration 024).
// memoryStore() sert au test à blanc (aucune base).
'use strict'

const HISTORY = 20
const PENDING_TTL_MS = 24 * 3600 * 1000

function supabaseStore(supabase) {
  return {
    async history(chatId) {
      const { data } = await supabase.from('max_messages').select('role, content').eq('chat_id', String(chatId)).order('created_at', { ascending: false }).limit(HISTORY)
      return (data || []).reverse()
    },
    async append(chatId, role, content) {
      await supabase.from('max_messages').insert({ chat_id: String(chatId), role, content: String(content).slice(0, 8000) })
    },
    async createPending(chatId, tool, args, summary) {
      const { data, error } = await supabase.from('max_pending').insert({ chat_id: String(chatId), tool, args, summary }).select('id').single()
      if (error) throw new Error(`action en attente non enregistrée (${error.message})`)
      return data.id
    },
    // Passe « en attente » → statut, une seule fois (double clic sans effet).
    async claimPending(id, status) {
      const { data } = await supabase.from('max_pending').update({ status, decided_at: new Date().toISOString() }).eq('id', id).eq('status', 'en attente').gte('created_at', new Date(Date.now() - PENDING_TTL_MS).toISOString()).select('*').maybeSingle()
      return data || null
    },
    async getPending(id) {
      const { data } = await supabase.from('max_pending').select('*').eq('id', id).maybeSingle()
      return data || null
    },
    async finishPending(id, status, result) {
      await supabase.from('max_pending').update({ status, result: String(result || '').slice(0, 2000) }).eq('id', id)
    },
    async queue(text, kind) { await supabase.from('max_outbox').insert({ text, kind }) },
    async unsent() {
      const { data } = await supabase.from('max_outbox').select('id, text, kind, created_at').is('sent_at', null).order('created_at').limit(50)
      return data || []
    },
    async markSent(ids) { if (ids.length) await supabase.from('max_outbox').update({ sent_at: new Date().toISOString() }).in('id', ids) },
    // true si la mise à jour est nouvelle ; false si déjà traitée.
    async firstSeen(updateId) {
      const { error } = await supabase.from('max_updates').insert({ update_id: updateId })
      if (!error) return true
      return !/duplicate|unique/i.test(error.message || '') // table absente : on traite quand même
    }
  }
}

function memoryStore() {
  const msgs = []; const pend = new Map(); const out = []; let n = 0
  return {
    async history() { return msgs.slice(-HISTORY) },
    async append(chatId, role, content) { msgs.push({ role, content }) },
    async createPending(chatId, tool, args, summary) { const id = `p${++n}`; pend.set(id, { id, tool, args, summary, status: 'en attente' }); return id },
    async claimPending(id, status) { const p = pend.get(id); if (!p || p.status !== 'en attente') return null; p.status = status; return p },
    async getPending(id) { return pend.get(id) || null },
    async finishPending(id, status, result) { const p = pend.get(id); if (p) { p.status = status; p.result = result } },
    async queue(text, kind) { out.push({ id: out.length + 1, text, kind, created_at: new Date().toISOString() }) },
    async unsent() { return out.filter(o => !o.sent) },
    async markSent(ids) { out.forEach(o => { if (ids.includes(o.id)) o.sent = true }) },
    async firstSeen() { return true },
    _pending: pend
  }
}

module.exports = { supabaseStore, memoryStore, HISTORY }
