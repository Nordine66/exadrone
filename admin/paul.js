// Dashboard tab « Paul - Partenaires » — partenariats B2B (installateurs
// solaires, couvreurs, façadiers, nettoyage, maintenance). Server side:
// lib/paul/* (resource=paul, agent=paul). Depends on the dashboard's global
// API(), esc(). Nothing reaches a partner without Nordine's click in validation
// mode, and nothing at all while PROSPECT_FROM is not set (test mode only).
(function () {
  const root = document.getElementById('tab-paul')
  if (!root) return

  document.querySelector('[data-tab="paul"]')?.removeAttribute('hidden')

  const state = { data: null, view: 'valider', filter: '' }
  const $ = (id) => document.getElementById(id)
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '—'
  const hour = (iso) => iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'

  const css = document.createElement('style')
  css.textContent = `
    .pa-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .pa-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.76rem;cursor:pointer}
    .pa-btn:hover{border-color:rgba(234,179,8,.6)} .pa-btn:disabled{opacity:.45;cursor:not-allowed}
    .pa-btn.on,.pa-btn.primary{background:rgba(234,179,8,.18);border-color:rgba(234,179,8,.55)}
    .pa-btn.danger{border-color:rgba(239,68,68,.5)}
    .pa-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono)}
    .pa-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px}
    .pa-card h3{font-family:var(--font);font-size:.95rem;margin:0 0 6px}
    .pa-meta{display:flex;gap:10px;flex-wrap:wrap;font-size:.74rem;color:var(--muted);margin-bottom:8px}
    .pa-card input,.pa-card textarea,.pa-bar input,.pa-bar select{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:.82rem;font-family:var(--font-body);width:100%;box-sizing:border-box}
    .pa-bar input,.pa-bar select{width:auto}
    .pa-card textarea{min-height:170px;line-height:1.45}
    .pa-warn{color:var(--orange);font-size:.78rem;margin:6px 0}
    .pa-ok{color:var(--green)} .pa-bad{color:var(--red)}
    .pa-banner{border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:.82rem;border:1px solid var(--border)}
    .pa-banner.test{background:rgba(234,179,8,.12);border-color:rgba(234,179,8,.45)}
    .pa-banner.stop{background:rgba(239,68,68,.12);border-color:rgba(239,68,68,.45)}
    .pa-table td,.pa-table th{font-size:.76rem}
    .pa-facts{font-size:.72rem;color:var(--muted);margin:4px 0 0;padding-left:16px}
  `
  document.head.appendChild(css)

  root.innerHTML = `
    <div id="pa-banners"></div>
    <div class="pa-bar">
      <button class="pa-btn on" data-v="valider">À valider</button>
      <button class="pa-btn" data-v="envois">Envois</button>
      <button class="pa-btn" data-v="cibles">Cibles</button>
      <button class="pa-btn" data-v="reglages">Mode et délivrabilité</button>
      <button class="pa-btn" data-run="prepare" title="Cherche de nouvelles entreprises et leur adresse publique (coût IA)">↻ Chercher des partenaires</button>
      <button class="pa-btn" data-run="daily" title="Prépare les brouillons du jour (lundi → jeudi)">✎ Préparer les brouillons</button>
      <span class="pa-status" id="pa-summary"></span>
    </div>
    <div id="pa-body"><div class="empty-state"><span class="spinner"></span></div></div>`
  root.querySelectorAll('[data-run]').forEach(b => { b.onclick = () => { b.disabled = true; const old = b.textContent; b.textContent = '…'; post({ action: 'run', step: b.dataset.run }).then(r => { b.textContent = old; b.disabled = false; $('pa-summary').textContent = r.error || r.message || 'Fait'; load() }) } })
  root.querySelectorAll('[data-v]').forEach(b => { b.onclick = () => { state.view = b.dataset.v; root.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x === b)); render() } })

  const post = (payload) => API('/api/admin/dashboard?resource=paul', { method: 'POST', body: JSON.stringify(payload) })

  function load() {
    API('/api/admin/dashboard?resource=paul').then(r => {
      if (r.migrationMissing || r.error) { $('pa-body').innerHTML = `<div class="empty-state">${esc(r.message || r.error)}</div>`; return }
      state.data = r; render()
    })
  }

  function banners(d) {
    const out = []
    if (d.test_mode) out.push('<div class="pa-banner test">🧪 <strong>Mode test actif</strong> (réglage général) : les emails approuvés partent vers votre propre adresse, avec « [TEST → adresse du partenaire] » dans l\'objet. Les partenaires ne reçoivent rien et la séquence n\'avance pas.</div>')
    if (!d.prospect_from) out.push('<div class="pa-banner test">✉️ <strong>PROSPECT_FROM non réglé</strong> : le sous-domaine d\'envoi n\'est pas encore vérifié dans Resend. Paul prépare ses cibles et ses brouillons, mais aucun email ne part vers un partenaire (seul le mode test, vers vous, est possible).</div>')
    if (d.agent.status === 'paused') out.push(`<div class="pa-banner stop">⏸ <strong>Paul est en pause</strong>${d.agent.stopped_reason ? ` — arrêt automatique : ${esc(d.agent.stopped_reason)}` : ''}. Rien ne part. Reprise : onglet « Agents ».</div>`)
    return out.join('')
  }

  function render() {
    const d = state.data; if (!d) return
    $('pa-banners').innerHTML = banners(d)
    const c = d.counts
    $('pa-summary').textContent = `Mode ${d.agent.mode === 'auto' ? 'automatique' : 'validation'} · ${d.drafts.length} à valider · ${c['à contacter'] || 0} prêtes · ${(c['envoyé'] || 0) + (c['relancé'] || 0) + (c['terminé'] || 0)} contactées · ${c['répondu'] || 0} réponse(s) · budget ${d.budget.spent_eur.toFixed(2)} / ${d.budget.cap_eur} €`
    if (state.view === 'valider') return renderDrafts(d)
    if (state.view === 'envois') return renderEmails(d)
    if (state.view === 'cibles') return renderTargets(d)
    return renderSettings(d)
  }

  function factsList(t) {
    return `<ul class="pa-facts">${(t?.facts || []).map(f => `<li>${esc(f.fact)} — <a href="${esc(f.source_url)}" target="_blank" rel="noopener">source</a>, ${day(f.seen_at)}</li>`).join('')}</ul>`
  }

  function renderDrafts(d) {
    if (!d.drafts.length) { $('pa-body').innerHTML = '<div class="empty-state">Aucun brouillon à valider. Paul en prépare jusqu\'à 20 chaque matin, du lundi au jeudi (bouton « Préparer les brouillons » pour lancer tout de suite).</div>'; return }
    const clean = d.drafts.filter(e => !e.draft_check).map(e => e.id)
    $('pa-body').innerHTML = `<div class="pa-bar"><button class="pa-btn primary" id="pa-all" ${clean.length ? '' : 'disabled'}>✓ Approuver les ${clean.length} brouillon(s) sans alerte</button><span class="pa-status" id="pa-all-msg">Envoi : lundi → jeudi, 8 h 30 – 11 h 30, espacement aléatoire.</span></div>` + d.drafts.map(e => {
      const t = e.paul_targets || {}
      return `<div class="pa-card" data-id="${e.id}">
        <h3>${e.step === 2 ? '↩️ Relance — ' : ''}${esc(t.name)} <span class="pa-status">score ${t.score ?? '—'}</span></h3>
        <div class="pa-meta"><span>${esc(d.activities[t.activity] || t.activity)}${t.rge_solar ? ' · RGE photovoltaïque' : ''}</span><span>${esc(t.office_commune || '—')} (${esc(t.department || '—')}) · ${esc(d.zones[t.zone] || '')}</span><span>À : <strong>${esc(e.to_email)}</strong> (${esc(t.email_status || '')}${t.email_source_url ? `, <a href="${esc(t.email_source_url)}" target="_blank" rel="noopener">publiée ici</a>` : ''})</span></div>
        ${e.draft_check ? `<div class="pa-warn">⚠️ ${esc(e.draft_check)} — jamais envoyé sans votre accord</div>` : ''}
        <input class="pa-subj" value="${esc(e.subject)}" maxlength="120">
        <textarea class="pa-text" style="margin-top:6px">${esc(e.body_text)}</textarea>
        <div class="pa-status" style="margin:4px 0 8px">Signature (nom, Exadrone Enterprise, ${esc(d.sender.phone)}, site), motif du message et lien de désinscription en un clic ajoutés automatiquement.</div>
        <div class="pa-bar"><button class="pa-btn primary" data-a="approve">✓ Approuver${e.edited ? ' (modifié)' : ''}</button><button class="pa-btn" data-a="rewrite">↻ Réécrire</button><button class="pa-btn danger" data-a="reject">✕ Rejeter (ne pas contacter)</button><span class="pa-status pa-msg"></span></div>
        <details><summary class="pa-status" style="cursor:pointer">Sources</summary>${factsList(t)}</details>
      </div>`
    }).join('')
    $('pa-all').onclick = () => { $('pa-all').disabled = true; post({ action: 'approve', ids: clean }).then(r => { $('pa-all-msg').textContent = r.error || r.message; load() }) }
    $('pa-body').querySelectorAll('.pa-card').forEach(card => {
      const id = card.dataset.id, msg = card.querySelector('.pa-msg')
      card.querySelectorAll('[data-a]').forEach(b => {
        b.onclick = () => {
          const a = b.dataset.a
          if (a === 'reject' && !confirm('Rejeter ce brouillon ? Cette entreprise ne sera pas contactée par Paul.')) return
          b.disabled = true; msg.textContent = a === 'rewrite' ? 'Réécriture…' : '…'
          const payload = a === 'approve' ? { action: 'approve', id, subject: card.querySelector('.pa-subj').value, body: card.querySelector('.pa-text').value } : { action: a, id }
          post(payload).then(r => { msg.textContent = r.error || r.message || 'OK'; if (!r.error) setTimeout(load, a === 'approve' ? 900 : 0); else b.disabled = false })
        }
      })
    })
  }

  const ST = { 'approuvé': 'approuvé — attend le créneau', 'programmé': 'programmé', 'envoyé': 'envoyé', 'rejeté': 'rejeté', 'annulé': 'annulé', 'rebond': '⚠️ rebond', 'plainte': '⛔ plainte', 'échec': 'échec' }
  function renderEmails(d) {
    if (!d.emails.length) { $('pa-body').innerHTML = '<div class="empty-state">Aucun envoi pour l\'instant.</div>'; return }
    $('pa-body').innerHTML = `<div class="table-wrap pa-table"><div class="table-scroll"><table><thead><tr><th>Entreprise</th><th>Email</th><th>Objet</th><th>Statut</th><th>Quand</th><th></th></tr></thead><tbody>${d.emails.map(e => `<tr>
      <td>${e.step === 2 ? '↩️ ' : ''}${esc(e.paul_targets?.name || '—')}</td><td>${esc(e.to_email)}</td><td>${esc(e.subject)}</td>
      <td>${esc(ST[e.status] || e.status)}${e.redirected ? ' <span class="pa-status">(test → vous)</span>' : ''}${e.last_event ? ` <span class="pa-status">${esc(e.last_event)}</span>` : ''}${e.error ? ` <span class="pa-status" title="${esc(e.error)}">ⓘ</span>` : ''}</td>
      <td>${hour(e.sent_at || e.scheduled_for)}</td>
      <td>${['envoyé', 'programmé'].includes(e.status) && !e.redirected ? `<button class="pa-btn" data-replied="${e.target_id}" title="L'entreprise vous a répondu : la relance est annulée et une affaire « Partenaire » entre dans le pipeline de Margaux">A répondu</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>
      <p class="pa-status">Les réponses arrivent dans votre boîte (contact@ → ImprovMX). Cliquez « A répondu » : la relance est annulée et une affaire « Partenaire » est créée dans l'onglet Pipeline (canal « Paul »).</p>`
    $('pa-body').querySelectorAll('[data-replied]').forEach(b => { b.onclick = () => { b.disabled = true; post({ action: 'replied', target_id: b.dataset.replied }).then(r => { b.textContent = r.error || 'Affaire créée ✓'; setTimeout(load, 800) }) } })
  }

  function renderTargets(d) {
    const q = state.filter.toLowerCase()
    const list = d.targets.filter(t => !q || `${t.name} ${t.office_commune} ${t.status} ${t.department} ${d.activities[t.activity] || ''}`.toLowerCase().includes(q))
    $('pa-body').innerHTML = `<div class="pa-bar"><input id="pa-q" placeholder="Filtrer (nom, métier, ville, statut, département)" value="${esc(state.filter)}"><span class="pa-status">${list.length} cible(s) · score sur 100 : ${Object.entries(d.weights).map(([k, v]) => `${esc(d.criteria[k])} ${v}`).join(' · ')}</span></div>
      <div class="table-wrap pa-table"><div class="table-scroll"><table><thead><tr><th>Score</th><th>Entreprise</th><th>Métier</th><th>Ville</th><th>Contact</th><th>Statut</th><th></th></tr></thead><tbody>${list.slice(0, 300).map(t => `<tr>
        <td><strong>${t.score ?? '—'}</strong></td>
        <td>${esc(t.name)}<details><summary class="pa-status" style="cursor:pointer">sources</summary>${factsList(t)}${t.score_detail ? `<div class="pa-status">${Object.values(t.score_detail.criteria || {}).map(x => `${esc(x.label)} ${x.value}`).join(' · ')}</div>` : ''}</details></td>
        <td>${esc(d.activities[t.activity] || t.activity)}${t.rge_solar ? ' <span class="pa-status">RGE PV</span>' : ''}</td><td>${esc(t.office_commune || '—')} (${esc(t.department || '—')})</td>
        <td>${t.email ? `${esc(t.email)} <span class="pa-status">${esc(t.email_status)}</span>` : `<span class="pa-status">${esc(t.email_why || '—')}</span>`}</td>
        <td>${esc(t.status)}${t.excluded_reason ? ` <span class="pa-status">(${esc(t.excluded_reason)})</span>` : ''}${t.deal_id ? ' · <span class="pa-ok">dans le pipeline</span>' : ''}</td>
        <td>${['à contacter', 'nouveau', 'brouillon', 'sans email'].includes(t.status) ? `<button class="pa-btn" data-ex="${t.id}">Exclure</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`
    $('pa-q').oninput = (e) => { state.filter = e.target.value; clearTimeout(state.t); state.t = setTimeout(() => { renderTargets(d); $('pa-q').focus(); $('pa-q').setSelectionRange(9999, 9999) }, 250) }
    $('pa-body').querySelectorAll('[data-ex]').forEach(b => { b.onclick = () => { if (!confirm('Exclure cette entreprise ? Paul ne la contactera pas.')) return; post({ action: 'exclude', target_id: b.dataset.ex }).then(() => load()) } })
  }

  function renderSettings(d) {
    const dns = d.agent.dns
    const rate = d.rates.sent ? `${(d.rates.bounce_rate * 100).toFixed(1).replace('.', ',')} %` : '—'
    $('pa-body').innerHTML = `
      <div class="pa-card"><h3>Mode d'envoi</h3>
        <div class="pa-bar"><button class="pa-btn ${d.agent.mode !== 'auto' ? 'on' : ''}" data-mode="validation">Validation (vous approuvez chaque email)</button><button class="pa-btn ${d.agent.mode === 'auto' ? 'on' : ''}" data-mode="auto" ${d.prospect_from ? '' : 'disabled'}>Automatique (25 nouveaux emails par jour au plus)</button><span class="pa-status" id="pa-mode-msg"></span></div>
        <div class="pa-status">${d.prospect_from ? 'Le mode automatique est disponible : c\'est vous qui l\'activez. Un brouillon avec une alerte, ou dont le site n\'est pas confirmé, n\'est jamais envoyé automatiquement.' : 'Mode automatique disponible une fois PROSPECT_FROM réglé (sous-domaine d\'envoi vérifié dans Resend).'} Envois du lundi au jeudi, entre ${d.schedule.start} et ${d.schedule.end}, au moins ${d.schedule.minGapMinutes} min d'écart ; une seule relance ${d.schedule.followupAfterDays} jours après, seulement sans réponse.</div></div>
      <div class="pa-card"><h3>Délivrabilité</h3>
        <div class="pa-status">Expéditeur : ${esc(d.sender.from)} · 30 derniers jours : ${d.rates.sent} envoi(s), ${d.rates.bounced} rebond(s) (${rate}), ${d.rates.complaints} plainte(s). Arrêt automatique au-delà de 5 % de rebonds (dès 20 envois) ou à la première plainte, avec un email pour vous.</div>
        <div class="pa-bar" style="margin-top:8px"><button class="pa-btn" id="pa-dns">Vérifier SPF / DKIM / DMARC</button> <button class="pa-btn" id="pa-test" title="Un seul email, vers contact@exadrone-enterprise.com uniquement">Envoyer un email de test</button><span class="pa-status">${dns ? `dernière vérification : ${hour(dns.checked_at)}` : ''}</span></div>
        <div id="pa-dns-out">${dns ? dnsHtml(dns) : ''}</div></div>
      <div class="pa-card"><h3>Budget</h3><div class="pa-status">Ce mois : ${d.budget.spent_eur.toFixed(2)} € sur ${d.budget.cap_eur} € (variable PAUL_MONTHLY_BUDGET_EUR). Au plafond, Paul arrête de préparer et vous prévient (email et Max).</div></div>
      <div class="pa-card"><h3>Règles</h3><div class="pa-status">Données publiques uniquement (SIRENE par code NAF, annuaire RGE de l\'ADEME, site de l\'entreprise), chaque fait avec sa source et sa date. Sociétés employeuses seulement : jamais de particulier ni d\'entrepreneur individuel ; opposition à la prospection (SIRENE) respectée ; entreprises de drones exclues (concurrents). Jamais d\'adresse devinée ou nominative. Désinscriptions définitives, communes à tous les agents. Aucun chiffre de commission tant que vous n\'en avez pas validé un.</div></div>`
    $('pa-body').querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => { if (b.dataset.mode === 'auto' && !confirm('Passer en mode automatique ? Paul enverra jusqu\'à 25 nouveaux emails par jour (lundi → jeudi, 8 h 30 – 11 h 30) sans votre validation.')) return; post({ action: 'mode', mode: b.dataset.mode }).then(r => { $('pa-mode-msg').textContent = r.error || 'Enregistré'; if (!r.error) load() }) } })
    $('pa-test').onclick = () => { if (!confirm('Envoyer UN email de test à contact@exadrone-enterprise.com (jamais à une cible) ?')) return; $('pa-test').disabled = true; post({ action: 'test_email' }).then(r => { alert(r.error || r.message); $('pa-test').disabled = false }) }
    $('pa-dns').onclick = () => { $('pa-dns').disabled = true; post({ action: 'dns' }).then(r => { $('pa-dns-out').innerHTML = r.error ? esc(r.error) : dnsHtml(r); $('pa-dns').disabled = false }) }
  }
  function dnsHtml(r) {
    return `<ul class="pa-facts" style="font-size:.78rem">${r.checks.map(c => `<li><span class="${c.ok ? 'pa-ok' : 'pa-bad'}">${c.ok ? '✓' : '✗'}</span> ${esc(c.label)} : ${esc(c.detail)}</li>`).join('')}</ul>${r.advice.map(a => `<p class="pa-status" style="margin:6px 0">→ ${esc(a)}</p>`).join('')}`
  }

  window.PaulTab = { open() { load() } }
})()
