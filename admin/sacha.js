// Dashboard tab « Sacha » — prospection B2B des syndics de copropriété.
// Server side: lib/sacha/* (api/admin/dashboard.js resource=sacha,
// api/agents/tasks.js agent=sacha). Depends on the dashboard's global API(),
// esc() and fmtDate(). Nothing reaches a syndic without Nordine's click in
// validation mode; in test mode every email goes to his own address.
(function () {
  const root = document.getElementById('tab-sacha')
  if (!root) return

  // « État des agents » : label, colour and placeholder avatar.
  if (typeof HEALTH_LABELS === 'object') HEALTH_LABELS.sacha = 'Sacha'
  if (typeof AGENT_GRADIENTS === 'object') AGENT_GRADIENTS.sacha = 'linear-gradient(135deg,#14b8a6,#0ea5e9)'
  if (typeof AGENT_ICONS === 'object') AGENT_ICONS.sacha = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-5h6v5"/><path d="M8 11h.01M12 11h.01M16 11h.01"/></svg>'

  const state = { data: null, view: 'valider', filter: '' }
  const $ = (id) => document.getElementById(id)
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }) : '—'
  const hour = (iso) => iso ? new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'
  const ZONE = { idf: 'Île-de-France', po: 'Pyrénées-Orientales', occitanie: 'Occitanie' }

  const css = document.createElement('style')
  css.textContent = `
    .sa-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .sa-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.76rem;cursor:pointer}
    .sa-btn:hover{border-color:rgba(20,184,166,.6)} .sa-btn:disabled{opacity:.45;cursor:not-allowed}
    .sa-btn.on,.sa-btn.primary{background:rgba(20,184,166,.18);border-color:rgba(20,184,166,.55)}
    .sa-btn.danger{border-color:rgba(239,68,68,.5)}
    .sa-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono)}
    .sa-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px}
    .sa-card h3{font-family:var(--font);font-size:.95rem;margin:0 0 6px}
    .sa-meta{display:flex;gap:10px;flex-wrap:wrap;font-size:.74rem;color:var(--muted);margin-bottom:8px}
    .sa-card input,.sa-card textarea,.sa-bar input,.sa-bar select{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:.82rem;font-family:var(--font-body);width:100%;box-sizing:border-box}
    .sa-bar input,.sa-bar select{width:auto}
    .sa-card textarea{min-height:170px;line-height:1.45}
    .sa-warn{color:var(--orange);font-size:.78rem;margin:6px 0}
    .sa-ok{color:var(--green)} .sa-bad{color:var(--red)}
    .sa-banner{border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:.82rem;border:1px solid var(--border)}
    .sa-banner.test{background:rgba(234,179,8,.12);border-color:rgba(234,179,8,.45)}
    .sa-banner.stop{background:rgba(239,68,68,.12);border-color:rgba(239,68,68,.45)}
    .sa-table td,.sa-table th{font-size:.76rem}
    .sa-facts{font-size:.72rem;color:var(--muted);margin:4px 0 0;padding-left:16px}
  `
  document.head.appendChild(css)

  root.innerHTML = `
    <div id="sa-banners"></div>
    <div class="sa-bar">
      <button class="sa-btn on" data-v="valider">À valider</button>
      <button class="sa-btn" data-v="envois">Envois</button>
      <button class="sa-btn" data-v="appeler">À appeler</button>
      <button class="sa-btn" data-v="cibles">Cibles</button>
      <button class="sa-btn" data-v="reglages">Mode et délivrabilité</button>
      <span class="sa-status" id="sa-summary"></span>
    </div>
    <div id="sa-body"><div class="empty-state"><span class="spinner"></span></div></div>`
  root.querySelectorAll('[data-v]').forEach(b => { b.onclick = () => { state.view = b.dataset.v; root.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x === b)); render() } })

  const post = (payload) => API('/api/admin/dashboard?resource=sacha', { method: 'POST', body: JSON.stringify(payload) })

  function load() {
    API('/api/admin/dashboard?resource=sacha').then(r => {
      if (r.migrationMissing || r.error) { $('sa-body').innerHTML = `<div class="empty-state">${esc(r.message || r.error)}</div>`; return }
      state.data = r; render()
    })
  }

  function banners(d) {
    const out = []
    if (d.test_mode) out.push('<div class="sa-banner test">🧪 <strong>Mode test actif</strong> (réglage général) : les emails approuvés partent vers votre propre adresse, avec « [TEST → adresse du syndic] » dans l\'objet. Les syndics ne reçoivent rien et la séquence n\'avance pas.</div>')
    if (d.agent.status === 'paused') out.push(`<div class="sa-banner stop">⏸ <strong>Sacha est en pause</strong>${d.agent.stopped_reason ? ` — arrêt automatique : ${esc(d.agent.stopped_reason)}` : ''}. Rien ne part. Reprise : onglet « Agents ».</div>`)
    return out.join('')
  }

  function render() {
    const d = state.data; if (!d) return
    $('sa-banners').innerHTML = banners(d)
    const c = d.counts
    $('sa-summary').textContent = `Mode ${d.agent.mode === 'auto' ? 'automatique' : 'validation'} · ${d.drafts.length} à valider · ${c['à contacter'] || 0} prêtes · ${(c['envoyé'] || 0) + (c['relancé'] || 0) + (c['terminé'] || 0)} contactées · ${c['répondu'] || 0} réponse(s) · ${(d.to_call || []).filter(t => !t.deal_id).length} à appeler · budget ${d.budget.spent_eur.toFixed(2)} / ${d.budget.cap_eur} €`
    if (state.view === 'valider') return renderDrafts(d)
    if (state.view === 'envois') return renderEmails(d)
    if (state.view === 'appeler') return renderCalls(d)
    if (state.view === 'cibles') return renderTargets(d)
    return renderSettings(d)
  }

  function factsList(t) {
    return `<ul class="sa-facts">${(t?.facts || []).map(f => `<li>${esc(f.fact)} — <a href="${esc(f.source_url)}" target="_blank" rel="noopener">source</a>, ${day(f.seen_at)}</li>`).join('')}</ul>`
  }

  function renderDrafts(d) {
    if (!d.drafts.length) { $('sa-body').innerHTML = '<div class="empty-state">Aucun brouillon à valider. Sacha en prépare jusqu\'à 20 chaque matin, du lundi au jeudi.</div>'; return }
    const clean = d.drafts.filter(e => !e.draft_check).map(e => e.id)
    $('sa-body').innerHTML = `<div class="sa-bar"><button class="sa-btn primary" id="sa-all" ${clean.length ? '' : 'disabled'}>✓ Approuver les ${clean.length} brouillon(s) sans alerte</button><span class="sa-status" id="sa-all-msg">Envoi : lundi → jeudi, 8 h 30 – 11 h 30, espacement aléatoire.</span></div>` + d.drafts.map(e => {
      const t = e.sacha_targets || {}
      return `<div class="sa-card" data-id="${e.id}">
        <h3>${e.step === 2 ? '↩️ Relance — ' : ''}${esc(t.name)} <span class="sa-status">score ${t.score ?? '—'}</span></h3>
        <div class="sa-meta"><span>${esc(t.office_commune || '—')} (${esc(t.department || '—')}) · ${ZONE[t.zone] || ''}</span><span>${t.copros ?? '—'} copropriété(s), ${t.lots ?? '—'} lots</span><span>${t.network ? 'réseau : ' + esc(t.network) : 'indépendant'}</span><span>À : <strong>${esc(e.to_email)}</strong> (${esc(t.email_status || '')}${t.email_source_url ? `, <a href="${esc(t.email_source_url)}" target="_blank" rel="noopener">publiée ici</a>` : ''})</span></div>
        ${e.draft_check ? `<div class="sa-warn">⚠️ ${esc(e.draft_check)} — jamais envoyé sans votre accord</div>` : ''}
        <input class="sa-subj" value="${esc(e.subject)}" maxlength="120">
        <textarea class="sa-text" style="margin-top:6px">${esc(e.body_text)}</textarea>
        <div class="sa-status" style="margin:4px 0 8px">Signature (nom, Exadrone Enterprise, ${esc(d.sender.phone)}, site), motif du message et lien de désinscription en un clic ajoutés automatiquement.</div>
        <div class="sa-bar"><button class="sa-btn primary" data-a="approve">✓ Approuver${e.edited ? ' (modifié)' : ''}</button><button class="sa-btn" data-a="rewrite">↻ Réécrire</button><button class="sa-btn danger" data-a="reject">✕ Rejeter (ne pas contacter)</button><span class="sa-status sa-msg"></span></div>
        <details><summary class="sa-status" style="cursor:pointer">Sources</summary>${factsList(t)}</details>
      </div>`
    }).join('')
    $('sa-all').onclick = () => { $('sa-all').disabled = true; post({ action: 'approve', ids: clean }).then(r => { $('sa-all-msg').textContent = r.error || r.message; load() }) }
    $('sa-body').querySelectorAll('.sa-card').forEach(card => {
      const id = card.dataset.id, msg = card.querySelector('.sa-msg')
      card.querySelectorAll('[data-a]').forEach(b => {
        b.onclick = () => {
          const a = b.dataset.a
          if (a === 'reject' && !confirm('Rejeter ce brouillon ? Le syndic ne sera pas contacté par Sacha.')) return
          b.disabled = true; msg.textContent = a === 'rewrite' ? 'Réécriture…' : '…'
          const payload = a === 'approve' ? { action: 'approve', id, subject: card.querySelector('.sa-subj').value, body: card.querySelector('.sa-text').value } : { action: a, id }
          post(payload).then(r => { msg.textContent = r.error || r.message || 'OK'; if (!r.error) setTimeout(load, a === 'approve' ? 900 : 0); else b.disabled = false })
        }
      })
    })
  }

  const ST = { 'approuvé': 'approuvé — attend le créneau', 'programmé': 'programmé', 'envoyé': 'envoyé', 'rejeté': 'rejeté', 'annulé': 'annulé', 'rebond': '⚠️ rebond', 'plainte': '⛔ plainte', 'échec': 'échec' }
  function renderEmails(d) {
    if (!d.emails.length) { $('sa-body').innerHTML = '<div class="empty-state">Aucun envoi pour l\'instant.</div>'; return }
    $('sa-body').innerHTML = `<div class="table-wrap sa-table"><div class="table-scroll"><table><thead><tr><th>Syndic</th><th>Email</th><th>Objet</th><th>Statut</th><th>Quand</th><th></th></tr></thead><tbody>${d.emails.map(e => `<tr>
      <td>${e.step === 2 ? '↩️ ' : ''}${esc(e.sacha_targets?.name || '—')}</td><td>${esc(e.to_email)}</td><td>${esc(e.subject)}</td>
      <td>${esc(ST[e.status] || e.status)}${e.redirected ? ' <span class="sa-status">(test → vous)</span>' : ''}${e.last_event ? ` <span class="sa-status">${esc(e.last_event)}</span>` : ''}${e.error ? ` <span class="sa-status" title="${esc(e.error)}">ⓘ</span>` : ''}</td>
      <td>${hour(e.sent_at || e.scheduled_for)}</td>
      <td>${['envoyé', 'programmé'].includes(e.status) && !e.redirected ? `<button class="sa-btn" data-replied="${e.target_id}" title="Le syndic vous a répondu : la relance est annulée et l'affaire entre dans le pipeline de Margaux">A répondu</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>
      <p class="sa-status">Les réponses arrivent dans votre boîte (contact@ → ImprovMX). Cliquez « A répondu » : la relance est annulée et l'affaire est créée dans l'onglet Pipeline (source « Sacha »).</p>`
    $('sa-body').querySelectorAll('[data-replied]').forEach(b => { b.onclick = () => { b.disabled = true; post({ action: 'replied', target_id: b.dataset.replied }).then(r => { b.textContent = r.error || 'Affaire créée ✓'; setTimeout(load, 800) }) } })
  }

  function renderCalls(d) {
    const list = d.to_call || []
    if (!list.length) { $('sa-body').innerHTML = '<div class="empty-state">Aucun syndic à appeler pour l\'instant : la liste se remplit avec les syndics sans adresse générique publiée mais dont le site affiche un standard (numéro fixe).</div>'; return }
    $('sa-body').innerHTML = `<p class="sa-status">Syndics sans adresse email générique, avec un standard publié sur leur propre site (jamais un mobile, jamais de formulaire de contact). Indépendants d'abord. ${esc(d.script_sources || '')}</p>` + list.map(t => `<div class="sa-card">
      <h3>${esc(t.name)} <span class="sa-status">score ${t.score ?? '—'}${t.network ? ' · réseau ' + esc(t.network) : ' · indépendant'}</span></h3>
      <div class="sa-meta"><span>${esc(t.office_commune || '—')} (${esc(t.department || '—')})</span><span>${t.copros ?? '—'} copropriété(s)</span><span>☎ <a href="tel:${esc(String(t.phone).replace(/\s/g, ''))}"><strong>${esc(t.phone)}</strong></a> — <a href="${esc(t.phone_source_url)}" target="_blank" rel="noopener">source</a>, ${day(t.phone_seen_at)}${/vérifier/.test(t.phone_why || '') ? ' · <span class="sa-warn">site à vérifier</span>' : ''}</span></div>
      <div style="white-space:pre-wrap;font-size:.84rem;background:var(--surface2);border:1px solid var(--border);border-radius:8px;padding:10px">${esc(t.script)}</div>
      <div class="sa-bar" style="margin-top:8px">${t.deal_id ? '<span class="sa-ok">Dans le pipeline de Margaux (action « Appeler »)</span>' : `<button class="sa-btn primary" data-call="${t.id}">→ Pipeline Margaux : « Appeler »</button>`}<span class="sa-status sa-msg"></span></div>
    </div>`).join('')
    $('sa-body').querySelectorAll('[data-call]').forEach(b => { b.onclick = () => { b.disabled = true; post({ action: 'call_to_pipeline', target_id: b.dataset.call }).then(r => { b.textContent = r.error || 'Ajouté au pipeline ✓'; if (!r.error) setTimeout(load, 700) }) } })
  }

  function renderTargets(d) {
    const q = state.filter.toLowerCase()
    const list = d.targets.filter(t => !q || `${t.name} ${t.office_commune} ${t.status} ${t.department}`.toLowerCase().includes(q))
    $('sa-body').innerHTML = `<div class="sa-bar"><input id="sa-q" placeholder="Filtrer (nom, ville, statut, département)" value="${esc(state.filter)}"><span class="sa-status">${list.length} cible(s) · score sur 100 : ${Object.entries(d.weights).map(([k, v]) => `${esc(d.criteria[k])} ${v}`).join(' · ')}</span></div>
      <div class="table-wrap sa-table"><div class="table-scroll"><table><thead><tr><th>Score</th><th>Syndic</th><th>Ville</th><th>Copros / lots</th><th>Réseau</th><th>Contact</th><th>Statut</th><th></th></tr></thead><tbody>${list.slice(0, 300).map(t => `<tr>
        <td><strong>${t.score ?? '—'}</strong></td>
        <td>${esc(t.name)}<details><summary class="sa-status" style="cursor:pointer">sources</summary>${factsList(t)}${t.score_detail ? `<div class="sa-status">${Object.values(t.score_detail.criteria || {}).map(x => `${esc(x.label)} ${x.value}`).join(' · ')}</div>` : ''}</details></td>
        <td>${esc(t.office_commune || '—')} (${esc(t.department || '—')})</td><td>${t.copros ?? '—'} / ${t.lots ?? '—'}</td><td>${t.network ? esc(t.network) : 'indépendant'}</td>
        <td>${t.email ? `${esc(t.email)} <span class="sa-status">${esc(t.email_status)}</span>` : `<span class="sa-status">${esc(t.email_why || '—')}</span>`}</td>
        <td>${esc(t.status)}${t.excluded_reason ? ` <span class="sa-status">(${esc(t.excluded_reason)})</span>` : ''}${t.deal_id ? ' · <span class="sa-ok">dans le pipeline</span>' : ''}</td>
        <td>${['à contacter', 'nouveau', 'brouillon', 'sans email'].includes(t.status) ? `<button class="sa-btn" data-ex="${t.id}">Exclure</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`
    $('sa-q').oninput = (e) => { state.filter = e.target.value; clearTimeout(state.t); state.t = setTimeout(() => { renderTargets(d); $('sa-q').focus(); $('sa-q').setSelectionRange(9999, 9999) }, 250) }
    $('sa-body').querySelectorAll('[data-ex]').forEach(b => { b.onclick = () => { if (!confirm('Exclure ce syndic ? Sacha ne le contactera pas.')) return; post({ action: 'exclude', target_id: b.dataset.ex }).then(() => load()) } })
  }

  function renderSettings(d) {
    const dns = d.agent.dns
    const rate = d.rates.sent ? `${(d.rates.bounce_rate * 100).toFixed(1).replace('.', ',')} %` : '—'
    $('sa-body').innerHTML = `
      <div class="sa-card"><h3>Mode d'envoi</h3>
        <div class="sa-bar"><button class="sa-btn ${d.agent.mode !== 'auto' ? 'on' : ''}" data-mode="validation">Validation (vous approuvez chaque email)</button><button class="sa-btn ${d.agent.mode === 'auto' ? 'on' : ''}" data-mode="auto" ${d.auto.open ? '' : 'disabled'}>Automatique (25 nouveaux emails par jour au plus)</button><span class="sa-status" id="sa-mode-msg"></span></div>
        <div class="sa-status">${d.auto.open ? 'Le mode automatique est disponible. Un brouillon avec une alerte, ou dont le site n\'est pas confirmé, n\'est jamais envoyé automatiquement.' : d.auto.opens_at ? `Mode automatique disponible le ${day(d.auto.opens_at)} (14 jours après le premier envoi réel).` : 'Mode automatique disponible 14 jours après le premier email réellement envoyé (hors mode test).'} Envois du lundi au jeudi, entre ${d.schedule.start} et ${d.schedule.end}, au moins ${d.schedule.minGapMinutes} min d'écart ; une seule relance ${d.schedule.followupAfterDays} jours après, seulement sans réponse.</div></div>
      <div class="sa-card"><h3>Délivrabilité</h3>
        <div class="sa-status">Expéditeur : ${esc(d.sender.from)} · 30 derniers jours : ${d.rates.sent} envoi(s), ${d.rates.bounced} rebond(s) (${rate}), ${d.rates.complaints} plainte(s). Arrêt automatique au-delà de 5 % de rebonds (dès 20 envois) ou à la première plainte, avec un email pour vous.</div>
        <div class="sa-bar" style="margin-top:8px"><button class="sa-btn" id="sa-dns">Vérifier SPF / DKIM / DMARC</button> <button class="sa-btn" id="sa-test" title="Un seul email, vers contact@exadrone-enterprise.com uniquement">Envoyer un email de test</button><span class="sa-status">${dns ? `dernière vérification : ${hour(dns.checked_at)}` : ''}</span></div>
        <div id="sa-dns-out">${dns ? dnsHtml(dns) : ''}</div></div>
      <div class="sa-card"><h3>Budget</h3><div class="sa-status">Ce mois : ${d.budget.spent_eur.toFixed(2)} € sur ${d.budget.cap_eur} € (variable SACHA_MONTHLY_BUDGET_EUR). Au plafond, Sacha arrête de préparer et vous écrit.</div></div>
      <div class="sa-card"><h3>Règles</h3><div class="sa-status">Données publiques uniquement (registre des copropriétés, SIRENE, site du syndic), chaque fait avec sa source et sa date. Jamais de particulier ni d'entrepreneur individuel, jamais d'adresse devinée ou nominative. Désinscriptions définitives (communes à tous les agents). Aucun domaine déjà prospecté par Chloé ou Hugo.</div></div>`
    $('sa-body').querySelectorAll('[data-mode]').forEach(b => { b.onclick = () => { if (b.dataset.mode === 'auto' && !confirm('Passer en mode automatique ? Sacha enverra jusqu\'à 25 nouveaux emails par jour sans votre validation.')) return; post({ action: 'mode', mode: b.dataset.mode }).then(r => { $('sa-mode-msg').textContent = r.error || 'Enregistré'; if (!r.error) load() }) } })
    $('sa-test').onclick = () => { if (!confirm('Envoyer UN email de test à contact@exadrone-enterprise.com (jamais à une cible) ?')) return; $('sa-test').disabled = true; post({ action: 'test_email' }).then(r => { alert(r.error || r.message); $('sa-test').disabled = false }) }
    $('sa-dns').onclick = () => { $('sa-dns').disabled = true; post({ action: 'dns' }).then(r => { $('sa-dns-out').innerHTML = r.error ? esc(r.error) : dnsHtml(r); $('sa-dns').disabled = false }) }
  }
  function dnsHtml(r) {
    return `<ul class="sa-facts" style="font-size:.78rem">${r.checks.map(c => `<li><span class="${c.ok ? 'sa-ok' : 'sa-bad'}">${c.ok ? '✓' : '✗'}</span> ${esc(c.label)} : ${esc(c.detail)}</li>`).join('')}</ul>${r.advice.map(a => `<p class="sa-status" style="margin:6px 0">→ ${esc(a)}</p>`).join('')}`
  }

  window.SachaTab = { open() { load() } }
})()
