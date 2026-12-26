// Dashboard « Concurrents » tab (Oscar). Server side: lib/oscar/*
// (api/admin/dashboard.js resource=oscar, api/agents/tasks.js agent=oscar).
// Depends on the dashboard's global API(), esc() and fmtDate().
// Public information only; we adapt strategies, we never copy competitors.
(function () {
  // Oscar in the « État des agents » panel and the agent cards (placeholder avatar).
  if (typeof HEALTH_LABELS === 'object') HEALTH_LABELS.oscar = 'Oscar'
  if (typeof AGENT_GRADIENTS === 'object') AGENT_GRADIENTS.oscar = 'linear-gradient(135deg,#0ea5e9,#6366f1)'
  if (typeof AGENT_ICONS === 'object') AGENT_ICONS.oscar = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/><path d="M8 11h6"/><path d="M11 8v6"/></svg>'

  const root = document.getElementById('tab-concurrents')
  if (!root) return
  const state = { view: 'suivis', data: null, loaded: false }
  const $ = (id) => document.getElementById(id)
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
  const REL = { high: ['Important', 'badge-hot'], medium: ['À suivre', 'badge-warm'], low: ['Mineur', 'badge-cold'] }
  const KIND = { nouveau_service: 'Nouveau service', nouvelle_zone: 'Nouvelle zone', prix: 'Prix', nouvel_article: 'Nouvel article', avis: 'Avis', publicite: 'Publicité', nouveau_concurrent: 'Nouveau concurrent', disparu: 'Disparu des recherches', autre: 'Autre' }

  const css = document.createElement('style')
  css.textContent = `
    .oc-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
    .oc-seg{display:inline-flex;background:var(--surface2);border:1px solid var(--border);border-radius:10px;padding:3px;flex-wrap:wrap}
    .oc-seg button{background:none;border:none;color:var(--muted);font-family:var(--font);font-weight:600;font-size:.8rem;padding:7px 12px;border-radius:7px;cursor:pointer}
    .oc-seg button.on{background:var(--surface3);color:var(--text)}
    .oc-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.76rem;cursor:pointer;text-decoration:none}
    .oc-btn:hover{border-color:rgba(59,130,246,.55)} .oc-btn:disabled{opacity:.45;cursor:not-allowed}
    .oc-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px}
    .oc-card h3{font-family:var(--font);font-size:.98rem;margin:0 0 6px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}
    .oc-meta{font-size:.78rem;color:var(--muted);display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .oc-score{font-family:var(--font-mono);font-size:1.3rem;font-weight:700}
    .oc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;margin-top:10px;font-size:.8rem}
    .oc-grid h4{font-size:.8rem;margin:0 0 4px;color:var(--muted);font-family:var(--font)}
    .oc-grid ul{margin:0;padding-left:16px}
    .oc-crit td,.oc-crit th{font-size:.75rem;padding:4px 8px}
    .oc-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono)}
    .oc-card select,.oc-card input,.oc-card textarea{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:6px 8px;font-size:.78rem}
  `
  document.head.appendChild(css)

  root.innerHTML = `
    <div class="oc-bar">
      <div class="oc-seg" id="oc-views">
        <button data-view="suivis" class="on">Concurrents suivis</button>
        <button data-view="candidats">Candidats à valider</button>
        <button data-view="changements">Historique des changements</button>
        <button data-view="marche">Ce que le marché fait</button>
        <button data-view="reglages">Poids et alertes</button>
        <button data-view="passages">Passages et budget</button>
      </div>
    </div>
    <div class="oc-bar">
      <button class="oc-btn" id="oc-discover" title="Lance les 36 recherches de la quinzaine (faites d'office un lundi sur deux) et propose des candidats, sans email">🔎 Chercher des concurrents</button>
      <button class="oc-btn" id="oc-run" title="Relit les pages des concurrents suivis, sans email">▶ Lancer la veille maintenant</button>
      <span class="oc-status" id="oc-status"></span>
    </div>
    <div id="oc-body"><div class="empty-state"><span class="spinner"></span></div></div>`

  const adLinks = (c) => `<a class="oc-btn" target="_blank" rel="noopener" href="https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=FR&q=${encodeURIComponent(c.name)}&search_type=keyword_unordered">Bibliothèque pub Meta ↗</a>
    <a class="oc-btn" target="_blank" rel="noopener" href="https://adstransparency.google.com/?region=FR&domain=${encodeURIComponent(c.domain)}">Google Ads Transparency ↗</a>`

  function criteriaTable(c) {
    const d = c.score_detail
    if (!d) return '<div class="oc-status">Pas encore noté : la première analyse arrive au prochain passage d\'Oscar (ou « Analyser maintenant »).</div>'
    const rows = Object.values(d.criteria).map(x => `<tr><td>${esc(x.label)}</td><td>${x.value == null ? '— <span class="oc-status">inconnu</span>' : `${x.value}/100`}</td><td>${x.weight}</td></tr>`).join('')
    return `<table class="oc-crit"><thead><tr><th>Critère</th><th>Valeur</th><th>Poids</th></tr></thead><tbody>${rows}</tbody></table><div class="oc-status" style="margin-top:4px">${esc(d.visibility_note)} Les critères inconnus sont retirés du calcul.</div>`
  }

  function sheetHtml(s) {
    if (!s) return '<div class="oc-status">Fiche pas encore écrite.</div>'
    const li = (arr) => `<ul>${(arr || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
    return `<div class="oc-grid">
      <div><h4>Canaux d'acquisition</h4>${li(s.canaux)}</div>
      <div><h4>Ce qu'ils font mieux que nous</h4>${li(s.mieux_que_nous)}</div>
      <div><h4>Ce que nous faisons mieux</h4>${li(s.nous_mieux)}</div>
      <div><h4>3 idées pour Exadrone</h4><ol style="margin:0;padding-left:18px">${(s.idees || []).map(i => `<li>${esc(i.idee)} <span class="oc-status">(impact ${esc(i.impact)}, effort ${esc(i.effort)})</span></li>`).join('')}</ol></div>
    </div>`
  }

  function competitorCard(c) {
    const disc = c.discovery || {}
    return `<div class="oc-card" data-id="${c.id}">
      <h3><span class="oc-score">${c.score ?? '—'}</span>/100 ${esc(c.name)} <span class="badge ${c.category === 'direct' ? 'badge-hot' : 'badge-mairie'}">${c.category === 'direct' ? 'direct (drone)' : c.category === 'indirect' ? 'indirect' : 'à vérifier'}</span></h3>
      <div class="oc-meta"><a href="${esc(c.website)}" target="_blank" rel="noopener">${esc(c.domain)} ↗</a><span>noté le ${day(c.scored_at)}</span><span>vu dans ${disc.appearances ?? '—'} de nos recherches (approximation)</span>${c.absent_weeks ? `<span style="color:var(--orange)">absent de ${c.absent_weeks} passage(s) de recherche (un toutes les 2 semaines)</span>` : ''}</div>
      <div class="oc-grid"><div>${criteriaTable(c)}</div><div>
        <h4>Publicité (bibliothèques publiques)</h4>
        <div class="oc-bar" style="margin:4px 0">${adLinks(c)}</div>
        <label class="oc-status">Publicités vues : <select data-act="ads"><option value="" ${c.ads_seen == null ? 'selected' : ''}>pas vérifié</option><option value="true" ${c.ads_seen === true ? 'selected' : ''}>oui</option><option value="false" ${c.ads_seen === false ? 'selected' : ''}>non</option></select> ${c.ads_checked_at ? `(le ${day(c.ads_checked_at)})` : ''}</label>
      </div></div>
      <details style="margin-top:10px" open><summary style="cursor:pointer;font-size:.82rem">Fiche stratégie ${c.sheet_at ? `du ${day(c.sheet_at)}` : ''}</summary>${sheetHtml(c.sheet)}</details>
      <details style="margin-top:8px" data-facts><summary style="cursor:pointer;font-size:.82rem">Faits publics relevés (source et date)</summary><div class="oc-status" data-role="facts">Chargement…</div></details>
      <div class="oc-bar" style="margin:10px 0 0">
        <button class="oc-btn" data-act="analyze">🔄 Analyser maintenant</button>
        <button class="oc-btn" data-act="reject">Ne plus suivre</button>
        <span class="oc-status" data-role="msg"></span>
      </div>
    </div>`
  }

  function candidateRow(c) {
    const seen = (c.discovery?.seen || []).slice(0, 4)
    return `<div class="oc-card" data-id="${c.id}">
      <h3>${esc(c.name)} <span class="badge ${c.category === 'direct' ? 'badge-hot' : c.category === 'indirect' ? 'badge-mairie' : 'badge-cold'}">${c.category || 'à vérifier'}</span></h3>
      <div class="oc-meta"><a href="${esc(c.website)}" target="_blank" rel="noopener">${esc(c.domain)} ↗</a><span>${c.discovery?.appearances ?? '—'} requête(s) sur 36 · meilleure position ${c.discovery?.best_position ?? '—'}</span><span>trouvé le ${day(c.first_seen_at)}</span></div>
      <p style="font-size:.82rem;margin:8px 0">${esc(c.category_reason || '')}</p>
      <div class="oc-status">Vu dans : ${seen.map(s => `« ${esc(s.query)} » (${esc(s.location)}, n°${s.position}) <a href="${esc(s.url)}" target="_blank" rel="noopener">source ↗</a>`).join(' · ') || '—'}</div>
      <div class="oc-bar" style="margin:10px 0 0">
        <button class="oc-btn" data-act="approve">✓ Suivre ce concurrent</button>
        <button class="oc-btn" data-act="reject">✕ Rejeter (ne reviendra plus)</button>
        <span class="oc-status" data-role="msg"></span>
      </div>
    </div>`
  }

  function render() {
    const d = state.data
    const body = $('oc-body')
    if (!d) return
    if (d.migrationMissing || d.error) { body.innerHTML = `<div class="empty-state">${esc(d.message || d.error)}</div>`; return }
    const comps = d.competitors
    if (state.view === 'suivis') {
      const list = comps.filter(c => c.status === 'approuvé')
      body.innerHTML = list.length ? list.map(competitorCard).join('') : `<div class="empty-state">Aucun concurrent suivi. ${comps.some(c => c.status === 'candidat') ? 'Validez des candidats dans « Candidats à valider ».' : 'Cliquez sur « Chercher des concurrents » pour lancer la première recherche.'}</div>`
    } else if (state.view === 'candidats') {
      const list = comps.filter(c => c.status === 'candidat').sort((a, b) => (b.discovery?.appearances || 0) - (a.discovery?.appearances || 0))
      const rejected = comps.filter(c => c.status === 'rejeté')
      body.innerHTML = `<p class="oc-status">Seuls les concurrents que vous validez sont surveillés (20 au plus). Un site rejeté n'est plus jamais proposé.</p>${list.map(candidateRow).join('') || '<div class="empty-state">Aucun candidat en attente.</div>'}${rejected.length ? `<details style="margin-top:12px"><summary class="oc-status" style="cursor:pointer">${rejected.length} site(s) rejeté(s)</summary><div class="oc-status">${rejected.map(c => esc(c.domain)).join(' · ')}</div></details>` : ''}`
    } else if (state.view === 'changements') {
      const names = new Map(comps.map(c => [c.id, c.name]))
      const rows = d.changes.map(ch => `<tr><td class="td-date">${fmtDate(ch.detected_at)}</td><td>${esc(names.get(ch.competitor_id) || '—')}</td><td>${esc(KIND[ch.kind] || ch.kind)}</td><td><span class="badge ${REL[ch.relevance][1]}">${REL[ch.relevance][0]}</span></td><td>${esc(ch.summary)}<br><span class="oc-status">${esc(ch.reason)}</span></td><td>${ch.source_url ? `<a href="${esc(ch.source_url)}" target="_blank" rel="noopener">source ↗</a>` : '—'}</td><td>${ch.emailed_at ? 'alerte envoyée' : ch.digested_at ? 'récapitulatif' : 'en attente'}</td></tr>`).join('')
      body.innerHTML = `<div class="table-wrap"><div class="table-scroll"><table><thead><tr><th>Date</th><th>Concurrent</th><th>Type</th><th>Pertinence</th><th>Changement</th><th>Source</th><th>Email</th></tr></thead><tbody>${rows || '<tr><td colspan="7">Aucun changement détecté pour l\'instant.</td></tr>'}</tbody></table></div></div>`
    } else if (state.view === 'marche') {
      const m = d.market
      body.innerHTML = m ? `<div class="oc-card"><h3>Ce que le marché fait que nous ne faisons pas</h3><div class="oc-meta">Rédigé le ${day(m.created_at)} à partir de ${m.content.competitors} fiche(s) · impact attendu puis effort</div>
        <div class="table-wrap" style="margin-top:10px"><div class="table-scroll"><table><thead><tr><th>#</th><th>Pratique observée</th><th>Qui</th><th>Idée pour Exadrone (nos mots, nos faits)</th><th>Impact</th><th>Effort</th></tr></thead><tbody>${m.content.pratiques.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.pratique)}</td><td>${esc(p.qui)}</td><td>${esc(p.idee_exadrone)}</td><td>${esc(p.impact)}</td><td>${esc(p.effort)}</td></tr>`).join('')}</tbody></table></div></div></div>`
        : '<div class="empty-state">La synthèse est écrite une fois par semaine, quand chaque concurrent suivi a sa fiche.</div>'
    } else if (state.view === 'reglages') {
      const s = d.settings
      body.innerHTML = `<div class="oc-card"><h3>Poids du score (0 à 100)</h3>
        <p class="oc-status">Le score est la moyenne pondérée des critères connus ; un critère inconnu est retiré du calcul. Valeurs par défaut dans lib/oscar/config.js. Les scores sont recalculés dès l'enregistrement, sans coût.</p>
        <table class="oc-crit"><tbody>${Object.keys(s.defaultWeights).map(k => `<tr><td>${esc(s.labels[k])}</td><td><input type="number" min="0" max="100" data-w="${k}" value="${s.weights[k]}" style="width:70px"></td><td class="oc-status">défaut ${s.defaultWeights[k]}</td></tr>`).join('')}</tbody></table>
        <h3 style="margin-top:16px">Alertes</h3>
        <label class="oc-status"><input type="checkbox" id="oc-s-high" ${s.alert_high_email ? 'checked' : ''}> Email immédiat pour les changements « importants »</label><br>
        <label class="oc-status"><input type="checkbox" id="oc-s-digest" ${s.weekly_digest ? 'checked' : ''}> Récapitulatif le lundi à 8 h (rien n'est envoyé s'il n'y a rien)</label><br>
        <label class="oc-status">Candidats proposés au plus : <input type="number" id="oc-s-max" min="1" max="20" value="${s.max_competitors}" style="width:60px"></label>
        <div class="oc-bar" style="margin-top:12px"><button class="oc-btn" id="oc-s-save">Enregistrer</button><button class="oc-btn" id="oc-s-reset">Revenir aux poids par défaut</button><span class="oc-status" id="oc-s-msg"></span></div></div>`
      $('oc-s-save').onclick = () => saveSettings(Object.fromEntries([...body.querySelectorAll('[data-w]')].map(i => [i.dataset.w, i.value])))
      $('oc-s-reset').onclick = () => saveSettings(s.defaultWeights)
    } else {
      const b = d.budget
      const rows = d.runs.map(r => `<tr><td class="td-date">${fmtDate(r.started_at)}</td><td>${esc(r.kind)} · ${esc(r.trigger || '')}</td><td>${r.pages_fetched} / ${r.pages_skipped}</td><td>${r.searches}</td><td>${r.changes_found}</td><td>${Number(r.cost_eur).toFixed(3)} €</td><td>${r.emails_sent}${r.budget_stopped ? ' · <strong style="color:var(--red)">budget atteint</strong>' : ''}</td><td style="color:var(--red)">${esc(r.error || '')}</td></tr>`).join('')
      body.innerHTML = `<div class="oc-card"><h3>Budget du mois : ${b.spent_eur == null ? '—' : b.spent_eur.toFixed(2)} € sur ${b.cap_eur} €</h3><div class="oc-status">Estimation au tarif public (tokens Claude : Haiku pour les recherches, le tri et les changements, Sonnet pour les scores et les fiches ; + 10 $ les 1 000 recherches). Plafond : variable OSCAR_MONTHLY_BUDGET_EUR. Oscar s'arrête et vous écrit s'il est atteint.</div></div>
        <div class="table-wrap"><div class="table-scroll"><table><thead><tr><th>Passage</th><th>Type</th><th>Pages lues / ignorées</th><th>Recherches</th><th>Changements</th><th>Coût</th><th>Emails</th><th>Erreur</th></tr></thead><tbody>${rows || '<tr><td colspan="8">Aucun passage.</td></tr>'}</tbody></table></div></div>`
    }
  }

  function saveSettings(weights) {
    const msg = $('oc-s-msg'); msg.textContent = 'Enregistrement…'
    API('/api/admin/dashboard?resource=oscar', { method: 'POST', body: JSON.stringify({ action: 'settings', weights, alert_high_email: $('oc-s-high').checked, weekly_digest: $('oc-s-digest').checked, max_competitors: $('oc-s-max').value }) })
      .then(r => { msg.textContent = r.error || `Enregistré${r.rescored ? ` · ${r.rescored} score(s) recalculé(s)` : ''}`; if (!r.error) load() })
  }

  function load() {
    API('/api/admin/dashboard?resource=oscar').then(r => { state.data = r; render() })
  }

  $('oc-views').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]'); if (!b) return
    state.view = b.dataset.view
    $('oc-views').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b))
    render()
  })

  const runTask = (btn, action, label) => {
    btn.disabled = true; $('oc-status').textContent = `${label} (jusqu'à 5 min)…`
    fetch(`/api/agents/tasks?agent=oscar&action=${action}`, { method: 'POST', headers: { 'x-admin-token': sessionStorage.getItem('exa_admin_token') } })
      .then(r => r.json())
      .then(r => { $('oc-status').textContent = r.error ? `Erreur : ${r.error}` : r.message || `${r.pages_fetched} page(s) lue(s), ${r.searches} recherche(s), ${r.changes_found} changement(s), coût ${Number(r.cost_eur || 0).toFixed(2)} €. Aucun email.${r.budget_stopped ? ' BUDGET ATTEINT.' : ''}`; load() })
      .catch(e => { $('oc-status').textContent = `Erreur : ${e.message}` })
      .finally(() => { btn.disabled = false })
  }
  $('oc-discover').onclick = () => runTask($('oc-discover'), 'discover', 'Recherches en cours')
  $('oc-run').onclick = () => runTask($('oc-run'), 'daily', 'Veille en cours')

  $('oc-body').addEventListener('toggle', (e) => {
    const det = e.target.closest('[data-facts]'); if (!det || !det.open || det.dataset.loaded) return
    det.dataset.loaded = '1'
    const id = det.closest('[data-id]').dataset.id
    API(`/api/admin/dashboard?resource=oscar&view=facts&id=${id}`).then(r => {
      det.querySelector('[data-role=facts]').innerHTML = (r.facts || []).length
        ? `<ul style="padding-left:16px">${r.facts.map(f => `<li><strong>${esc(f.kind)}</strong> — ${esc(f.value)} ${f.status === 'à vérifier' ? '<span style="color:var(--orange)">(à vérifier)</span>' : ''} · <a href="${esc(f.source_url)}" target="_blank" rel="noopener">source ↗</a> · vu le ${day(f.seen_at)}</li>`).join('')}</ul>`
        : (r.error || 'Aucun fait relevé pour l\'instant.')
    })
  }, true)

  $('oc-body').addEventListener('change', (e) => {
    if (e.target.dataset.act !== 'ads') return
    const card = e.target.closest('[data-id]'); const v = e.target.value
    API(`/api/admin/dashboard?resource=oscar&id=${card.dataset.id}`, { method: 'PATCH', body: JSON.stringify({ ads_seen: v === '' ? null : v === 'true' }) })
      .then(r => { card.querySelector('[data-role=msg]').textContent = r.error || 'Enregistré (pris en compte au prochain score)' })
  })

  $('oc-body').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return
    const card = b.closest('[data-id]'); const id = card.dataset.id; const msg = card.querySelector('[data-role=msg]')
    if (b.dataset.act === 'analyze') {
      b.disabled = true; msg.textContent = 'Analyse en cours (1 à 3 min)…'
      fetch(`/api/agents/tasks?agent=oscar&action=analyze&id=${id}`, { method: 'POST', headers: { 'x-admin-token': sessionStorage.getItem('exa_admin_token') } })
        .then(r => r.json()).then(r => { msg.textContent = r.error || (r.ok ? `Score ${r.score ?? '—'}/100, ${r.facts} fait(s), ${Number(r.cost_eur).toFixed(2)} €` : `Site non lu (${r.status})`); if (r.ok) load() })
        .finally(() => { b.disabled = false })
      return
    }
    const status = b.dataset.act === 'approve' ? 'approuvé' : 'rejeté'
    if (status === 'rejeté' && !confirm('Rejeter ce site ? Il ne sera plus jamais proposé.')) return
    API(`/api/admin/dashboard?resource=oscar&id=${id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
      .then(r => { if (r.error) msg.textContent = r.error; else load() })
  })

  window.OscarTab = { open() { if (!state.loaded) { state.loaded = true; load() } } }
})()
