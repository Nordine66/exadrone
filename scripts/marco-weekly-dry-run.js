// Test à blanc de la publication hebdomadaire de Marco, sans base de données :
// les sujets du plan sont lus dans la migration 017, l'état est gardé en
// mémoire (aucune écriture Supabase), les appels IA sont réels (recherche,
// brouillon, vérification des faits, corrections automatiques). Aucune
// publication, aucun email : on s'arrête à « publierait / bloquerait ».
// node scripts/marco-weekly-dry-run.js [--done=1]   (--done : rangs du plan déjà publiés)
const fs = require('fs')
const path = require('path')
process.env.MARCO_AUTOPUBLISH = 'ON'
delete process.env.RESEND_API_KEY // aucun email possible

// ── Base en mémoire (sous-ensemble du client Supabase) ──────────────────────
function memoryDb(seed) {
  const tables = seed
  let n = 1
  const writes = []
  const get = (r, c) => r[c]
  function builder(table) {
    const st = { table, filters: [], op: 'select', payload: null, single: false, limit: null, order: [] }
    const rows = () => (tables[table] = tables[table] || [])
    const match = (r) => st.filters.every(f => f(r))
    const b = {
      select() { return b }, single() { st.single = true; return b }, maybeSingle() { st.single = true; return b },
      eq(c, v) { st.filters.push(r => String(get(r, c)) === String(v)); return b },
      neq(c, v) { st.filters.push(r => String(get(r, c)) !== String(v)); return b },
      in(c, vs) { st.filters.push(r => vs.map(String).includes(String(get(r, c)))); return b },
      is(c, v) { st.filters.push(r => (v === null ? get(r, c) == null : get(r, c) === v)); return b },
      not(c, op, v) { st.filters.push(r => (op === 'is' && v === null ? get(r, c) != null : true)); return b },
      gte(c, v) { st.filters.push(r => get(r, c) != null && String(get(r, c)) >= String(v)); return b },
      lte(c, v) { st.filters.push(r => get(r, c) != null && String(get(r, c)) <= String(v)); return b },
      gt(c, v) { st.filters.push(r => get(r, c) != null && String(get(r, c)) > String(v)); return b },
      contains() { return b }, or() { return b },
      order(c, o = {}) { st.order.push([c, o.ascending !== false]); return b },
      limit(k) { st.limit = k; return b },
      insert(p) { st.op = 'insert'; st.payload = p; return b },
      upsert(p) { st.op = 'upsert'; st.payload = p; return b },
      update(p) { st.op = 'update'; st.payload = p; return b },
      delete() { st.op = 'delete'; return b },
      then(res, rej) { try { res(run()) } catch (e) { rej(e) } }
    }
    function run() {
      const now = new Date().toISOString()
      if (st.op === 'insert' || st.op === 'upsert') {
        const list = (Array.isArray(st.payload) ? st.payload : [st.payload]).map(p => ({ id: `mem-${n++}`, created_at: now, updated_at: now, ...p }))
        rows().push(...list); writes.push(`${st.op} ${table}`)
        return { data: st.single ? list[0] : list, error: null }
      }
      if (st.op === 'update') {
        const hit = rows().filter(match); hit.forEach(r => Object.assign(r, st.payload)); writes.push(`update ${table}`)
        return { data: st.single ? hit[0] || null : hit, error: null }
      }
      if (st.op === 'delete') return { data: null, error: null }
      let out = rows().filter(match)
      for (const [c, asc] of st.order.slice().reverse()) out = out.slice().sort((a, b2) => ((a[c] ?? '') > (b2[c] ?? '') ? 1 : (a[c] ?? '') < (b2[c] ?? '') ? -1 : 0) * (asc ? 1 : -1))
      if (st.limit != null) out = out.slice(0, st.limit)
      return { data: st.single ? out[0] || null : out, error: st.single && !out[0] ? { message: 'not found' } : null, count: out.length }
    }
    return b
  }
  return { from: builder, rpc: async () => ({ data: null, error: null }), _writes: writes, _tables: tables }
}

// Sujets du plan : migration 017, mot pour mot.
function planTopics() {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/017_marco_plan_seo_topics.sql'), 'utf8')
  const block = sql.slice(sql.indexOf('insert into blog_topics'), sql.indexOf(';', sql.indexOf('insert into blog_topics')))
  const out = []
  for (const m of block.matchAll(/\('((?:[^']|'')*)', '((?:[^']|'')*)', 'pending', '(\w+)', (null|'[^']*'), '([^']*)', (\d+), '((?:[^']|'')*)'\)/g)) {
    out.push({ id: Number(m[6]), topic: m[1].replace(/''/g, "'"), target_keyword: m[2].replace(/''/g, "'"), status: 'pending', kind: m[3], existing_path: m[4] === 'null' ? null : m[4].slice(1, -1), service_page: m[5], priority: Number(m[6]), plan: m[7].replace(/''/g, "'") })
  }
  return out
}

;(async () => {
  const done = String((process.argv.find(a => a.startsWith('--done=')) || '--done=1').split('=')[1]).split(',').filter(Boolean).map(Number)
  const topics = planTopics()
  const db = memoryDb({
    blog_topics: topics,
    marco_drafts: done.map(p => ({ id: `pub-${p}`, blog_topic_id: String(p), topic: topics.find(t => t.priority === p).topic, kind: topics.find(t => t.priority === p).kind, status: 'publie', published_at: '2026-12-21T09:00:00Z', created_at: '2026-12-19T09:00:00Z', draft_title: topics.find(t => t.priority === p).topic, weekly_auto: false })),
    blog_articles: [], seo_imports: [], agents: [{ slug: 'marco', status: 'active', config: {} }], agent_activity: [], agent_health: []
  })
  const weekly = require('../lib/marco/weekly')
  const emails = []
  const sendEmail = async (e) => { emails.push(e) }
  const log = (m) => console.error('·', m)
  const sunday = new Date('2026-12-27T17:10:00Z') // dimanche 18 h 10, heure de Paris
  console.log(`Plan : ${topics.length} sujets (migration 017), déjà publiés : rang(s) ${done.join(', ') || 'aucun'}.`)
  const status0 = await weekly.weeklyStatus(db)
  console.log(`Statut avant : ${status0.topics_done} traité(s), ${status0.topics_remaining} restant(s), prochain : « ${status0.next_topic?.topic} » (${status0.next_topic?.kind}), dernier publié : ${status0.last_published?.title || 'aucun'}\n`)
  const t0 = Date.now()
  let r
  for (let pass = 1; pass <= 4; pass++) {
    r = await weekly.prepareStep(db, { deadline: Date.now() + 280000, now: sunday, log, sendEmail })
    console.log(`Passage du dimanche n°${pass} : ${r.steps ? r.steps.join(' → ') || 'rien à faire' : r.message || r.error} (${r.status || ''})`)
    if (!r.steps || !r.steps.length) break
  }
  const monday = new Date('2026-12-28T05:10:00Z')
  const p = await weekly.publishStep(db, { now: monday, dryRun: true, sendEmail })
  const d = p.draft || db._tables.marco_drafts.find(x => x.weekly_auto)
  console.log(`\n══ Lundi 6 h (simulation) : ${p.wouldPublish ? 'PUBLIERAIT' : 'BLOQUERAIT'} ══`)
  if (d) {
    console.log(`Titre : ${d.draft_title}\nMeta : ${d.draft_meta}\nAdresse : /blog/${d.kind === 'amelioration' ? d.existing_slug : d.draft_slug}\nMot-clé : ${d.target_keyword}`)
    console.log(`Sources : ${(d.sources || []).length} (${(d.sources || []).filter(s => s.officielle).length} officielle(s)) — ${(d.sources || []).map(s => s.url).join(' ; ')}`)
    const fc = d.fact_check?.affirmations || []
    console.log(`Vérification des faits : ${fc.length} affirmation(s) — ${['source', 'fait_entreprise', 'prix_valide', 'evidence', 'reponse_terrain', 'non_etayee'].map(k => `${k} ${fc.filter(a => a.statut === k).length}`).join(', ')}`)
    console.log(`Doublon : ${d.duplicate_check?.is_duplicate ? 'OUI' : 'non'} · Corrections automatiques : ${d.auto_fix?.tentatives || 0} · Blocages restants : ${(d.blockers || []).length ? d.blockers.join(' ; ') : 'aucun'}`)
    if (!p.wouldPublish) console.log(`Motif : ${p.reason}`)
    const notify = require('../lib/marco/notify')
    const mail = p.wouldPublish ? notify.weeklyPublishedEmail({ draft: d, url: `https://exadrone-enterprise.com/blog/${d.kind === 'amelioration' ? d.existing_slug : d.draft_slug}` }) : notify.weeklyBlockedEmail({ draft: d, reason: p.reason })
    console.log(`\nEmail qui serait envoyé (NON envoyé) — objet : ${mail.subject}\n${mail.text}`)
    fs.writeFileSync(path.join(process.env.MARCO_DRY_OUT || '/tmp', 'marco-weekly-draft.html'), `<h2>${d.draft_title}</h2>\n${d.draft_html || ''}`)
  }
  console.log(`\nDurée ${Math.round((Date.now() - t0) / 1000)} s · écritures simulées en mémoire : ${db._writes.length} (aucune dans Supabase) · emails réellement envoyés : 0`)
})().catch(e => { console.error(e); process.exit(1) })
