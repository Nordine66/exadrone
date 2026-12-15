// Dashboard « Alice - Appels d'offres » tab. Server side: lib/alice/*
// (api/admin/dashboard.js resource=tenders, api/agents/tasks.js agent=alice).
// Depends on the dashboard's global API(), esc() and fmtDate().
(function () {
  const root = document.getElementById('tab-alice')
  if (!root) return

  const STATUSES = ['Nouveau', 'À étudier', 'Dossier en cours', 'Répondu', 'Gagné', 'Perdu', 'Ignoré']
  const DECISIONS = ['À répondre', 'À étudier', 'Sous-traitance', 'Ignorer']
  const DECISION_BADGE = { 'À répondre': 'badge-new', 'À étudier': 'badge-warm', 'Sous-traitance': 'badge-mairie', 'Ignorer': 'badge-cold' }
  const state = { view: 'tenders', filter: { decision: '', status: '', department: '', deadline_days: '' }, loaded: false }

  const css = document.createElement('style')
  css.textContent = `
    .al-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
    .al-bar select,.al-bar input{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:.8rem}
    .al-seg{display:inline-flex;background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:3px}
    .al-seg button{background:none;border:none;color:var(--muted);font-family:var(--font);font-weight:600;font-size:.8rem;padding:7px 12px;border-radius:7px;cursor:pointer}
    .al-seg button.on{background:var(--surface3);color:var(--text)}
    .al-btn{display:inline-flex;align-items:center;gap:6px;padding:8px 13px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.78rem;cursor:pointer}
    .al-btn:hover{border-color:rgba(59,130,246,.55)}
    .al-btn:disabled{opacity:.45;cursor:not-allowed}
    .al-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px}
    .al-card h3{font-family:var(--font);font-size:.95rem;margin:0 0 6px;font-weight:700}
    .al-meta{font-size:.78rem;color:var(--muted);display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .al-urgent{color:var(--red);font-weight:700}
    .al-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:6px 18px;font-size:.8rem;margin:10px 0}
    .al-grid b{color:var(--muted);font-weight:500}
    .al-notes{width:100%;min-height:54px;background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px;font-family:var(--font-body);font-size:.8rem}
    .al-draft{white-space:pre-wrap;background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:12px;font-size:.8rem;max-height:420px;overflow:auto;margin-top:8px}
    .al-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono);min-height:1.2em}
  `
  document.head.appendChild(css)

  root.innerHTML = `
    <div class="al-bar">
      <div class="al-seg" id="al-views">
        <button data-view="tenders" class="on">Appels d'offres</button>
        <button data-view="awards">Attributions & renouvellements</button>
        <button data-view="runs">Passages d'Alice</button>
      </div>
      <button class="al-btn" id="al-run" title="Lance une veille maintenant, sans envoyer de récapitulatif">▶ Lancer une veille (sans email)</button>
      <span class="al-status" id="al-status"></span>
    </div>
    <div class="al-bar" id="al-filters">
      <select id="al-f-decision"><option value="">Toutes décisions</option>${DECISIONS.map(d => `<option>${d}</option>`).join('')}</select>
      <select id="al-f-status"><option value="">Tous statuts</option>${STATUSES.map(s => `<option>${s}</option>`).join('')}</select>
      <input id="al-f-dep" placeholder="Département (ex. 66)" size="14">
      <select id="al-f-deadline"><option value="">Toutes échéances</option><option value="10">Sous 10 jours</option><option value="30">Sous 30 jours</option><option value="60">Sous 60 jours</option></select>
    </div>
    <div id="al-list"><div class="empty-state"><span class="spinner"></span></div></div>`

  const $ = (id) => document.getElementById(id)
  const setStatus = (msg) => { $('al-status').textContent = msg || '' }
  const daysLeft = (iso) => iso ? Math.ceil((new Date(iso) - Date.now()) / 86400000) : null
  const NP = 'Non précisé'

  function tenderCard(t) {
    const a = t.analysis || {}
    const d = daysLeft(t.deadline)
    const urgent = d !== null && d >= 0 && d < 10
    const field = (label, v) => `<div><b>${label} :</b> ${esc(v || NP)}</div>`
    return `<div class="al-card" data-id="${t.id}">
      <h3>${esc(t.objet)}</h3>
      <div class="al-meta">
        ${t.decision ? `<span class="badge ${DECISION_BADGE[t.decision] || 'badge-cold'}">${esc(t.decision)}</span>` : '<span class="badge badge-cold">à noter</span>'}
        <span>${t.score != null ? `${t.score}/100` : '—'}</span>
        <span>${esc(t.buyer || NP)}</span>
        <span>dép. ${esc((t.departments || []).join(', ') || NP)}</span>
        <span class="${urgent ? 'al-urgent' : ''}">Date limite : ${t.deadline ? `${fmtDate(t.deadline)} (${d} j)` : NP}</span>
        ${t.cancelled ? '<span class="al-urgent">ANNULÉ</span>' : ''}
        ${(t.correction_ids || []).length ? `<span class="al-urgent">Rectificatif : ${esc(t.correction_ids.join(', '))}</span>` : ''}
        <a href="${esc(t.url)}" target="_blank" rel="noopener">Avis officiel ↗</a>
      </div>
      ${a.resume ? `<p style="font-size:.84rem;margin:10px 0 0">${esc(a.resume)}</p>` : t.score_error ? `<p class="al-urgent" style="font-size:.8rem">Notation en échec : ${esc(t.score_error)}</p>` : ''}
      <div class="al-grid">
        ${field('Lieu', a.lieu)}${field('Montant estimé', a.montant_estime)}${field('Lots', (a.lots || []).join(' · '))}
        ${field('Certificats', a.certificats)}${field('Assurances', a.assurances)}${field('Références', a.references)}
        ${field('CA minimum', a.ca_minimum)}${field('Visite de site', a.visite_site)}${field('Point bloquant', a.point_bloquant)}
        ${field('Action recommandée', a.action_recommandee)}
      </div>
      <div class="al-bar" style="margin:8px 0">
        <select data-act="status">${STATUSES.map(s => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <button class="al-btn" data-act="prepare">📝 Préparer la réponse</button>
        <span class="al-status" data-role="msg"></span>
      </div>
      <textarea class="al-notes" data-act="notes" placeholder="Notes privées (enregistrées en quittant le champ)">${esc(t.notes || '')}</textarea>
      ${t.draft ? `<details style="margin-top:8px"><summary style="cursor:pointer;font-size:.8rem">Brouillon du ${fmtDate(t.draft_at)}</summary><div class="al-draft">${esc(t.draft)}</div></details>` : ''}
    </div>`
  }

  function loadTenders() {
    const params = new URLSearchParams({ resource: 'tenders', ...Object.fromEntries(Object.entries(state.filter).filter(([, v]) => v)) })
    $('al-list').innerHTML = '<div class="empty-state"><span class="spinner"></span></div>'
    API(`/api/admin/dashboard?${params}`).then(r => {
      if (r.error) { $('al-list').innerHTML = `<div class="empty-state">${esc(r.error)} — la migration 015 a-t-elle été exécutée ?</div>`; return }
      $('al-list').innerHTML = (r.data || []).length ? r.data.map(tenderCard).join('') : '<div class="empty-state">Aucun appel d\'offres pour ces filtres.</div>'
    })
  }

  function loadAwards() {
    $('al-list').innerHTML = '<div class="empty-state"><span class="spinner"></span></div>'
    API('/api/admin/dashboard?resource=tenders&view=awards').then(r => {
      if (r.error) { $('al-list').innerHTML = `<div class="empty-state">${esc(r.error)}</div>`; return }
      const rows = (r.data || []).map(a => `<tr><td>${esc(a.objet)}<br><a href="${esc(a.url)}" target="_blank" rel="noopener">avis ↗</a></td><td>${esc(a.buyer || NP)}</td><td><strong>${esc((a.winners || []).join(', ') || NP)}</strong></td><td>${a.amount != null ? Number(a.amount).toLocaleString('fr-FR') + ' €' : NP}</td><td>${a.award_date ? fmtDate(a.award_date) : NP}</td><td>${a.duration_months ? a.duration_months + ' mois' : NP}</td><td>${a.renewal_estimate ? fmtDate(a.renewal_estimate) + ' <em>(estimation)</em>' : NP}</td></tr>`).join('')
      $('al-list').innerHTML = `<p style="font-size:.8rem;color:var(--muted)">Titulaires susceptibles de sous-traiter une partie nettoyage ou inspection. Les dates de renouvellement sont des <strong>estimations</strong> (date d'attribution + durée) ; Alice vous alerte 6 mois avant.</p>
      <div class="table-wrap"><div class="table-scroll"><table><thead><tr><th>Objet</th><th>Acheteur</th><th>Titulaire(s)</th><th>Montant</th><th>Attribution</th><th>Durée</th><th>Renouvellement</th></tr></thead><tbody>${rows || '<tr><td colspan="7">Aucune attribution enregistrée.</td></tr>'}</tbody></table></div></div>`
    })
  }

  function loadRuns() {
    $('al-list').innerHTML = '<div class="empty-state"><span class="spinner"></span></div>'
    API('/api/admin/dashboard?resource=tenders&view=runs').then(r => {
      if (r.error) { $('al-list').innerHTML = `<div class="empty-state">${esc(r.error)}</div>`; return }
      const rows = (r.data || []).map(x => `<tr><td>${fmtDate(x.started_at)}${x.dry_run ? ' <em>(essai)</em>' : ''}</td><td>${esc(x.trigger || '')}</td><td>${x.window_from || '—'} → ${x.window_to || '—'}</td><td>${x.fetched}</td><td>${x.kept_tenders} / ${x.kept_awards} / ${x.corrections}</td><td>${x.scored}${x.pending_scoring ? ` (+${x.pending_scoring} en attente)` : ''}</td><td>${x.input_tokens} / ${x.output_tokens}</td><td>${x.digest_sent ? `envoyé (${x.digest_count})` : 'non'}</td><td style="color:var(--red)">${esc(x.error || '')}</td></tr>`).join('')
      $('al-list').innerHTML = `<div class="table-wrap"><div class="table-scroll"><table><thead><tr><th>Passage</th><th>Source</th><th>Fenêtre</th><th>Avis lus</th><th>AO / attrib. / rectif.</th><th>Notés</th><th>Tokens</th><th>Récap</th><th>Erreur</th></tr></thead><tbody>${rows || '<tr><td colspan="9">Aucun passage enregistré.</td></tr>'}</tbody></table></div></div>`
    })
  }

  function load() {
    $('al-filters').style.display = state.view === 'tenders' ? '' : 'none'
    if (state.view === 'tenders') loadTenders()
    else if (state.view === 'awards') loadAwards()
    else loadRuns()
  }

  $('al-views').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]'); if (!b) return
    state.view = b.dataset.view
    $('al-views').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b))
    load()
  })
  const bindFilter = (id, key) => $(id).addEventListener('change', (e) => { state.filter[key] = e.target.value.trim(); loadTenders() })
  bindFilter('al-f-decision', 'decision'); bindFilter('al-f-status', 'status'); bindFilter('al-f-dep', 'department'); bindFilter('al-f-deadline', 'deadline_days')

  $('al-run').addEventListener('click', () => {
    $('al-run').disabled = true
    setStatus('Veille en cours (jusqu\'à 4 min)…')
    fetch('/api/agents/tasks?agent=alice&dry_run=1', { method: 'POST', headers: { 'x-admin-token': sessionStorage.getItem('exa_admin_token') } })
      .then(r => r.json())
      .then(r => { setStatus(r.error ? `Erreur : ${r.error}` : `${r.fetched} avis lus, ${r.kept_tenders} retenus, ${r.scored} notés${r.pending_scoring ? `, ${r.pending_scoring} en attente` : ''}.`); load() })
      .catch(e => setStatus(`Erreur : ${e.message}`))
      .finally(() => { $('al-run').disabled = false })
  })

  $('al-list').addEventListener('change', (e) => {
    const card = e.target.closest('.al-card'); if (!card) return
    if (e.target.dataset.act === 'status') {
      API(`/api/admin/dashboard?resource=tenders&id=${card.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) })
        .then(r => { card.querySelector('[data-role=msg]').textContent = r.error ? r.error : 'Statut enregistré' })
    }
    if (e.target.dataset.act === 'notes') {
      API(`/api/admin/dashboard?resource=tenders&id=${card.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ notes: e.target.value }) })
        .then(r => { card.querySelector('[data-role=msg]').textContent = r.error ? r.error : 'Notes enregistrées' })
    }
  })
  $('al-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act=prepare]'); if (!b) return
    const card = b.closest('.al-card'); const msg = card.querySelector('[data-role=msg]')
    b.disabled = true; msg.textContent = 'Rédaction du brouillon (1 à 3 min)…'
    API(`/api/admin/dashboard?resource=tenders&id=${card.dataset.id}&action=prepare`, { method: 'POST', body: '{}' })
      .then(r => { if (r.error) msg.textContent = r.error; else loadTenders() })
      .finally(() => { b.disabled = false })
  })

  window.Alice = { open() { if (!state.loaded) { state.loaded = true; load() } } }
})()
