// Alice — daily public-tender watch. Never contacts a buyer, never submits a
// bid: she reads BOAMP, filters in code, scores with Claude, stores, and
// emails Nordine a short digest.
const { fetchAll, normalize } = require('./boamp')
const { classify, serverWhere } = require('./filter')
const { scoreNotice, daysLeft, NP } = require('./score')
const { alertOnce, ClaudeCallError } = require('../claude')
const size = require('./size')
const { getPage } = require('./boamp')

const FIRST_RUN_DAYS = 30
const OVERLAP_DAYS = 2 // late-indexed notices are caught by the next run (dedupe by idweb)
const SCORE_CONCURRENCY = 3
const DIGEST_MAX = 10
const URGENT_DAYS = 10
const RENEWAL_ALERT_MONTHS = 6

const isoDay = (d) => new Date(d).toISOString().slice(0, 10)
const addMonths = (dateStr, m) => { const d = new Date(`${dateStr}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return isoDay(d) }

async function windowStart(supabase, now) {
  const { data } = await supabase.from('alice_runs').select('window_to').is('error', null).eq('dry_run', false)
    .not('window_to', 'is', null).order('started_at', { ascending: false }).limit(1)
  const last = data?.[0]?.window_to
  if (!last) return isoDay(now.getTime() - FIRST_RUN_DAYS * 86400000)
  return isoDay(new Date(`${last}T00:00:00Z`).getTime() - OVERLAP_DAYS * 86400000)
}

function tenderRow(n, c) {
  return {
    idweb: n.idweb, nature: n.nature, famille: n.famille, objet: n.objet.slice(0, 1000), buyer: n.buyer,
    departments: n.departments, published_on: n.published, deadline: n.deadline, url: n.url,
    cpv: n.cpv, keywords: c.keywords, notice_text: n.text,
    ...sizeFields(n.amounts)
  }
}

// Montants bruts (size_raw, migration 022) + classe calculée avec les seuils par défaut ;
// la classe est recalculée à la lecture avec les seuils réglés dans l'admin.
function sizeFields(amounts, thresholds) {
  if (!amounts) return {}
  const k = size.classify(amounts, thresholds)
  return { size_raw: amounts, size_class: k.size_class, amount_ht: k.amount_ht, amount_label: k.amount_label.slice(0, 500) }
}
const SIZE_COLUMNS = ['size_raw', 'size_class', 'amount_ht', 'amount_label']
const sizeColumnsMissing = (error) => error && /size_raw|size_class|amount_ht|amount_label/.test(error.message || '')
const withoutSize = (row) => { const r = { ...row }; SIZE_COLUMNS.forEach(k => delete r[k]); return r }

// Avis déjà en base sans montants lus (antérieurs à la migration 022) : relus
// sur BOAMP par identifiant officiel, 50 par passage.
async function backfillSizes(supabase, thresholds, { deadline = Infinity } = {}) {
  const { data, error } = await supabase.from('tenders').select('id, idweb').is('size_raw', null).eq('cancelled', false).limit(50)
  if (error || !data?.length) return 0
  let done = 0
  for (let i = 0; i < data.length && Date.now() < deadline; i += 20) {
    const chunk = data.slice(i, i + 20)
    const page = await getPage({ where: `idweb in (${chunk.map(t => `"${t.idweb}"`).join(',')})`, limit: '20', select: 'idweb,donnees' })
    for (const r of page.results || []) {
      const t = chunk.find(x => x.idweb === r.idweb); if (!t) continue
      await supabase.from('tenders').update(sizeFields(size.extractAmounts(r.donnees), thresholds)).eq('id', t.id)
      done++
    }
  }
  return done
}

// Classe et libellé d'un avis enregistré, avec les seuils actuels.
function sizeOf(t, thresholds) {
  if (!t || !t.size_raw) return { size_class: 'inconnu', amount_ht: null, amount_label: 'montant non indiqué', rank: size.CLASS_RANK.inconnu }
  return size.classify(t.size_raw, thresholds)
}

function awardRow(n, c) {
  const a = n.award || {}
  const renewal = a.awardDate && a.durationMonths ? addMonths(a.awardDate, a.durationMonths) : null
  return {
    idweb: n.idweb, initial_idweb: a.initialIdweb || n.linked?.[0] || null, objet: n.objet.slice(0, 1000), buyer: n.buyer,
    departments: n.departments, winners: n.winners, amount: a.amount, award_date: a.awardDate,
    duration_months: a.durationMonths, renewal_estimate: renewal, published_on: n.published, url: n.url, keywords: c.keywords
  }
}

/**
 * @param {object} opts
 * @param {object} opts.supabase
 * @param {boolean} [opts.dryRun]   no digest email, run marked dry_run
 * @param {string}  [opts.trigger]  cron | admin | script
 * @param {number}  [opts.budgetMs] stop scoring before the function limit
 * @param {function}[opts.sendDigest] ({subject, html, text}) => Promise — injected (Resend)
 */
async function runAlice({ supabase, dryRun = false, trigger = 'cron', budgetMs = 230000, sendDigest = null, now = new Date(), fromDate = null, thresholds = size.DEFAULT_SIZE }) {
  const deadline = Date.now() + budgetMs
  const run = { trigger, dry_run: dryRun, fetched: 0, kept_tenders: 0, kept_awards: 0, corrections: 0, scored: 0, pending_scoring: 0, input_tokens: 0, output_tokens: 0, digest_sent: false, digest_count: 0 }
  const { data: runRow } = await supabase.from('alice_runs').insert(run).select('id').single()
  const runId = runRow?.id
  const finish = async (fields) => { if (runId) await supabase.from('alice_runs').update({ ...fields, finished_at: new Date().toISOString() }).eq('id', runId) }

  try {
    run.window_from = fromDate || await windowStart(supabase, now)
    run.window_to = isoDay(now)
    // 1. Fetch (narrowed server-side), normalize, classify in code.
    const { records, truncated } = await fetchAll(serverWhere(run.window_from), { deadline: deadline - 120000 })
    run.fetched = records.length
    const items = records.map(r => { const n = normalize(r); n.amounts = size.extractAmounts(r.donnees); return { n, c: classify(n, now) } })
    const rejected = items.filter(i => !i.c.keep)
    run.rejected_sample = rejected.slice(0, 40).map(i => ({ idweb: i.n.idweb, objet: i.n.objet.slice(0, 160), reasons: i.c.reasons }))

    // 2. New tenders (dedupe by official id: existing rows are left alone).
    const tenders = items.filter(i => i.c.keep && i.c.kind === 'tender')
    if (tenders.length) {
      const rows = tenders.map(i => tenderRow(i.n, i.c))
      let { error } = await supabase.from('tenders').upsert(rows, { onConflict: 'idweb', ignoreDuplicates: true })
      if (sizeColumnsMissing(error)) { run.size_note = 'migration 022 non exécutée : montants non enregistrés'; ({ error } = await supabase.from('tenders').upsert(rows.map(withoutSize), { onConflict: 'idweb', ignoreDuplicates: true })) }
      if (error) throw new Error(`tenders : ${error.message}`)
    }
    run.kept_tenders = tenders.length

    // 3. Corrections and cancellations of tenders Alice already knows.
    const changes = items.filter(i => ['correction', 'cancellation'].includes(i.c.kind) && i.n.linked.length)
    for (const { n, c } of changes) {
      const { data: parents } = await supabase.from('tenders').select('id, correction_ids').in('idweb', n.linked)
      for (const p of parents || []) {
        if ((p.correction_ids || []).includes(n.idweb)) continue
        await supabase.from('tenders').update({
          correction_ids: [...(p.correction_ids || []), n.idweb], corrected_at: new Date().toISOString(),
          ...(c.kind === 'cancellation' ? { cancelled: true } : {}), updated_at: new Date().toISOString()
        }).eq('id', p.id)
        run.corrections++
      }
    }

    // 4. Award notices: winners, amounts, renewal estimates.
    const awards = items.filter(i => i.c.keep && i.c.kind === 'award')
    if (awards.length) {
      const { error } = await supabase.from('tender_awards').upsert(awards.map(i => awardRow(i.n, i.c)), { onConflict: 'idweb', ignoreDuplicates: true })
      if (error) throw new Error(`tender_awards : ${error.message}`)
    }
    run.kept_awards = awards.length

    if (!run.size_note) { try { run.size_backfilled = await backfillSizes(supabase, thresholds, { deadline: deadline - 150000 }) } catch (e) { run.size_backfilled = 0 } }

    // 5. Score what isn't scored yet (this run's and leftovers), in parallel
    //    batches, until the time budget runs out (the rest waits for tomorrow).
    const { data: todo } = await supabase.from('tenders').select('*').is('scored_at', null).eq('cancelled', false).order('deadline', { ascending: true, nullsFirst: false }).limit(200)
    let claudeDown = null
    let next = 0
    const worker = async () => {
      while (next < (todo || []).length && Date.now() < deadline && !claudeDown) {
        const t = todo[next++]
        if (t.deadline && new Date(t.deadline) <= now) { await supabase.from('tenders').update({ scored_at: new Date().toISOString(), decision: 'Ignorer', score: 0, analysis: { resume: 'Date limite passée avant la notation.' } }).eq('id', t.id); continue }
        const n = { idweb: t.idweb, nature: t.nature, famille: t.famille, objet: t.objet, buyer: t.buyer, departments: t.departments, deadline: t.deadline, published: t.published_on, url: t.url, text: t.notice_text, typeMarche: [] }
        try {
          const { result, usage, model } = await scoreNotice(n, { keywords: t.keywords, cpv: t.cpv }, { supabase })
          run.input_tokens += usage.input_tokens
          run.output_tokens += usage.output_tokens
          await supabase.from('tenders').update({ score: result.score, decision: result.decision, analysis: result, scored_at: new Date().toISOString(), scored_model: model, score_error: null, updated_at: new Date().toISOString() }).eq('id', t.id)
          run.scored++
        } catch (e) {
          await supabase.from('tenders').update({ score_error: String(e.message).slice(0, 300) }).eq('id', t.id)
          if (e instanceof ClaudeCallError && ['api', 'timeout', 'config'].includes(e.kind)) claudeDown = e
        }
      }
    }
    await Promise.all(Array.from({ length: SCORE_CONCURRENCY }, worker))
    run.pending_scoring = Math.max(0, (todo || []).length - run.scored)
    if (claudeDown) {
      await alertOnce(supabase, 'alice', claudeDown)
      run.error = `IA indisponible : ${claudeDown.message}`
    }

    // 6. Digest (never on a dry run, never empty).
    const digest = await buildDigest(supabase, now, thresholds)
    run.digest_count = digest.tenders.length
    if (!dryRun && !claudeDown && digest.hasContent && sendDigest) {
      await sendDigest(digest)
      run.digest_sent = true
      const ids = [...digest.tenders, ...digest.excludedForSize].map(t => t.id) // hors gabarit : signalé une fois, puis seulement dans l'admin
      if (ids.length) await supabase.from('tenders').update({ digested_at: new Date().toISOString() }).in('id', ids)
      const awardIds = digest.renewals.map(a => a.id)
      if (awardIds.length) await supabase.from('tender_awards').update({ renewal_alerted_at: new Date().toISOString() }).in('id', awardIds)
    }
    if (truncated) run.error = [run.error, 'Collecte BOAMP incomplète (temps ou volume) : reprise au prochain passage'].filter(Boolean).join(' · ')
    // An incomplete fetch must not move the window forward.
    const { size_note, size_backfilled, ...runRow } = run
    if (size_note) runRow.error = [runRow.error, size_note].filter(Boolean).join(' · ')
    await finish({ ...runRow, window_to: truncated ? run.window_from : run.window_to, error: runRow.error || null })
    return { ...run, digest }
  } catch (e) {
    const { size_note, size_backfilled, ...runRow } = run
    await finish({ ...runRow, error: String(e.message).slice(0, 500) })
    throw e
  }
}

// Up to 10 new tenders worth a look, best score first, then nearest deadline;
// renewal estimates entering the 6-month window; corrections of followed tenders.
async function buildDigest(supabase, now = new Date(), thresholds = size.DEFAULT_SIZE) {
  const { data: fresh } = await supabase.from('tenders').select('*')
    .is('digested_at', null).not('scored_at', 'is', null).neq('decision', 'Ignorer').eq('cancelled', false)
    .gt('deadline', now.toISOString()).order('score', { ascending: false }).limit(80)
  const { data: undated } = await supabase.from('tenders').select('*')
    .is('digested_at', null).not('scored_at', 'is', null).neq('decision', 'Ignorer').eq('cancelled', false).is('deadline', null).limit(20)
  const urgencyRank = (t) => { const d = daysLeft(t.deadline, now); return d === null ? 999 : d }
  // Taille : hors gabarit exclu du récapitulatif (reste en base, filtre « Hors gabarit ») ;
  // 30 000–100 000 € d'abord, puis le reste du gabarit, puis « montant non indiqué ».
  const sized = [...(fresh || []), ...(undated || [])].map(t => { const z = sizeOf(t, thresholds); return { ...t, size_class: z.size_class, amount_ht: z.amount_ht, amount_label: z.amount_label, size_rank: z.rank } })
  const excludedForSize = sized.filter(t => t.size_class === 'hors_gabarit')
  const tenders = sized.filter(t => t.size_class !== 'hors_gabarit')
    .sort((a, b) => (a.size_rank - b.size_rank) || (b.score - a.score) || (urgencyRank(a) - urgencyRank(b)))
    .slice(0, DIGEST_MAX)
  const alertUntil = addMonths(isoDay(now), RENEWAL_ALERT_MONTHS)
  const { data: renewals } = await supabase.from('tender_awards').select('*')
    .is('renewal_alerted_at', null).not('renewal_estimate', 'is', null).lte('renewal_estimate', alertUntil).gte('renewal_estimate', isoDay(now)).limit(10)
  const since = new Date(now.getTime() - 26 * 3600000).toISOString()
  const { data: corrected } = await supabase.from('tenders').select('objet, url, idweb, cancelled, status')
    .gte('corrected_at', since).not('status', 'in', '("Ignoré","Perdu")').limit(10)
  const hasContent = !!(tenders.length || (renewals || []).length || (corrected || []).length)
  return { tenders, excludedForSize, renewals: renewals || [], corrected: corrected || [], hasContent, ...renderDigest(tenders, renewals || [], corrected || [], now, excludedForSize.length, thresholds.exclude) }
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const fmtDate = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }) : NP

function renderDigest(tenders, renewals, corrected, now, horsGabarit = 0, excludeAbove = size.DEFAULT_SIZE.exclude) {
  const urgentCount = tenders.filter(t => { const d = daysLeft(t.deadline, now); return d !== null && d < URGENT_DAYS }).length
  const subject = `Alice — ${tenders.length} appel(s) d'offres à regarder${urgentCount ? ` dont ${urgentCount} urgent(s)` : ''}${renewals.length ? ` · ${renewals.length} renouvellement(s)` : ''}`
  const rows = tenders.map(t => {
    const a = t.analysis || {}
    const d = daysLeft(t.deadline, now)
    const urgent = d !== null && d < URGENT_DAYS
    return `<tr><td style="padding:12px;border-bottom:1px solid #e2e8f0;vertical-align:top">
<div style="font-weight:700;color:#0f172a">${esc(t.objet)}</div>
<div style="margin:4px 0;color:#475569;font-size:13px">${esc(t.buyer || NP)} · dép. ${esc((t.departments || []).join(', ') || NP)} · <strong>${esc(t.decision)}</strong> · score ${t.score}/100</div>
<div style="font-size:13px;${urgent ? 'color:#b91c1c;font-weight:700' : 'color:#334155'}">Date limite : ${t.deadline ? `${fmtDate(t.deadline)} (${d} j)` : NP}${urgent ? ' — URGENT' : ''}</div>
<div style="font-size:13px;color:#334155;margin-top:6px">${esc(a.resume || '')}</div>
<div style="font-size:13px;color:#334155;margin-top:4px">Montant estimé (avis officiel) : <strong>${esc(t.amount_label || 'montant non indiqué')}</strong>${t.size_class === 'cible' ? ' — cœur de cible' : ''} · Point bloquant : ${esc(a.point_bloquant || NP)}</div>
<div style="font-size:13px;margin-top:4px">➜ ${esc(a.action_recommandee || NP)} · <a href="${esc(t.url)}">Avis officiel</a></div>
</td></tr>`
  }).join('')
  const renewalHtml = renewals.length ? `<h3 style="font-size:15px;margin:24px 0 8px">Renouvellements à anticiper (dates = estimation)</h3><ul style="font-size:13px;color:#334155">${renewals.map(r => `<li>${esc(r.objet)} — ${esc(r.buyer || NP)} — titulaire : ${esc((r.winners || []).join(', ') || NP)} — fin estimée : ${fmtDate(r.renewal_estimate)} (estimation) — <a href="${esc(r.url)}">avis</a></li>`).join('')}</ul>` : ''
  const correctedHtml = corrected.length ? `<h3 style="font-size:15px;margin:24px 0 8px">Rectificatifs publiés sur des avis suivis</h3><ul style="font-size:13px;color:#334155">${corrected.map(c => `<li>${c.cancelled ? '<strong>ANNULÉ</strong> — ' : ''}${esc(c.objet)} — <a href="${esc(c.url)}">avis</a></li>`).join('')}</ul>` : ''
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:680px">
<p style="font-size:14px;color:#334155">Bonjour, voici la veille d'Alice du ${fmtDate(now)}. Rien n'a été envoyé aux acheteurs.</p>
${tenders.length ? `<table style="width:100%;border-collapse:collapse">${rows}</table>` : ''}${renewalHtml}${correctedHtml}
${horsGabarit ? `<p style="font-size:12px;color:#64748b;margin-top:16px">${horsGabarit} avis hors gabarit (plus de ${size.fmtEur(excludeAbove)} par lot) non repris ici : filtre « Hors gabarit » dans l'admin.</p>` : ''}
<p style="font-size:12px;color:#64748b;margin-top:24px">Détail, filtres et brouillons de réponse : console admin, onglet « Alice - Appels d'offres ».</p></div>`
  return { subject, html }
}

module.exports = { runAlice, buildDigest, renderDigest, tenderRow, awardRow, sizeOf, sizeFields, backfillSizes, addMonths, FIRST_RUN_DAYS, DIGEST_MAX, URGENT_DAYS }
