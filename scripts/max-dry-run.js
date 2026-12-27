// Test à blanc de Max, sans Telegram et sans base : 5 messages simulés.
// Les DONNÉES sont FICTIVES (jeu de test ci-dessous) ; les réponses viennent du
// vrai modèle (claude-sonnet-5-5, clé ANTHROPIC_API_KEY de l'environnement).
// Aucune action n'est exécutée : on affiche seulement les demandes de confirmation.
//   node scripts/max-dry-run.js
'use strict'
const { create } = require('../lib/max/data')
const { memoryStore } = require('../lib/max/store')
const agent = require('../lib/max/agent')
const { messageFor, isQuiet } = require('../lib/max/notify')

// ── Jeu de test FICTIF ────────────────────────────────────────────────────────
const now = new Date()
const ago = (d) => new Date(now.getTime() - d * 86400000).toISOString()
const day = (d) => ago(d).slice(0, 10)
const TABLES = {
  agents: [
    { slug: 'victoria', name: 'Victoria', status: 'active' }, { slug: 'marco', name: 'Marco', status: 'active' },
    { slug: 'chloe', name: 'Chloé', status: 'paused' }, { slug: 'hugo', name: 'Hugo', status: 'paused' },
    { slug: 'alice', name: 'Alice', status: 'active' }, { slug: 'margaux', name: 'Margaux', status: 'active' },
    { slug: 'oscar', name: 'Oscar', status: 'active' }, { slug: 'sacha', name: 'Sacha', status: 'paused' },
    { slug: 'max', name: 'Max', status: 'active' }
  ],
  settings: [{ paused_all: false, auto_send: true, test_mode: false }],
  agent_health: [
    { agent_slug: 'marco', last_success_at: ago(1), last_error_at: null },
    { agent_slug: 'alice', last_success_at: ago(0.2), last_error_at: null },
    { agent_slug: 'oscar', last_success_at: ago(0.3), last_error_at: null }
  ],
  claude_usage: [
    { agent_slug: 'marco', model: 'claude-sonnet-5-5', input_tokens: 900000, output_tokens: 160000, cache_read_tokens: 0 },
    { agent_slug: 'alice', model: 'claude-sonnet-5-5', input_tokens: 400000, output_tokens: 40000, cache_read_tokens: 0 }
  ],
  leads: [{ id: 't1', created_at: ago(1), name: 'Test Dupont', company: 'Copro Test', project_type: 'Nettoyage toiture', source: 'devis_instantane', score: 'hot', status: 'new', message: 'DONNÉE DE TEST' }],
  marco_drafts: [],
  blog_topics: [{ id: 'bt1', topic: '[TEST] Démoussage de toiture : quand le faire ?', kind: 'nouvel', priority: 3, status: 'pending' }]
}
const DASH = {
  margaux: (q) => q.view === 'kpi'
    ? { target: { month: '2026-12', target_ht: 20000, signed_ht: 8400, signed_count: 3, progress_pct: 42, gap_ht: 11600, days_left: 4, quotes_needed: 9, quote_to_signed_pct: 28, avg_signed_ht: 2800 },
        kpi: { total: { current: { leads: 14, quotes_sent: 9, signed: 3 }, previous: { leads: 11, quotes_sent: 7, signed: 2 }, pipeline: { open_quotes: 6, value_ht: 17200, without_amount: 1 } } } }
    : { deals: [{ id: 'd1', title: 'Façade mairie (TEST)', company: 'Mairie de Testville', stage: 'Devis envoyé' }, { id: 'd2', title: 'Toiture copro (TEST)', company: 'Copro Test', stage: 'Nouveau' }],
        actions: [{ id: 'a1', deal_id: 'd1', kind: 'relance', reason: 'Devis envoyé il y a 8 jours sans réponse : relancer par téléphone', created_at: ago(0) }, { id: 'a2', deal_id: 'd2', kind: 'rappel', reason: 'Nouvelle demande de devis instantané : rappeler sous 24 h', created_at: ago(1) }],
        meta: { actionKinds: { relance: 'Relance', rappel: 'Rappel' } } },
  tenders: () => ({ data: [
    { objet: '[TEST] Nettoyage des toitures du groupe scolaire', buyer: 'Commune de Testville', departments: ['66'], deadline: ago(-12), score: 82, decision: 'à étudier', amount_label: '≈ 18 000 € HT', size_label: 'cœur de cible', status: 'nouveau', published_on: day(0) },
    { objet: '[TEST] Démoussage et traitement des toitures de bâtiments communaux', buyer: 'Communauté de communes Test', departments: ['11'], deadline: ago(-20), score: 74, decision: 'à étudier', amount_label: null, size_label: 'cœur de cible', status: 'nouveau', published_on: day(3) },
    { objet: '[TEST] Entretien des façades vitrées', buyer: 'CHU Test', departments: ['34'], deadline: ago(-9), score: 51, decision: 'peu adapté', amount_label: '≈ 220 000 € HT', size_label: 'hors gabarit', status: 'nouveau', published_on: day(5) }
  ] }),
  oscar: () => ({
    competitors: [{ id: 'c1', name: 'Concurrent Test A', domain: 'concurrent-a.test', status: 'approuvé', score: 78, category: 'nettoyage drone' }, { id: 'c2', name: 'Concurrent Test B', domain: 'concurrent-b.test', status: 'approuvé', score: 64, category: 'couvreur' }],
    changes: [{ competitor_id: 'c1', kind: 'prix', summary: 'Affiche désormais « à partir de 9 €/m² » pour le nettoyage de toiture (TEST)', relevance: 'high', reason: 'prix public en dessous du nôtre', detected_at: ago(2) }, { competitor_id: 'c2', kind: 'page', summary: 'Nouvelle page « démoussage par drone » (TEST)', relevance: 'medium', detected_at: ago(4) }],
    budget: { cap_eur: 5, spent_eur: 1.2 }
  }),
  marco: () => ({ marcoStatus: 'active', pausedAll: false, weekly: { enabled: true, next_topic: { topic: '[TEST] Démoussage de toiture : quand le faire ?' }, topics_remaining: 9, topics_done: 4, in_progress: [] }, drafts: [{ status: 'publie', draft_title: '[TEST] Nettoyage de façade par drone : le guide', published_at: ago(6), published_slug: 'test-guide-facade' }] }),
  'agent-health': () => ({ settings: { auto_send: true, test_mode: false }, queue: { chloe: { pending: 412, dailyLimit: 90 }, hugo: { totalDue: 37, dailyLimit: 40, daysToClear: 1 } } })
}

// Mini-imitation de Supabase (filtres eq / in / gte seulement) — lecture seule.
function fakeSupabase() {
  return {
    from(table) {
      let rows = (TABLES[table] || []).slice(); let head = false
      const q = {
        select(_c, o) { head = !!(o && o.head); return q },
        eq(k, v) { rows = rows.filter(r => !(k in r) || r[k] === v); return q },
        in(k, vs) { rows = rows.filter(r => !(k in r) || vs.includes(r[k])); return q },
        gte(k, v) { rows = rows.filter(r => !(k in r) || r[k] >= v); return q },
        not() { return q }, is() { return q }, order() { return q }, limit() { return q }, range() { return q },
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        single: async () => ({ data: rows[0] || null, error: null }),
        update() { throw new Error('test à blanc : écriture interdite') }, insert() { throw new Error('test à blanc : écriture interdite') },
        then(res, rej) { return Promise.resolve({ data: head ? null : rows, count: rows.length, error: null }).then(res, rej) }
      }
      return q
    },
    rpc: async () => ({ error: null })
  }
}
const dash = async (resource, { query = {} } = {}) => DASH[resource] ? { status: 200, data: DASH[resource](query) } : { status: 404, data: { error: 'inconnu' } }

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY absent de l\'environnement')
  const supabase = fakeSupabase()
  const data = create({ supabase, dash })
  const store = memoryStore()
  const line = '─'.repeat(64)
  console.log('TEST À BLANC DE MAX — données FICTIVES, aucun envoi, aucune action exécutée\n')
  const messages = ['où on en est ?', 'des appels d\'offres ?', 'que fait la concurrence ?', 'Marco prépare un article', 'relance Chloé']
  let usage = { input: 0, output: 0 }
  const { callClaude } = require('../lib/claude')
  const counting = async (args) => { const r = await callClaude(args); usage.input += r.usage?.input_tokens || r.message?.usage?.input_tokens || 0; usage.output += r.usage?.output_tokens || r.message?.usage?.output_tokens || 0; return r }
  for (const text of messages) {
    console.log(line); console.log(`👤 Nordine : ${text}`)
    const tools = []
    await store.append('test', 'user', text)
    const out = await agent.converse({ text, chatId: 'test', data, store, callClaude: counting, log: (x) => tools.push(x.tool) })
    await store.append('test', 'assistant', out.reply)
    console.log(`   (outils appelés : ${tools.join(', ') || 'aucun'})`)
    console.log(`🤖 Max :\n${out.reply}`)
    for (const p of out.pendings) console.log(`\n🤖 Max (message avec boutons) :\n${p.summary}\n\nJe le fais ?\n   [ ✅ Confirmer ]  [ ❌ Annuler ]   ← rien n'est fait avant le clic`)
  }
  console.log(line); console.log('Commande /brief (sans IA) :\n' + (await agent.brief(data, store)).text)
  console.log(line); console.log('Exemple de notification immédiate :\n' + messageFor({ kind: 'web_quote', summary: 'Devis instantané TEST-001 envoyé depuis le site à Copro Test — Nettoyage toiture (180 m²) — 2 160 € TTC (TEST)' }).text)
  console.log(`Heures calmes en ce moment : ${isQuiet() ? 'oui (messages mis de côté, sauf demandes de devis)' : 'non'}`)
  const usd = usage.input * 2e-6 + usage.output * 10e-6
  console.log(line); console.log(`Tokens : ${usage.input} en entrée, ${usage.output} en sortie ≈ ${usd.toFixed(3)} $ pour ces 5 messages`)
}
main().catch((e) => { console.error('Échec :', e.message); process.exit(1) })
