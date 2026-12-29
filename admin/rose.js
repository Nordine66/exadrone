// Dashboard tab « Rose - Clients et avis » — clients existants : demande d'avis
// Google après chantier, relance unique, offre d'entretien à 10-11 mois.
// Server side: lib/rose/* (resource=rose, agent=rose). Depends on the
// dashboard's global API(), esc(). Rose n'envoie jamais seule : chaque email part
// d'un clic de Nordine dans cet onglet.
(function () {
  const root = document.getElementById('tab-rose')
  if (!root) return

  document.querySelector('[data-tab="rose"]')?.removeAttribute('hidden')

  const state = { data: null, view: 'valider', filter: '' }
  const $ = (id) => document.getElementById(id)
  const day = (iso) => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'
  const KIND = { avis: 'Demande d\'avis', avis_relance: 'Relance avis (unique)', entretien: 'Offre d\'entretien' }
  const SERVICE = { toiture: 'Toiture', facade: 'Façade', bardage: 'Bardage', solaire: 'Panneaux solaires', vitrage: 'Vitres', inspection: 'Inspection', cartographie: 'Cartographie', autre: 'Autre' }

  const css = document.createElement('style')
  css.textContent = `
    .ro-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .ro-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.76rem;cursor:pointer}
    .ro-btn:hover{border-color:rgba(244,63,94,.6)} .ro-btn:disabled{opacity:.45;cursor:not-allowed}
    .ro-btn.on,.ro-btn.primary{background:rgba(244,63,94,.16);border-color:rgba(244,63,94,.55)}
    .ro-btn.danger{border-color:rgba(239,68,68,.5)}
    .ro-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono)}
    .ro-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px}
    .ro-card h3{font-family:var(--font);font-size:.95rem;margin:0 0 6px}
    .ro-meta{display:flex;gap:10px;flex-wrap:wrap;font-size:.74rem;color:var(--muted);margin-bottom:8px}
    .ro-card input,.ro-card textarea,.ro-card select,.ro-bar input{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:.82rem;font-family:var(--font-body);width:100%;box-sizing:border-box}
    .ro-bar input{width:auto}
    .ro-card textarea{min-height:150px;line-height:1.45}
    .ro-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px}
    .ro-grid label{font-size:.74rem;color:var(--muted);display:flex;flex-direction:column;gap:3px}
    .ro-warn{color:var(--orange);font-size:.78rem;margin:6px 0}
    .ro-ok{color:var(--green)} .ro-bad{color:var(--red)}
    .ro-banner{border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:.82rem;border:1px solid var(--border)}
    .ro-banner.test{background:rgba(234,179,8,.12);border-color:rgba(234,179,8,.45)}
    .ro-banner.stop{background:rgba(239,68,68,.12);border-color:rgba(239,68,68,.45)}
    .ro-table td,.ro-table th{font-size:.76rem}
    .ro-check{display:flex;gap:6px;align-items:center;font-size:.78rem;color:var(--muted);margin:6px 0}
    .ro-check input{width:auto}
  `
  document.head.appendChild(css)

  root.innerHTML = `
    <div id="ro-banners"></div>
    <div class="ro-bar">
      <button class="ro-btn on" data-v="valider">À valider</button>
      <button class="ro-btn" data-v="clients">Clients</button>
      <button class="ro-btn" data-v="ajouter">+ Ajouter un client</button>
      <button class="ro-btn" data-v="envois">Envois et avis</button>
      <button class="ro-btn" id="ro-prepare" title="Prépare maintenant les emails dus (demandes d'avis, relances, offres d'entretien). Rien n'est envoyé.">✎ Préparer maintenant</button>
      <button class="ro-btn" id="ro-review" title="Un client a laissé un avis sur votre fiche Google">⭐ Avis reçu</button>
      <span class="ro-status" id="ro-summary"></span>
    </div>
    <div id="ro-body"><div class="empty-state"><span class="spinner"></span></div></div>`
  root.querySelectorAll('[data-v]').forEach(b => { b.onclick = () => { state.view = b.dataset.v; root.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x === b)); render() } })
  $('ro-prepare').onclick = () => { const b = $('ro-prepare'); b.disabled = true; post({ action: 'prepare' }).then(r => { b.disabled = false; $('ro-summary').textContent = r.error || r.message || 'Fait'; load() }) }
  $('ro-review').onclick = () => reviewDialog(null)

  const post = (payload) => API('/api/admin/dashboard?resource=rose', { method: 'POST', body: JSON.stringify(payload) })

  function load() {
    API('/api/admin/dashboard?resource=rose').then(r => {
      if (r.migrationMissing || r.error) { $('ro-body').innerHTML = `<div class="empty-state">${esc(r.message || r.error)}</div>`; return }
      state.data = r; render()
    })
  }

  function banners(d) {
    const out = []
    if (d.test_mode) out.push('<div class="ro-banner test">🧪 <strong>Mode test actif</strong> (réglage général) : les emails validés partent vers votre propre adresse, avec « [TEST → adresse du client] » dans l\'objet. Les clients ne reçoivent rien.</div>')
    if (!d.review_url) out.push('<div class="ro-banner stop">⭐ <strong>GOOGLE_REVIEW_URL non réglée</strong> : le lien vers votre fiche Google manque. Les demandes d\'avis ne peuvent pas partir vers un client (seul le mode test est possible).</div>')
    return out.join('')
  }

  function render() {
    const d = state.data; if (!d) return
    $('ro-banners').innerHTML = banners(d)
    $('ro-summary').textContent = `${d.stats.clients} client(s) · ${d.stats.jobs_done} chantier(s) terminé(s) · ${d.stats.review_asked} demande(s) d'avis · ${d.stats.reviews} avis signalé(s) · ${d.drafts.length} à valider${d.due ? ` · ${d.due} à préparer` : ''}`
    if (state.view === 'valider') return renderDrafts(d)
    if (state.view === 'clients') return renderClients(d)
    if (state.view === 'ajouter') return renderAdd(d)
    return renderSent(d)
  }

  function renderDrafts(d) {
    if (!d.drafts.length) { $('ro-body').innerHTML = `<div class="empty-state">Aucun brouillon à valider.${d.due ? ` ${d.due} email(s) dû(s) : bouton « Préparer maintenant ».` : ' Rose prépare les emails chaque matin, après un chantier marqué « terminé ».'}</div>`; return }
    $('ro-body').innerHTML = `
      <div class="ro-status" style="margin-bottom:10px">Relisez, modifiez si besoin, puis envoyez. Le lien vers votre fiche Google, la signature et le lien de désinscription sont ajoutés automatiquement. Règles Google : demander l'avis à tous les clients, ne rien offrir en échange, ne jamais suggérer le contenu de l'avis.</div>
      ${d.drafts.map(e => { const c = e.rose_clients || {}; return `
      <div class="ro-card" data-id="${e.id}">
        <h3>${esc(KIND[e.kind] || e.kind)} — ${esc(c.company || c.name || 'client')}</h3>
        <div class="ro-meta"><span>${esc(e.to_email)}</span><span>${esc(c.city || '—')}</span><span>${esc(SERVICE[c.service] || c.service || '—')}</span><span>chantier terminé le ${day(c.job_done_at)}</span></div>
        ${e.draft_check ? `<div class="ro-warn">⚠ ${esc(e.draft_check)}</div>` : ''}
        <input class="ro-subject" value="${esc(e.subject)}" style="margin-bottom:6px">
        <textarea class="ro-text">${esc(e.body_text)}</textarea>
        ${e.kind === 'entretien' ? `<label class="ro-check"><input type="checkbox" class="ro-ref" ${e.referral ? 'checked' : ''}> Ajouter la phrase : « ${esc(d.referral_line)} » (sans récompense)</label>` : ''}
        <div class="ro-bar" style="margin:8px 0 0">
          <button class="ro-btn primary" data-a="send">Envoyer${d.test_mode ? ' (test, vers moi)' : ''}</button>
          <button class="ro-btn danger" data-a="reject">Rejeter…</button>
          <span class="ro-status" data-msg></span>
        </div>
      </div>` }).join('')}`
    $('ro-body').querySelectorAll('.ro-card[data-id]').forEach(card => {
      const id = card.dataset.id, msg = card.querySelector('[data-msg]')
      card.querySelector('[data-a="send"]').onclick = (ev) => {
        if (!confirm(d.test_mode ? 'Envoyer cet email en mode test (vers votre adresse) ?' : 'Envoyer cet email au client ?')) return
        ev.target.disabled = true
        const ref = card.querySelector('.ro-ref')
        post({ action: 'approve', id, subject: card.querySelector('.ro-subject').value, body: card.querySelector('.ro-text').value, referral: ref ? ref.checked : null })
          .then(r => { if (r.error) { msg.textContent = r.error; msg.className = 'ro-status ro-bad'; ev.target.disabled = false } else { msg.textContent = r.message; msg.className = 'ro-status ro-ok'; setTimeout(load, 900) } })
      }
      card.querySelector('[data-a="reject"]').onclick = () => {
        const reason = prompt('Motif du rejet (obligatoire, gardé dans l\'historique) :')
        if (!reason || !reason.trim()) return
        post({ action: 'reject', id, reason }).then(r => { if (r.error) msg.textContent = r.error; else load() })
      }
    })
  }

  function clientRow(c) {
    const step = c.review_received_at ? '<span class="ro-ok">avis reçu</span>' : c.review_reminded_at ? 'relancé' : c.review_requested_at ? 'avis demandé' : c.job_done_at ? 'avis à préparer' : 'chantier en cours'
    return `<tr>
      <td><strong>${esc(c.company || c.name || '—')}</strong>${c.company && c.name ? `<br><span class="ro-status">${esc(c.name)}</span>` : ''}</td>
      <td>${esc(c.email || '—')}</td><td>${esc(c.city || '—')}</td><td>${esc(SERVICE[c.service] || c.service || '—')}</td>
      <td>${c.source === 'pipeline' ? 'pipeline (signé)' : 'ajout manuel'}</td>
      <td>${c.job_done_at ? day(c.job_done_at) : `<button class="ro-btn" data-done="${c.id}">Chantier terminé</button>`}</td>
      <td>${c.status !== 'actif' ? `<span class="ro-bad">${esc(c.status)}</span>` : step}${c.maintenance_offered_at ? `<br><span class="ro-status">entretien proposé le ${day(c.maintenance_offered_at)}</span>` : ''}</td>
      <td>${!c.review_received_at ? `<button class="ro-btn" data-rev="${c.id}">⭐ Avis reçu</button>` : ''}</td></tr>`
  }

  function renderClients(d) {
    const q = state.filter.toLowerCase()
    const list = d.clients.filter(c => !q || [c.name, c.company, c.city, c.email].some(v => String(v || '').toLowerCase().includes(q)))
    $('ro-body').innerHTML = `
      <div class="ro-bar"><input id="ro-q" placeholder="Rechercher…" value="${esc(state.filter)}"><span class="ro-status">${list.length} client(s). Les affaires « Signé » du pipeline de Margaux avec une adresse email arrivent ici toutes seules.</span></div>
      ${list.length ? `<div class="ro-card" style="overflow:auto"><table class="ro-table" style="width:100%"><thead><tr><th>Client</th><th>Email</th><th>Ville</th><th>Prestation</th><th>Origine</th><th>Chantier terminé</th><th>Étape</th><th></th></tr></thead><tbody>${list.map(clientRow).join('')}</tbody></table></div>` : '<div class="empty-state">Aucun client pour l\'instant. Ajoutez-en un avec « + Ajouter un client », ou signez une affaire dans le pipeline.</div>'}`
    $('ro-q').oninput = (e) => { state.filter = e.target.value; clearTimeout(state.t); state.t = setTimeout(() => { renderClients(d); $('ro-q').focus(); $('ro-q').setSelectionRange(9999, 9999) }, 250) }
    $('ro-body').querySelectorAll('[data-done]').forEach(b => { b.onclick = () => {
      const date = prompt('Date de fin du chantier (AAAA-MM-JJ) :', new Date().toLocaleDateString('fr-CA'))
      if (!date) return
      post({ action: 'job_done', id: b.dataset.done, date }).then(r => { $('ro-summary').textContent = r.error || r.message; load() })
    } })
    $('ro-body').querySelectorAll('[data-rev]').forEach(b => { b.onclick = () => reviewDialog(b.dataset.rev) })
  }

  function renderAdd(d) {
    $('ro-body').innerHTML = `
      <div class="ro-card"><h3>Ajouter un client</h3>
        <div class="ro-status" style="margin-bottom:8px">Pour un client réel dont le chantier a été réalisé (ou va l'être). Rose lui demandera un avis Google après le chantier, comme à tous les clients, puis lui proposera un entretien 10 à 11 mois plus tard pour une toiture, des panneaux solaires ou des vitres.</div>
        <div class="ro-grid">
          <label>Email *<input id="ro-f-email" type="email" required></label>
          <label>Nom du contact<input id="ro-f-name"></label>
          <label>Formule d'appel (ex. « Madame Martin »)<input id="ro-f-greeting" placeholder="vide = « Bonjour, »"></label>
          <label>Société / copropriété<input id="ro-f-company"></label>
          <label>Téléphone<input id="ro-f-phone"></label>
          <label>Ville<input id="ro-f-city"></label>
          <label>Prestation<select id="ro-f-service"><option value="">—</option>${d.services.map(s => `<option value="${s}">${esc(SERVICE[s] || s)}</option>`).join('')}</select></label>
          <label>Chantier terminé le (vide si pas encore)<input id="ro-f-done" type="date"></label>
        </div>
        <label style="font-size:.74rem;color:var(--muted);display:block;margin-top:8px">Notes (internes, jamais envoyées)<textarea id="ro-f-notes" style="min-height:60px"></textarea></label>
        <div class="ro-bar" style="margin-top:10px"><button class="ro-btn primary" id="ro-f-save">Ajouter</button><span class="ro-status" id="ro-f-msg"></span></div>
      </div>`
    $('ro-f-save').onclick = () => {
      const v = (id) => $(id).value.trim()
      if (!v('ro-f-email')) { $('ro-f-msg').textContent = 'Email obligatoire'; return }
      $('ro-f-save').disabled = true
      post({ action: 'add_client', email: v('ro-f-email'), name: v('ro-f-name'), greeting_name: v('ro-f-greeting'), company: v('ro-f-company'), phone: v('ro-f-phone'), city: v('ro-f-city'), service: v('ro-f-service'), job_done_at: v('ro-f-done'), notes: v('ro-f-notes') })
        .then(r => { $('ro-f-save').disabled = false; if (r.error) { $('ro-f-msg').textContent = r.error; return } $('ro-f-msg').textContent = 'Client ajouté'; state.view = 'clients'; root.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('on', x.dataset.v === 'clients')); load() })
    }
  }

  function renderSent(d) {
    $('ro-body').innerHTML = `
      <div class="ro-card" style="overflow:auto"><h3>Emails</h3>
        ${d.emails.length ? `<table class="ro-table" style="width:100%"><thead><tr><th>Date</th><th>Type</th><th>Client</th><th>Statut</th><th></th></tr></thead><tbody>${d.emails.map(e => `<tr>
          <td>${day(e.sent_at)}</td><td>${esc(KIND[e.kind] || e.kind)}</td><td>${esc(e.rose_clients?.company || e.rose_clients?.name || e.to_email)}</td>
          <td>${esc(e.status)}${e.redirected ? ' <span class="ro-status">(test)</span>' : ''}${e.reject_reason ? ` <span class="ro-status">— ${esc(e.reject_reason)}</span>` : ''}${e.error ? ` <span class="ro-bad">${esc(e.error)}</span>` : ''}${e.replied_at ? ' · <span class="ro-ok">a répondu</span>' : ''}</td>
          <td>${e.kind === 'entretien' && e.status === 'envoyé' && !e.replied_at && !e.redirected ? `<button class="ro-btn" data-rep="${e.id}">A répondu</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="ro-status">Aucun email pour l\'instant.</div>'}
      </div>
      <div class="ro-card"><h3>Avis Google signalés</h3>
        ${d.reviews.length ? `<ul class="ro-status">${d.reviews.map(r => { const c = d.clients.find(x => x.id === r.client_id); return `<li>${day(r.reported_at)} — ${esc(c ? (c.company || c.name) : 'client non précisé')}${r.note ? ` : ${esc(r.note)}` : ''}</li>` }).join('')}</ul>` : '<div class="ro-status">Aucun avis signalé. Bouton « ⭐ Avis reçu » quand un client en laisse un : Max vous le notifie et la relance prévue est annulée.</div>'}
      </div>
      <div class="ro-card"><h3>Règles et budget</h3><div class="ro-status">Expéditeur : ${esc(d.from)}. Demande d'avis après chaque chantier terminé, une seule relance ${d.timing.reviewReminderDays} jours après si aucun avis n'est signalé, offre d'entretien ${d.timing.maintenanceFromMonths}–${d.timing.maintenanceToMonths} mois après (${d.maintenance_services.map(s => SERVICE[s] || s).join(', ')}), aux tarifs validés uniquement. Jamais de cadeau ni de remise contre un avis, jamais de texte d'avis suggéré, tous les clients sont sollicités. Désinscriptions définitives. Budget IA ce mois : ${d.budget.spent_eur.toFixed(2)} € sur ${d.budget.cap_eur} € (ROSE_MONTHLY_BUDGET_EUR).</div></div>`
    $('ro-body').querySelectorAll('[data-rep]').forEach(b => { b.onclick = () => {
      const note = prompt('Ce que le client a répondu (facultatif) :') ?? null
      if (note === null) return
      post({ action: 'replied', email_id: b.dataset.rep, note }).then(r => { $('ro-summary').textContent = r.error || (r.deal_id ? 'Affaire créée dans le pipeline de Margaux.' : 'Noté.'); load() })
    } })
  }

  function reviewDialog(clientId) {
    const note = prompt('Nouvel avis Google : note ou remarque (facultatif) :')
    if (note === null) return
    post({ action: 'review_received', client_id: clientId, note }).then(r => { $('ro-summary').textContent = r.error || 'Avis noté — Max vous le signale.'; load() })
  }

  window.RoseTab = { open() { load() } }
})()
