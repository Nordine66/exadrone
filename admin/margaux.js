// Dashboard tabs « Pipeline » and « KPI » (Margaux). Server side: lib/margaux/*
// (api/admin/dashboard.js resource=margaux, api/agents/tasks.js agent=margaux).
// Depends on the dashboard's global API(), esc() and fmtDate().
// Margaux never contacts anyone: drafts are copied and sent by Nordine himself.
(function () {
  const pipeRoot = document.getElementById('tab-pipeline')
  const kpiRoot = document.getElementById('tab-kpi')
  if (!pipeRoot || !kpiRoot) return

  const state = { meta: null, deals: [], actions: [], quotes: [], filter: { channel: '', type: '', q: '' }, view: 'kanban', kpi: { period: 'week', offset: 0 }, loaded: { pipe: false, kpi: false } }
  const $ = (id) => document.getElementById(id)
  const eur = (n) => n == null ? '—' : `${Number(n).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
  const today = () => new Date().toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' })

  const css = document.createElement('style')
  css.textContent = `
    .mg-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
    .mg-bar select,.mg-bar input,.mg-form select,.mg-form input,.mg-form textarea,.mg-card select,.mg-card input{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:.8rem;font-family:var(--font-body)}
    .mg-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.76rem;cursor:pointer}
    .mg-btn:hover{border-color:rgba(59,130,246,.55)} .mg-btn:disabled{opacity:.45;cursor:not-allowed}
    .mg-btn.primary{background:rgba(59,130,246,.18);border-color:rgba(59,130,246,.5)}
    .mg-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono)}
    .mg-kanban{display:grid;grid-template-columns:repeat(7,minmax(210px,1fr));gap:10px;overflow-x:auto;padding-bottom:8px}
    .mg-col{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:8px;min-height:120px}
    .mg-col h4{font-size:.78rem;margin:2px 4px 8px;display:flex;justify-content:space-between;color:var(--muted);font-family:var(--font)}
    .mg-card{background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:9px 10px;margin-bottom:8px;font-size:.78rem;cursor:pointer}
    .mg-card:hover{border-color:rgba(59,130,246,.45)}
    .mg-card .t{font-weight:700;margin-bottom:4px;line-height:1.25}
    .mg-card .m{color:var(--muted);font-size:.72rem;display:flex;gap:6px;flex-wrap:wrap}
    .mg-late{color:var(--red);font-weight:700}
    .mg-panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:14px}
    .mg-panel h3{font-family:var(--font);font-size:.95rem;margin:0 0 10px}
    .mg-action{border-top:1px solid var(--border);padding:10px 0}
    .mg-action:first-of-type{border-top:none}
    .mg-draft{white-space:pre-wrap;background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:10px;font-size:.8rem;margin:6px 0;max-height:260px;overflow:auto}
    .mg-warn{color:var(--orange);font-size:.76rem}
    .mg-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px 12px;font-size:.78rem}
    .mg-form label{display:flex;flex-direction:column;gap:4px;color:var(--muted)}
    .mg-form textarea{min-height:70px}
    .mg-modal{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:flex-start;justify-content:center;z-index:1000;overflow:auto;padding:40px 12px}
    .mg-modal-box{background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--radius-lg);padding:18px;max-width:860px;width:100%}
    .mg-up{color:var(--green)} .mg-down{color:var(--red)}
    .mg-kpi td,.mg-kpi th{font-size:.76rem;white-space:nowrap}
    .mg-report{white-space:pre-wrap;font-size:.84rem;line-height:1.5}
    .mg-goal{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:8px 0}
    .mg-goal .v{font-size:1.15rem;font-weight:700} .mg-goal .l{color:var(--muted);font-size:.72rem}
    .mg-bar-bg{height:10px;background:var(--surface2);border-radius:6px;overflow:hidden;margin:6px 0}
    .mg-bar-fg{height:100%;background:var(--green)}
    .mg-tg input{width:90px}
  `
  document.head.appendChild(css)

  // ── Pipeline ──────────────────────────────────────────────────────────────────
  pipeRoot.innerHTML = `
    <div class="mg-bar">
      <select id="mg-f-channel"><option value="">Tous les canaux</option></select>
      <select id="mg-f-type"><option value="">Tous les types</option></select>
      <input id="mg-f-q" placeholder="Rechercher (titre, ville…)" size="22">
      <button class="mg-btn" id="mg-view">☰ Liste</button>
      <button class="mg-btn primary" id="mg-add">＋ Ajouter une affaire</button>
      <button class="mg-btn" id="mg-run" title="Détecte les actions et prépare les brouillons, sans email">▶ Lancer la routine de Margaux</button>
      <span class="mg-status" id="mg-status"></span>
    </div>
    <div id="mg-actions"></div>
    <div id="mg-board"><div class="empty-state"><span class="spinner"></span></div></div>`

  function fillFilters() {
    const m = state.meta
    $('mg-f-channel').innerHTML = '<option value="">Tous les canaux</option>' + Object.entries(m.channels).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')
    $('mg-f-type').innerHTML = '<option value="">Tous les types</option><option value="__none">À qualifier</option>' + m.companyTypes.map(t => `<option>${t}</option>`).join('')
  }

  function visibleDeals() {
    const { channel, type, q } = state.filter
    const needle = q.toLowerCase()
    return state.deals.filter(d => (!channel || d.channel === channel) &&
      (!type || (type === '__none' ? !d.company_type : d.company_type === type)) &&
      (!needle || `${d.title} ${d.city || ''} ${d.department || ''} ${d.notes || ''}`.toLowerCase().includes(needle)))
  }

  function card(d) {
    const late = d.next_action_due && d.next_action_due < today() && !['Signé', 'Perdu'].includes(d.stage)
    return `<div class="mg-card" data-deal="${d.id}">
      <div class="t">${esc(d.title)}</div>
      <div class="m"><span>${eur(d.amount_ht)}</span><span>${esc(state.meta.channels[d.channel] || d.channel)}</span><span>${esc(d.company_type || 'à qualifier')}</span>${d.department ? `<span>dép. ${esc(d.department)}</span>` : ''}</div>
      ${d.next_action || d.next_action_due ? `<div class="m ${late ? 'mg-late' : ''}" style="margin-top:4px">➜ ${esc(d.next_action || 'Action')} ${d.next_action_due ? `· ${day(d.next_action_due)}` : ''}</div>` : ''}
      ${d.stage === 'Perdu' ? `<div class="m">Motif : ${esc(d.lost_reason)}</div>` : ''}
    </div>`
  }

  function renderBoard() {
    const deals = visibleDeals()
    if (state.view === 'kanban') {
      $('mg-board').innerHTML = `<div class="mg-kanban">${state.meta.stages.map(s => {
        const col = deals.filter(d => d.stage === s)
        const sum = col.reduce((a, d) => a + (d.amount_ht != null ? Number(d.amount_ht) : 0), 0)
        return `<div class="mg-col"><h4><span>${esc(s)} (${col.length})</span><span>${sum ? eur(sum) : ''}</span></h4>${col.map(card).join('') || '<div class="m" style="padding:6px;color:var(--muted);font-size:.72rem">—</div>'}</div>`
      }).join('')}</div>`
    } else {
      const rows = deals.map(d => `<tr data-deal="${d.id}" style="cursor:pointer"><td>${esc(d.title)}</td><td>${esc(d.stage)}</td><td>${esc(state.meta.channels[d.channel] || d.channel)}</td><td>${esc(d.company_type || '—')}</td><td>${esc(d.service || '—')}</td><td>${esc([d.city, d.department].filter(Boolean).join(' · ') || '—')}</td><td>${eur(d.amount_ht)}</td><td>${day(d.lead_at)}</td><td>${esc(d.next_action || '—')} ${d.next_action_due ? day(d.next_action_due) : ''}</td></tr>`).join('')
      $('mg-board').innerHTML = `<div class="table-wrap"><div class="table-scroll"><table><thead><tr><th>Affaire</th><th>Étape</th><th>Canal</th><th>Type</th><th>Prestation</th><th>Lieu</th><th>Montant HT</th><th>Arrivée</th><th>Prochaine action</th></tr></thead><tbody>${rows || '<tr><td colspan="9">Aucune affaire pour ces filtres.</td></tr>'}</tbody></table></div></div>`
    }
  }

  function renderActions() {
    const byId = new Map(state.deals.map(d => [d.id, d]))
    const acts = state.actions.filter(a => byId.has(a.deal_id))
      .sort((a, b) => ((byId.get(b.deal_id).amount_ht ?? -1) - (byId.get(a.deal_id).amount_ht ?? -1)))
    if (!acts.length) { $('mg-actions').innerHTML = '<div class="mg-panel"><h3>À faire aujourd\'hui</h3><div class="mg-status">Rien à faire pour l\'instant. Margaux vérifie chaque matin.</div></div>'; return }
    $('mg-actions').innerHTML = `<div class="mg-panel"><h3>À faire aujourd'hui — ${acts.length} action(s), montant le plus élevé en premier</h3>${acts.map(a => {
      const d = byId.get(a.deal_id)
      return `<div class="mg-action" data-action="${a.id}">
        <div><strong>${esc(d.title)}</strong> · ${eur(d.amount_ht)} · <span class="mg-status">${esc(state.meta.actionKinds[a.kind])}</span></div>
        <div class="mg-status">${esc(a.reason)}</div>
        ${a.draft_text ? `<div class="mg-status" style="margin-top:4px">${a.draft_kind === 'appel' ? "📞 Script d'appel" : `✉️ Email${a.draft_subject ? ` — objet : ${esc(a.draft_subject)}` : ''}`}</div><div class="mg-draft">${esc(a.draft_text)}</div>` : '<div class="mg-status">Brouillon pas encore rédigé.</div>'}
        ${a.draft_check ? `<div class="mg-warn">⚠️ ${esc(a.draft_check)}</div>` : ''}
        <div class="mg-bar" style="margin:6px 0 0">
          ${a.draft_text ? '<button class="mg-btn" data-act="copy">📋 Copier</button>' : ''}
          <button class="mg-btn" data-act="done">✓ Marquer comme fait</button>
          <button class="mg-btn" data-act="ignore">Ignorer</button>
          <button class="mg-btn" data-act="open">Ouvrir l'affaire</button>
          <span class="mg-status" data-role="msg"></span>
        </div></div>`
    }).join('')}</div>`
  }

  function loadPipeline(sync = true) {
    API(`/api/admin/dashboard?resource=margaux${sync ? '&sync=1' : ''}`).then(r => {
      if (r.meta) state.meta = r.meta
      if (r.migrationMissing) { $('mg-board').innerHTML = `<div class="empty-state">${esc(r.message)}</div>`; $('mg-actions').innerHTML = ''; return }
      if (r.error) { $('mg-board').innerHTML = `<div class="empty-state">${esc(r.error)}</div>`; return }
      if (!$('mg-f-channel').options.length || $('mg-f-channel').options.length < 2) fillFilters()
      state.deals = r.deals; state.actions = r.actions; state.quotes = r.quotes
      if (r.margauxStatus === 'paused') $('mg-status').textContent = 'Margaux est en pause : pas de routine automatique.'
      renderActions(); renderBoard()
    })
  }

  // ── Fiche d'une affaire (modale) ─────────────────────────────────────────────
  function openDeal(id) {
    const d = id ? state.deals.find(x => x.id === id) : null
    const m = state.meta
    const opt = (list, val, empty) => `${empty !== undefined ? `<option value="">${empty}</option>` : ''}${list.map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(val ?? '') ? 'selected' : ''}>${esc(v)}</option>`).join('')}`
    const channels = d ? Object.entries(m.channels) : m.manualChannels.map(k => [k, m.channels[k]])
    const others = state.deals.filter(x => d && x.id !== d.id).slice(0, 400)
    const box = document.createElement('div')
    box.className = 'mg-modal'
    box.innerHTML = `<div class="mg-modal-box">
      <div class="mg-bar" style="justify-content:space-between"><h3 style="margin:0;font-family:var(--font)">${d ? esc(d.title) : 'Nouvelle affaire (téléphone, Google Business, bouche-à-oreille…)'}</h3><button class="mg-btn" data-x>✕</button></div>
      ${d ? `<div class="mg-bar">
        <label class="mg-status">Étape</label><select data-f="stage">${opt(m.stages.map(s => [s, s]), d.stage)}</select>
        <select data-f="lost_reason" style="display:${d.stage === 'Perdu' ? '' : 'none'}">${opt(m.lostReasons.map(s => [s, s]), d.lost_reason, 'Motif de perte (obligatoire)')}</select>
        <input data-f="lost_detail" placeholder="Précision (facultatif)" style="display:${d.stage === 'Perdu' ? '' : 'none'}" value="${esc(d.lost_detail || '')}">
        <input type="date" data-f="stage_date" value="${today()}" title="Date du changement d'étape">
        <button class="mg-btn primary" data-stage>Changer d'étape</button>
        <span class="mg-status">Source : ${esc(d.source)} · arrivée ${day(d.lead_at)}</span>
      </div>` : ''}
      <div class="mg-form">
        <label>Titre<input data-f="title" value="${esc(d?.title || '')}"></label>
        <label>Canal<select data-f="channel">${opt(channels, d?.channel)}</select></label>
        <label>Type de client<select data-f="company_type">${opt(m.companyTypes.map(t => [t, t]), d?.company_type, 'À qualifier')}</select></label>
        <label>Prestation<select data-f="service">${opt(m.services.map(t => [t, t]), d?.service, 'Non précisée')}</select></label>
        <label>Ville<input data-f="city" value="${esc(d?.city || '')}"></label>
        <label>Département<input data-f="department" value="${esc(d?.department || '')}" size="4"></label>
        <label>Montant estimé HT (€)<input data-f="amount_ht" value="${d?.amount_ht ?? ''}" inputmode="decimal"></label>
        <label>Contact<input data-f="contact_name" value="${esc(d?.contact_name || '')}"></label>
        <label>Email<input data-f="contact_email" value="${esc(d?.contact_email || '')}"></label>
        <label>Téléphone<input data-f="contact_phone" value="${esc(d?.contact_phone || '')}"></label>
        <label>Prochaine action<input data-f="next_action" value="${esc(d?.next_action || '')}"></label>
        <label>Pour le<input type="date" data-f="next_action_due" value="${esc(d?.next_action_due || '')}"></label>
        ${d ? `<label>Devis lié (onglet Devis)<select data-f="quote_id">${opt(state.quotes.map(q => [q.id, `${q.number} — ${q.client || ''} — ${eur(q.total_ht)}`]), d.quote_id, 'Aucun')}</select></label>
        <label>Doublon de…<select data-f="merged_into">${opt(others.map(x => [x.id, x.title.slice(0, 70)]), '', 'Pas un doublon')}</select></label>` : ''}
      </div>
      <label class="mg-form" style="display:block;margin-top:8px"><span class="mg-status">Notes</span><textarea data-f="notes" style="width:100%;min-height:110px">${esc(d?.notes || '')}</textarea></label>
      <div class="mg-bar" style="margin-top:10px"><button class="mg-btn primary" data-save>Enregistrer</button><span class="mg-status" data-msg></span></div>
      ${d ? '<div class="mg-status" data-history style="margin-top:10px"></div>' : ''}
    </div>`
    document.body.appendChild(box)
    const f = (k) => box.querySelector(`[data-f="${k}"]`)
    const msg = (t) => { box.querySelector('[data-msg]').textContent = t }
    const close = () => box.remove()
    box.querySelector('[data-x]').onclick = close
    box.addEventListener('click', (e) => { if (e.target === box) close() })
    if (d) {
      f('stage').onchange = () => { const lost = f('stage').value === 'Perdu'; f('lost_reason').style.display = lost ? '' : 'none'; f('lost_detail').style.display = lost ? '' : 'none' }
      box.querySelector('[data-stage]').onclick = () => {
        const stage = f('stage').value
        if (stage === 'Perdu' && !f('lost_reason').value) return msg('Choisissez le motif de perte.')
        API('/api/admin/dashboard?resource=margaux', { method: 'POST', body: JSON.stringify({ action: 'stage', id: d.id, stage, lost_reason: f('lost_reason').value, lost_detail: f('lost_detail').value, date: f('stage_date').value }) })
          .then(r => { if (r.error) return msg(r.error); close(); loadPipeline(false) })
      }
      API('/api/admin/dashboard?resource=margaux', { method: 'POST', body: JSON.stringify({ action: 'history', id: d.id }) }).then(r => {
        const el = box.querySelector('[data-history]')
        if (el && r.events) el.innerHTML = r.events.length ? `<strong>Historique :</strong> ${r.events.map(e => `${day(e.created_at)} ${esc(e.from_stage || '—')} → ${esc(e.to_stage)}${e.note ? ` (${esc(e.note)})` : ''}`).join(' · ')}` : 'Aucun changement d\'étape enregistré.'
      })
    }
    box.querySelector('[data-save]').onclick = () => {
      const fields = ['title', 'channel', 'company_type', 'service', 'city', 'department', 'amount_ht', 'contact_name', 'contact_email', 'contact_phone', 'next_action', 'next_action_due', 'notes', ...(d ? ['quote_id'] : [])]
      const body = Object.fromEntries(fields.map(k => [k, f(k).value.trim()]))
      if (d && f('merged_into').value) {
        if (!confirm('Fusionner cette affaire comme doublon ? Elle sera masquée et sortira des KPI.')) return
        body.merged_into = f('merged_into').value
      }
      const req = d
        ? API(`/api/admin/dashboard?resource=margaux&id=${d.id}`, { method: 'PATCH', body: JSON.stringify(body) })
        : API('/api/admin/dashboard?resource=margaux', { method: 'POST', body: JSON.stringify({ action: 'create', ...body }) })
      req.then(r => { if (r.error) return msg(r.error); close(); loadPipeline(false) })
    }
  }

  // ── Events ───────────────────────────────────────────────────────────────────
  const bind = (id, key) => $(id).addEventListener('input', (e) => { state.filter[key] = e.target.value.trim(); renderBoard() })
  bind('mg-f-channel', 'channel'); bind('mg-f-type', 'type'); bind('mg-f-q', 'q')
  $('mg-view').onclick = () => { state.view = state.view === 'kanban' ? 'list' : 'kanban'; $('mg-view').textContent = state.view === 'kanban' ? '☰ Liste' : '▦ Kanban'; renderBoard() }
  $('mg-add').onclick = () => state.meta && openDeal(null)
  $('mg-board').addEventListener('click', (e) => { const el = e.target.closest('[data-deal]'); if (el) openDeal(el.dataset.deal) })
  $('mg-run').onclick = () => {
    $('mg-run').disabled = true
    $('mg-status').textContent = 'Routine en cours (jusqu\'à 4 min)…'
    fetch('/api/agents/tasks?agent=margaux&action=daily', { method: 'POST', headers: { 'x-admin-token': sessionStorage.getItem('exa_admin_token') } })
      .then(r => r.json())
      .then(r => { $('mg-status').textContent = r.error ? `Erreur : ${r.error}` : r.message || `${r.sync?.created ?? 0} nouvelle(s) affaire(s), ${r.detected} action(s) détectée(s), ${r.drafted} brouillon(s). Aucun email envoyé.`; loadPipeline(false) })
      .catch(e => { $('mg-status').textContent = `Erreur : ${e.message}` })
      .finally(() => { $('mg-run').disabled = false })
  }
  $('mg-actions').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return
    const box = b.closest('[data-action]'); const a = state.actions.find(x => x.id === box.dataset.action)
    const msg = box.querySelector('[data-role=msg]')
    if (b.dataset.act === 'copy') {
      const text = a.draft_subject ? `Objet : ${a.draft_subject}\n\n${a.draft_text}` : a.draft_text
      navigator.clipboard.writeText(text).then(() => { msg.textContent = 'Copié' }, () => { msg.textContent = 'Copie impossible : sélectionnez le texte' })
    } else if (b.dataset.act === 'open') openDeal(a.deal_id)
    else {
      b.disabled = true
      API('/api/admin/dashboard?resource=margaux', { method: 'POST', body: JSON.stringify({ action: b.dataset.act === 'done' ? 'action-done' : 'action-ignore', action_id: a.id }) })
        .then(r => { if (r.error) { msg.textContent = r.error; b.disabled = false } else loadPipeline(false) })
    }
  })

  // ── KPI ──────────────────────────────────────────────────────────────────────
  kpiRoot.innerHTML = `
    <div class="mg-bar">
      <select id="mg-k-period"><option value="week">Par semaine</option><option value="month">Par mois</option></select>
      <button class="mg-btn" id="mg-k-prev">◀ Période précédente</button>
      <button class="mg-btn" id="mg-k-next">Période suivante ▶</button>
      <span class="mg-status" id="mg-k-label"></span>
    </div>
    <div class="mg-panel"><h3>Objectif du mois (montant signé HT)</h3><div id="mg-t-now" class="mg-status">…</div>
      <details style="margin-top:8px"><summary style="cursor:pointer;font-size:.8rem">Objectifs mensuels — modifier</summary>
        <div class="mg-bar" style="margin-top:8px"><button class="mg-btn" id="mg-t-prev">◀</button><strong id="mg-t-year"></strong><button class="mg-btn" id="mg-t-next">▶</button><span class="mg-status" id="mg-t-msg">Videz une case pour retirer l'objectif du mois.</span></div>
        <div id="mg-t-list"></div></details></div>
    <div id="mg-k-body"><div class="empty-state"><span class="spinner"></span></div></div>
    <div class="mg-panel"><h3>Coûts saisis par canal (publicité, annuaires…)</h3>
      <div class="mg-bar"><select id="mg-c-channel"></select><input id="mg-c-month" type="month"><input id="mg-c-amount" placeholder="Montant €" size="9" inputmode="decimal"><input id="mg-c-note" placeholder="Note (facultatif)"><button class="mg-btn" id="mg-c-save">Enregistrer</button><span class="mg-status" id="mg-c-msg"></span></div>
      <div id="mg-c-list" class="mg-status"></div></div>
    <div class="mg-panel"><h3>Analyses de Margaux (chaque lundi)</h3>
      <div class="mg-bar"><button class="mg-btn" id="mg-r-run">▶ Générer l'analyse de la semaine passée</button><span class="mg-status" id="mg-r-msg"></span></div>
      <div id="mg-r-list"></div></div>`

  const METRICS = [
    ['leads', 'Nouveaux leads', 'n'], ['lead_to_quote_pct', 'Lead → devis', '%'], ['quotes_sent', 'Devis envoyés', 'n'],
    ['quote_to_signed_pct', 'Devis → signé', '%'], ['signed', 'Signés', 'n'], ['signed_amount_ht', 'Montant signé HT', '€'],
    ['avg_deal_ht', 'Panier moyen HT', '€'], ['avg_first_reply_hours', '1re réponse (h)', 'h'], ['avg_quote_to_sign_days', 'Devis → signature (j)', 'j'],
    ['cost_eur', 'Coût', '€'], ['cost_per_lead_eur', 'Coût / lead', '€'], ['cost_per_signed_eur', 'Coût / signé', '€'],
    ['emails_sent', 'Emails envoyés', 'n'], ['reply_rate_pct', 'Taux de réponse', '%']
  ]
  const fmtV = (v, u) => v == null ? '—' : u === '€' ? eur(v) : u === '%' ? `${String(v).replace('.', ',')} %` : String(v).replace('.', ',')
  const LOWER_IS_BETTER = new Set(['avg_first_reply_hours', 'avg_quote_to_sign_days', 'cost_eur', 'cost_per_lead_eur', 'cost_per_signed_eur'])
  function trend(key, cur, prev) {
    if (cur == null || prev == null || cur === prev) return ''
    const up = cur > prev
    const good = LOWER_IS_BETTER.has(key) ? !up : up
    const delta = prev ? `${up ? '+' : ''}${Math.round((cur - prev) / Math.abs(prev) * 100)} %` : (up ? 'nouveau' : '')
    return ` <span class="${good ? 'mg-up' : 'mg-down'}">${up ? '▲' : '▼'} ${delta}</span>`
  }
  function kpiRow(label, m, prev, pipeline) {
    const why = m.cost_note ? ` title="${esc(m.cost_note)}"` : ''
    return `<tr><td><strong>${esc(label)}</strong></td>${METRICS.map(([k, , u]) => `<td${k.startsWith('cost') ? why : ''}>${fmtV(m[k], u)}${trend(k, m[k], prev[k])}</td>`).join('')}<td>${eur(pipeline.value_ht)} <span class="mg-status">(${pipeline.open_quotes} devis${pipeline.without_amount ? `, ${pipeline.without_amount} sans montant` : ''})</span></td></tr>`
  }

  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
  const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
  function renderTarget(t) {
    if (!t) return ''
    if (t.target_ht == null) return `Aucun objectif pour ${monthName(t.month)}. Montant signé ce mois : ${eur(t.signed_ht)}. Saisissez-en un ci-dessous.`
    const pctW = Math.min(100, t.progress_pct || 0)
    const rate = t.quote_to_signed_pct == null ? '—' : `${String(t.quote_to_signed_pct).replace('.', ',')} % (${t.rate_signed} signé(s) sur ${t.rate_quotes} devis des ${t.rate_window_days} derniers jours)`
    return `<div class="mg-bar-bg"><div class="mg-bar-fg" style="width:${pctW}%"></div></div>
      <div class="mg-goal">
        <div><div class="v">${eur(t.signed_ht)} / ${eur(t.target_ht)}</div><div class="l">signé en ${monthName(t.month)} (${t.signed_count} affaire(s)${t.signed_without_amount ? `, dont ${t.signed_without_amount} sans montant` : ''}) · ${t.progress_pct == null ? '—' : String(t.progress_pct).replace('.', ',') + ' %'}</div></div>
        <div><div class="v">${eur(t.gap_ht)}</div><div class="l">écart à combler · ${t.days_left} jour(s) restant(s)</div></div>
        <div><div class="v">${t.quotes_needed == null ? '—' : t.quotes_needed + ' devis'}</div><div class="l">${t.quotes_needed == null ? esc(t.why || '') : 'à envoyer pour combler l\'écart (estimation au taux actuel)'}</div></div>
        <div><div class="v">${t.quotes_sent_this_month}</div><div class="l">devis envoyés ce mois-ci</div></div>
      </div>
      <div class="mg-status">Taux devis → signé : ${rate} · montant moyen signé : ${eur(t.avg_signed_ht)}. Le volume nécessaire = écart ÷ (montant moyen signé × taux) : c'est une estimation, pas une prévision.</div>`
  }
  function renderTargets(list, year) {
    $('mg-t-year').textContent = year
    $('mg-t-list').innerHTML = `<div class="table-wrap mg-kpi"><div class="table-scroll"><table class="mg-tg"><thead><tr><th>Mois</th><th>Objectif HT</th><th>Signé HT</th><th>Atteint</th></tr></thead><tbody>${list.map(m => `<tr><td>${monthName(m.month)}</td><td><input data-month="${m.month}" value="${m.target_ht == null ? '' : m.target_ht}" inputmode="decimal"> €</td><td>${eur(m.signed_ht)}</td><td>${m.target_ht ? Math.round(100 * m.signed_ht / m.target_ht) + ' %' : '—'}</td></tr>`).join('')}</tbody></table></div></div>`
    $('mg-t-list').querySelectorAll('input[data-month]').forEach(inp => {
      inp.onchange = () => API('/api/admin/dashboard?resource=margaux', { method: 'POST', body: JSON.stringify({ action: 'target', month: inp.dataset.month, target_ht: inp.value }) })
        .then(r => { $('mg-t-msg').textContent = r.error ? `Erreur : ${r.error}` : `Objectif de ${monthName(inp.dataset.month)} enregistré.`; if (!r.error) loadKpi() })
    })
  }
  $('mg-t-prev').onclick = () => { state.kpi.year = (state.kpi.year || Number(today().slice(0, 4))) - 1; loadKpi() }
  $('mg-t-next').onclick = () => { state.kpi.year = (state.kpi.year || Number(today().slice(0, 4))) + 1; loadKpi() }

  function loadKpi() {
    const { period, offset } = state.kpi
    $('mg-k-body').innerHTML = '<div class="empty-state"><span class="spinner"></span></div>'
    API(`/api/admin/dashboard?resource=margaux&view=kpi&period=${period}&offset=${offset}${state.kpi.year ? `&year=${state.kpi.year}` : ''}`).then(r => {
      if (r.migrationMissing || r.error) { $('mg-k-body').innerHTML = `<div class="empty-state">${esc(r.message || r.error)}</div>`; $('mg-t-now').textContent = '—'; return }
      state.meta = state.meta || r.meta
      $('mg-t-now').innerHTML = renderTarget(r.target)
      renderTargets(r.targets || [], r.targetYear)
      const k = r.kpi
      $('mg-k-label').textContent = `${day(k.period.start)} → ${day(k.period.end)} · comparé à ${day(k.previousPeriod.start)} → ${day(k.previousPeriod.end)}`
      $('mg-k-next').disabled = offset >= 0
      const head = `<tr><th>Canal</th>${METRICS.map(([, l]) => `<th>${l}</th>`).join('')}<th>Devis en cours (aujourd'hui)</th></tr>`
      const rows = kpiRow('Tous canaux', k.total.current, k.total.previous, k.total.pipeline) + k.byChannel.map(c => kpiRow(c.label, c.current, c.previous, c.pipeline)).join('')
      $('mg-k-body').innerHTML = `<div class="table-wrap mg-kpi"><div class="table-scroll"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div></div>
        <p class="mg-status" style="margin:8px 0 16px">Chiffres réels uniquement, « — » quand la donnée manque (survolez un coût pour la raison). Taux « lead → devis » : leads arrivés dans la période qui ont reçu un devis. « Devis → signé » : devis envoyés dans la période, signés depuis. Coût Claude au tarif public, 1 $ = ${String(k.usdEur).replace('.', ',')} € (variable MARGAUX_USD_EUR)${k.usageSince ? `, suivi depuis le ${day(k.usageSince)}` : ', suivi pas encore commencé'}. Les devis en cours sont une photo d'aujourd'hui, sans tendance.</p>`
      $('mg-c-channel').innerHTML = Object.entries(r.meta.channels).map(([c, l]) => `<option value="${c}">${esc(l)}</option>`).join('')
      if (!$('mg-c-month').value) $('mg-c-month').value = today().slice(0, 7)
      $('mg-c-list').innerHTML = (r.costs || []).length ? r.costs.sort((a, b) => String(b.month).localeCompare(a.month)).map(c => `${String(c.month).slice(0, 7)} · ${esc(r.meta.channels[c.channel] || c.channel)} : ${eur(c.amount_eur)}${c.note ? ` (${esc(c.note)})` : ''}`).join('<br>') : 'Aucun coût saisi.'
      $('mg-r-list').innerHTML = (r.reports || []).length ? r.reports.map(x => `<details ${x === r.reports[0] ? 'open' : ''} style="margin-bottom:8px"><summary style="cursor:pointer;font-size:.82rem">Semaine du ${day(x.period_start)} au ${day(x.period_end)} — rédigée le ${fmtDate(x.created_at)}</summary>${x.report_check ? `<div class="mg-warn">⚠️ ${esc(x.report_check)}</div>` : ''}<div class="mg-report">${esc(x.report)}</div></details>`).join('') : '<div class="mg-status">Aucune analyse pour l\'instant.</div>'
    })
  }
  $('mg-k-period').onchange = (e) => { state.kpi = { ...state.kpi, period: e.target.value, offset: 0 }; loadKpi() }
  $('mg-k-prev').onclick = () => { state.kpi.offset--; loadKpi() }
  $('mg-k-next').onclick = () => { if (state.kpi.offset < 0) { state.kpi.offset++; loadKpi() } }
  $('mg-c-save').onclick = () => {
    API('/api/admin/dashboard?resource=margaux', { method: 'POST', body: JSON.stringify({ action: 'cost', channel: $('mg-c-channel').value, month: $('mg-c-month').value, amount_eur: $('mg-c-amount').value, note: $('mg-c-note').value }) })
      .then(r => { $('mg-c-msg').textContent = r.error || 'Enregistré'; if (!r.error) loadKpi() })
  }
  $('mg-r-run').onclick = () => {
    $('mg-r-run').disabled = true; $('mg-r-msg').textContent = 'Analyse en cours (1 à 2 min)…'
    fetch('/api/agents/tasks?agent=margaux&action=weekly', { method: 'POST', headers: { 'x-admin-token': sessionStorage.getItem('exa_admin_token') } })
      .then(r => r.json()).then(r => { $('mg-r-msg').textContent = r.error ? `Erreur : ${r.error}` : r.message || 'Analyse enregistrée.'; loadKpi() })
      .catch(e => { $('mg-r-msg').textContent = `Erreur : ${e.message}` })
      .finally(() => { $('mg-r-run').disabled = false })
  }

  window.MargauxTabs = {
    openPipeline() { if (!state.loaded.pipe) { state.loaded.pipe = true; loadPipeline(true) } },
    openKpi() { if (!state.loaded.kpi) { state.loaded.kpi = true; loadKpi() } }
  }
})()
