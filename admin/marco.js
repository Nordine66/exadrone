// Onglet Blog — workflow d'approbation de Marco (décision du 18/12/2026).
// sujet → sources → questions terrain → brouillon → vérification des faits →
// contrôle de doublon → approbation de Nordine → publication.
// Serveur : lib/marco/workflow.js (api/admin/dashboard.js resource=marco pour
// les décisions, api/agents/tasks.js agent=blog-writer pour les étapes Claude).
// Dépend des globales du dashboard : API(), esc(), fmtDate().
(function () {
  const tab = document.getElementById('tab-blog')
  if (!tab) return
  const root = document.createElement('div')
  root.id = 'marco-workflow'
  tab.insertBefore(root, tab.firstChild)

  const STEP = {
    sujet_propose: ['1. Sujet proposé', 'badge-warm', 'Marco attend votre accord sur le sujet.'],
    sujet_approuve: ['2. Sujet approuvé', 'badge-new', 'Marco peut chercher les sources et préparer ses questions.'],
    questions_posees: ['3. Questions terrain', 'badge-warm', 'Répondez aux questions de Marco : seul le terrain peut y répondre.'],
    reponses_donnees: ['4. Réponses données', 'badge-new', 'Marco peut rédiger le brouillon.'],
    brouillon_pret: ['5. Prêt à publier', 'badge-new', 'Tous les contrôles passent. Relisez si vous voulez, puis « Approuver et publier » (un clic).'],
    bloque: ['5. Brouillon bloqué', 'badge-hot', 'Marco corrige lui-même son brouillon (3 tentatives au plus), sans rien inventer.'],
    publie: ['Publié', 'badge-cold', ''],
    rejete: ['Rejeté', 'badge-cold', ''],
    depublie: ['Dépublié', 'badge-cold', '']
  }
  const css = document.createElement('style')
  css.textContent = `
    #marco-workflow{margin-bottom:28px}
    .mw-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
    .mw-head h2{font-family:var(--font);font-size:1.05rem;font-weight:700;margin:0 auto 0 0}
    .mw-btn{display:inline-flex;align-items:center;gap:6px;padding:8px 13px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.78rem;cursor:pointer}
    .mw-btn:hover{border-color:rgba(59,130,246,.55)}
    .mw-btn.primary{background:rgba(52,211,153,.12);border-color:rgba(52,211,153,.45)}
    .mw-btn.danger{color:var(--red)}
    .mw-btn:disabled{opacity:.45;cursor:not-allowed}
    .mw-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:12px}
    .mw-card h3{font-family:var(--font);font-size:.95rem;margin:0 0 6px;font-weight:700}
    .mw-meta{font-size:.78rem;color:var(--muted);display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .mw-p{font-size:.82rem;margin:8px 0;line-height:1.5}
    .mw-block{background:rgba(248,113,113,.08);border:1px solid rgba(248,113,113,.25);color:var(--red);border-radius:8px;padding:8px 10px;font-size:.8rem;margin:8px 0}
    .mw-block li{margin-left:16px}
    .mw-note{background:rgba(59,130,246,.07);border:1px solid rgba(59,130,246,.2);border-radius:8px;padding:8px 10px;font-size:.8rem;margin:8px 0}
    .mw-input,.mw-area{width:100%;background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px;font-family:var(--font-body);font-size:.8rem;margin:4px 0 8px}
    .mw-area{min-height:70px}
    .mw-area.big{min-height:320px;font-family:var(--font-mono);font-size:.74rem}
    .mw-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
    .mw-preview{background:#fff;color:#111;border-radius:8px;padding:14px 18px;max-height:480px;overflow:auto;font-size:.85rem;line-height:1.55}
    .mw-preview h1{font-size:1.3rem}.mw-preview h2{font-size:1.1rem}.mw-preview h3{font-size:.95rem}
    .mw-fc{font-size:.78rem;margin:4px 0}
    .mw-fc .ko{color:var(--red);font-weight:700}
    .mw-status{font-size:.8rem;color:var(--muted);font-family:var(--font-mono);min-height:1.2em}
    details.mw-old summary{cursor:pointer;font-size:.82rem;color:var(--muted);margin-bottom:8px}
  `
  document.head.appendChild(css)

  const state = { drafts: [], marcoStatus: 'active', open: {} }
  const setStatus = (msg) => { const el = document.getElementById('mw-status'); if (el) el.textContent = msg || '' }

  function blockers(d) {
    if (!(d.blockers || []).length) return ''
    return `<div class="mw-block"><b>Publication bloquée :</b><ul>${d.blockers.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>`
  }
  function sources(d) {
    if (!(d.sources || []).length) return ''
    return `<div class="mw-p"><b>Sources (${d.sources.length}) :</b><ul style="margin:4px 0 0 18px">${d.sources.map(s => `<li>${s.officielle ? '🏛️ ' : ''}<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.titre)}</a> — ${esc(s.apport)}</li>`).join('')}</ul></div>`
  }
  function factCheck(d) {
    const list = d.fact_check?.affirmations || []
    if (!list.length) return ''
    const label = { source: 'source', reponse_terrain: 'votre réponse', prix_valide: 'grille de prix', fait_entreprise: 'fait Exadrone validé', evidence: 'évident', non_etayee: 'NON ÉTAYÉE' }
    const bad = list.filter(a => a.statut === 'non_etayee').length
    return `<details class="mw-p"><summary>Vérification des faits : ${list.length} affirmation(s), ${bad ? `<span style="color:var(--red)">${bad} non étayée(s)</span>` : 'toutes justifiées'}${d.fact_check.modifie_apres_verification ? ' — <i>brouillon modifié depuis : relancez la vérification si vous avez ajouté des affirmations</i>' : ''}</summary>
      ${list.map(a => `<div class="mw-fc"><span class="${a.statut === 'non_etayee' ? 'ko' : ''}">[${label[a.statut] || a.statut}]</span> ${esc(a.texte)} <span style="color:var(--muted)">— ${esc(a.justification)}</span></div>`).join('')}</details>`
  }
  const canAutoFix = (d) => d.status === 'bloque' && !(d.auto_fix && (d.auto_fix.arret || d.auto_fix.tentatives >= 3))
  function autoFixInfo(d) {
    const af = d.auto_fix
    if (!af || (!af.tentatives && !af.arret)) return ''
    const label = { reformule_sans_chiffre: 'reformulé sans chiffre', pratique_exadrone: 'pratique Exadrone', source_citee: 'source citée', supprime: 'supprimé', prix_corrige: 'prix corrigé', lien_ajoute: 'lien ajouté', autre: 'autre' }
    const changes = (af.historique || []).flatMap((h, i) => (h.changements || []).map(c => ({ ...c, n: i + 1 })))
    const stop = af.arret || af.explication
    return `${stop ? `<div class="mw-block"><b>Ce qui reste :</b> ${esc(stop)}</div>` : ''}
      <details class="mw-p"><summary>Corrections automatiques : ${af.tentatives || 0}/3 tentative(s), ${changes.length} modification(s)</summary>
      ${changes.map(c => `<div class="mw-fc">[n°${c.n} · ${esc(label[c.action] || c.action)}] « ${esc(c.avant)} » → ${c.apres ? `« ${esc(c.apres)} »` : '<i>supprimé</i>'}</div>`).join('') || '<div class="mw-fc">Aucune modification du texte (nouvelle vérification seulement).</div>'}</details>`
  }
  function duplicates(d) {
    const m = d.duplicate_check?.matches || []
    if (!m.length) return ''
    return `<div class="mw-p" style="font-size:.78rem;color:var(--muted)">Pages proches : ${m.map(x => `${esc(x.path)} (${x.score})`).join(' · ')}</div>`
  }

  function card(d) {
    const [label, badge, hint] = STEP[d.status] || [d.status, 'badge-cold', '']
    const kind = d.kind === 'amelioration' ? 'Amélioration' : 'Nouvel article'
    let body = ''
    if (d.status === 'sujet_propose') {
      body = `<div class="mw-p"><b>Pourquoi :</b> ${esc(d.rationale || '—')}</div>
        <label class="mw-p">Sujet<input class="mw-input" data-f="topic" value="${esc(d.topic)}"></label>
        <label class="mw-p">Mot-clé<input class="mw-input" data-f="target_keyword" value="${esc(d.target_keyword || '')}"></label>
        <label class="mw-p">Page de service liée<input class="mw-input" data-f="service_page" value="${esc(d.service_page || '')}"></label>
        <div class="mw-actions"><button class="mw-btn" data-act="update_topic">Enregistrer les modifications</button>
        <button class="mw-btn primary" data-act="approve_topic">✓ Approuver ce sujet</button>
        <button class="mw-btn danger" data-act="reject">Rejeter</button></div>`
    } else if (d.status === 'sujet_approuve') {
      body = `<div class="mw-actions"><button class="mw-btn primary" data-task="research">🔎 Chercher les sources et préparer les questions <span class="cost-pill">€ ≈ 5-10 ct</span></button>
        <button class="mw-btn danger" data-act="reject">Rejeter</button></div>`
    } else if (d.status === 'questions_posees' || d.status === 'reponses_donnees') {
      body = `${sources(d)}<div class="mw-p"><b>Questions de Marco :</b></div>
        ${(d.field_questions || []).map((q, i) => `<label class="mw-p">${esc(q.question)}<textarea class="mw-area" data-answer="${i}">${esc(q.reponse || '')}</textarea></label>`).join('')}
        <div class="mw-actions"><button class="mw-btn" data-act="answers">Enregistrer mes réponses</button>
        ${d.status === 'reponses_donnees' ? '<button class="mw-btn primary" data-task="draft">✍️ Rédiger le brouillon <span class="cost-pill">€ ≈ 10-20 ct</span></button>' : ''}
        <button class="mw-btn danger" data-act="reject">Rejeter</button></div>`
    } else if (d.status === 'brouillon_pret' || d.status === 'bloque') {
      const editing = state.open[d.id] === 'edit'
      body = `${blockers(d)}${autoFixInfo(d)}${factCheck(d)}${duplicates(d)}${sources(d)}
        <div class="mw-p"><b>Titre :</b> ${esc(d.draft_title)}<br><b>Meta :</b> ${esc(d.draft_meta)}<br><b>Adresse :</b> /blog/${esc(d.draft_slug || '')}</div>
        ${editing ? `<label class="mw-p">Titre<input class="mw-input" data-f="draft_title" value="${esc(d.draft_title)}"></label>
          <label class="mw-p">Meta description<input class="mw-input" data-f="draft_meta" value="${esc(d.draft_meta)}"></label>
          <label class="mw-p">Texte (HTML)<textarea class="mw-area big" data-f="draft_html">${esc(d.draft_html)}</textarea></label>`
          : `<details><summary class="mw-p" style="cursor:pointer">Lire le brouillon</summary><iframe class="mw-preview" sandbox="" style="width:100%;height:480px;border:0" srcdoc="${esc('<meta charset=utf-8><style>body{font:15px/1.55 system-ui;color:#111;padding:6px 14px}</style>' + (d.draft_html || ''))}"></iframe></details>`}
        <div class="mw-actions">
          ${editing ? '<button class="mw-btn" data-act="edit">Enregistrer mes corrections</button><button class="mw-btn" data-toggle="view">Annuler</button>' : '<button class="mw-btn" data-toggle="edit">✏️ Corriger / compléter</button>'}
          ${canAutoFix(d) ? '<button class="mw-btn primary" data-task="autofix">🔧 Corriger automatiquement <span class="cost-pill">€ ≈ 10-30 ct</span></button>' : ''}
          <button class="mw-btn" data-task="recheck">Relancer la vérification <span class="cost-pill">€ ≈ 3-6 ct</span></button>
          <button class="mw-btn" data-task="draft">Réécrire le brouillon</button>
          <button class="mw-btn primary" data-act="publish" ${d.status === 'bloque' ? 'disabled title="Corrigez d\'abord les blocages"' : ''}>✓ Approuver et publier</button>
          <button class="mw-btn danger" data-act="reject">Rejeter</button>
        </div>`
    } else if (d.status === 'publie') {
      body = `<div class="mw-p">Publié le ${fmtDate(d.published_at)} : <a href="/blog/${esc(d.published_slug)}" target="_blank">/blog/${esc(d.published_slug)}</a>${/\.html$/.test(d.published_slug || '') ? ' <span style="color:var(--muted)">(article du dépôt : en ligne après le déploiement Vercel, ≈ 1 min)</span>' : ''}</div>
        ${d.previous_version || d.kind === 'nouvel' ? `<div class="mw-actions"><button class="mw-btn danger" data-act="unpublish">${d.kind === 'nouvel' ? 'Dépublier (retirer l\'article du site)' : 'Dépublier (revenir à la version précédente)'}</button></div>` : ''}`
    } else if (d.status === 'depublie') {
      body = `<div class="mw-p">Dépublié le ${fmtDate(d.unpublished_at)} : /blog/${esc(d.published_slug || '')}</div>`
    }
    return `<div class="mw-card" data-id="${d.id}">
      <h3>${esc(d.topic)}</h3>
      <div class="mw-meta"><span class="badge ${badge}">${esc(label)}</span><span>${kind}${d.existing_slug ? ` de /blog/${esc(d.existing_slug)}` : ''}</span>
        <span>mot-clé « ${esc(d.target_keyword || '—')} »</span><span>→ ${esc(d.service_page || '—')}</span><span>${fmtDate(d.created_at)}</span></div>
      ${hint ? `<div class="mw-p" style="color:var(--muted)">${esc(hint)}</div>` : ''}
      ${d.last_error ? `<div class="mw-block">Dernière erreur : ${esc(d.last_error)}</div>` : ''}
      ${body}</div>`
  }

  // Statut de la publication hebdomadaire (lecture seule).
  function weeklyPanel(w) {
    if (!w) return ''
    const last = w.last_published ? `« ${esc(w.last_published.title)} » le ${fmtDate(w.last_published.at)}${w.last_published.weekly ? ' (automatique)' : ''}` : 'aucun'
    return `<div class="mw-note"><b>Publication automatique (3 par semaine) : ${w.enabled ? 'active' : 'inactive (MARCO_AUTOPUBLISH n\'est pas à ON)'}</b> — préparation dimanche, mardi et jeudi soir, publication lundi, mercredi et vendredi entre 6 h et 7 h seulement si tous les contrôles passent, email à chaque fois.<br>
      Sujets du plan : ${w.topics_done} traité(s) sur ${w.plan_total}, ${w.topics_remaining ?? '—'} restant(s)${w.next_topic ? ` · prochain : « ${esc(w.next_topic.topic)} »` : ''} · dernier article publié : ${last}</div>`
  }

  function render(msg) {
    const open = state.drafts.filter(d => !['publie', 'rejete', 'depublie'].includes(d.status))
    const done = state.drafts.filter(d => ['publie', 'rejete', 'depublie'].includes(d.status))
    const paused = state.marcoStatus === 'paused'
    root.innerHTML = `
      <div class="mw-head"><h2>🧭 Marco — sujets et brouillons à valider</h2>
        <button class="mw-btn" id="mw-propose" title="Marco choisit un sujet (sans appel IA, rien n'est publié)">＋ Proposer un sujet</button>
        <span class="mw-status" id="mw-status"></span></div>
      ${msg ? `<div class="mw-block">${esc(msg)}</div>` : ''}
      ${weeklyPanel(state.weekly)}
      <div class="mw-note"><b>Règles actuelles :</b> 3 articles par semaine au plus, publiés automatiquement le lundi, le mercredi et le vendredi entre 6 h et 7 h (préparés la veille au soir), dans l'ordre du plan puis des sujets d'Oscar que vous avez approuvés. Un article ne part que si tous les contrôles passent (faits vérifiés, prix de la grille, pas de doublon, structure, couverture au moins égale au meilleur concurrent) ; sinon Marco le corrige seul (3 tentatives au plus, sans rien inventer), et s'il reste bloqué le créneau est sauté. Un email vous arrive à chaque fois (« Nouvel article publié » ou « Article bloqué ») ; pour retirer un article : bouton « Dépublier ».
      ${paused ? '<br><b>Marco est en pause</b> : il ne rédige rien tant que vous n\'avez pas approuvé son premier sujet. L\'approbation du premier sujet le réactive.' : ''}
      ${state.pausedAll ? '<br><b>Pause générale active</b> : aucune étape IA ne tournera.' : ''}</div>
      ${open.length ? open.map(card).join('') : '<div class="empty-state" style="padding:18px">Aucun sujet en cours. Cliquez sur « Proposer un sujet ».</div>'}
      ${done.length ? `<details class="mw-old"><summary>Historique (${done.length})</summary>${done.map(card).join('')}</details>` : ''}`
    document.getElementById('mw-propose').onclick = () => act({ action: 'propose' }, 'Marco cherche un sujet…')
  }

  function load() {
    API('/api/admin/dashboard?resource=marco').then(r => {
      if (r.error) return render(r.error)
      state.drafts = r.drafts || []
      state.marcoStatus = r.marcoStatus
      state.pausedAll = r.pausedAll
      state.weekly = r.weekly || null
      render(r.migrationMissing ? r.message : '')
      // Lien de l'email (/admin/#blog/draft-<id>) : carte de l'article mise en évidence.
      const m = location.hash.match(/^#blog\/draft-([\w-]+)/)
      if (m) {
        const c = root.querySelector(`.mw-card[data-id="${m[1]}"]`)
        if (c) { const det = c.closest('details'); if (det) det.open = true; c.style.outline = '2px solid var(--red)'; c.scrollIntoView({ block: 'center' }) }
      }
    }).catch(() => render('Erreur réseau'))
  }

  async function act(payload, waitMsg) {
    setStatus(waitMsg || '…')
    const r = await API('/api/admin/dashboard?resource=marco', { method: 'POST', body: JSON.stringify(payload) }).catch(() => ({ error: 'Erreur réseau' }))
    if (r.error) { setStatus(''); alert(r.error); return load() }
    if (r.message && r.skipped) alert(r.message)
    if (r.reactivated) alert('Premier sujet approuvé : Marco est réactivé. Il peut maintenant chercher les sources.')
    if (r.url) alert(`Publié : ${r.url}`)
    if (r.migrationMissing) alert(r.message)
    delete state.open[payload.id]
    load()
    if (['propose', 'reject'].includes(payload.action)) refreshTopicsCounter()
  }

  // Le compteur « sujets restants » vient des stats chargées à l'ouverture de
  // l'admin : on les recharge après une proposition ou un rejet (sujet proposé
  // = plus « restant »).
  function refreshTopicsCounter() {
    API('/api/admin/stats').then(data => {
      if (!data || data.error) return
      window.__statsData = data
      if (typeof updateTopicsRemainingLabel === 'function') updateTopicsRemainingLabel(data.pendingTopics?.length ?? null)
      if (typeof renderTopics === 'function') renderTopics(data.pendingTopics || [])
      const s = document.getElementById('s-topics'); if (s) s.textContent = data.pendingTopics?.length ?? '—'
    }).catch(() => {})
  }

  async function task(id, action, round = 0) {
    const waits = { research: 'Marco cherche des sources fiables (1 à 2 minutes)…', draft: 'Marco rédige puis vérifie les faits (2 à 4 minutes)…', recheck: 'Vérification des faits…', autofix: 'Marco corrige son brouillon puis revérifie les faits (2 à 4 minutes par tentative)…' }
    setStatus(waits[action])
    root.querySelectorAll('button').forEach(b => { b.disabled = true })
    const r = await API(`/api/agents/tasks?agent=blog-writer&action=${action}&id=${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => ({ error: 'Erreur réseau ou délai dépassé — rechargez l\'onglet dans une minute' }))
    if (r.error) { alert(r.error); return load() }
    // Brouillon encore bloqué : Marco enchaîne seul la tentative suivante
    // (3 au plus ; le cron du jour reprend si l'onglet est fermé).
    if (['draft', 'recheck', 'autofix'].includes(action) && r.draft && canAutoFix(r.draft) && round < 4) {
      state.drafts = state.drafts.map(d => d.id === r.draft.id ? r.draft : d); render()
      return task(id, 'autofix', round + 1)
    }
    load()
  }

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button')
    const c = e.target.closest('.mw-card')
    if (!btn || !c) return
    const id = c.dataset.id
    if (btn.dataset.toggle) { state.open[id] = btn.dataset.toggle === 'edit' ? 'edit' : null; return render() }
    if (btn.dataset.task) return task(id, btn.dataset.task)
    const a = btn.dataset.act
    if (!a) return
    const payload = { action: a, id }
    c.querySelectorAll('[data-f]').forEach(el => { payload[el.dataset.f] = el.value })
    if (a === 'answers') payload.answers = [...c.querySelectorAll('[data-answer]')].map(el => el.value)
    if (a === 'reject' && !confirm('Rejeter ce sujet ? Il restera dans l\'historique.')) return
    if (a === 'unpublish' && !confirm('Dépublier cet article ?')) return
    act(payload, a === 'publish' ? 'Publication…' : a === 'unpublish' ? 'Dépublication…' : '…')
  })

  // Lien de l'email (/admin/#blog) : ouvre directement l'onglet Blog.
  if (/^#blog(\/|$)/.test(location.hash)) {
    const tabBtn = document.querySelector('[data-tab="blog"]')
    if (tabBtn) setTimeout(() => tabBtn.click(), 0)
  }

  window.MarcoWorkflow = { load }
})()
