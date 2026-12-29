// Onglet Blog — « Suggestions d'Oscar » (analyse des blogs concurrents,
// migration 027). Nordine approuve ou rejette chaque sujet ; un sujet approuvé
// s'ajoute à la fin du plan de Marco (blog_topics) et suit ses règles
// (article original, 700 à 1 100 mots, lisibilité, vérification des faits).
// Les URL concurrentes sont une référence pour Nordine : Marco ne les lit pas.
// Serveur : api/admin/dashboard.js resource=oscar-content, lib/oscar/content-store.js.
// Dépend des globales du dashboard : API(), esc().
(function () {
  const tab = document.getElementById('tab-blog')
  if (!tab) return
  const root = document.createElement('div')
  root.id = 'oscar-content'
  const marco = document.getElementById('marco-workflow')
  if (marco && marco.nextSibling) tab.insertBefore(root, marco.nextSibling); else tab.insertBefore(root, tab.firstChild)

  const css = document.createElement('style')
  css.textContent = `
    #oscar-content{margin-bottom:28px}
    .ocx-head{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:6px}
    .ocx-head h2{font-family:var(--font);font-size:1.05rem;font-weight:700;margin:0 auto 0 0}
    .ocx-sub{font-size:.78rem;color:var(--muted);margin:0 0 12px;line-height:1.5}
    .ocx-btn{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;background:var(--surface2);color:var(--text);border:1px solid var(--border-strong);border-radius:9px;font-family:var(--font);font-weight:600;font-size:.78rem;cursor:pointer}
    .ocx-btn.primary{background:rgba(52,211,153,.12);border-color:rgba(52,211,153,.45)}
    .ocx-btn.danger{color:var(--red)}
    .ocx-btn:disabled{opacity:.45;cursor:not-allowed}
    .ocx-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:12px 14px;margin-bottom:10px}
    .ocx-card h4{font-family:var(--font);font-size:.9rem;margin:0 0 4px;font-weight:700}
    .ocx-meta{font-size:.76rem;color:var(--muted);display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0}
    .ocx-p{font-size:.8rem;margin:6px 0;line-height:1.5}
    .ocx-score{display:inline-block;min-width:34px;text-align:center;padding:2px 7px;border-radius:7px;background:rgba(59,130,246,.15);font-weight:700;font-size:.78rem}
    .ocx-group{margin:16px 0 8px;font-family:var(--font);font-size:.92rem;font-weight:700}
    .ocx-table{width:100%;border-collapse:collapse;font-size:.78rem;margin-bottom:8px}
    .ocx-table th,.ocx-table td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--border)}
    .ocx-table th{color:var(--muted);font-weight:600}
    .ocx-refs{font-size:.75rem;margin:4px 0 0}
    .ocx-refs a{color:var(--muted)}
    .ocx-actions{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}
    .ocx-note{font-size:.78rem;padding:8px 10px;border-radius:8px;background:rgba(251,191,36,.08);border:1px solid rgba(251,191,36,.25);margin:8px 0}
  `
  document.head.appendChild(css)

  let state = { show: 'proposé', data: null }
  const INTENT = { commerciale: 'commerciale', locale: 'locale', informationnelle: 'informationnelle' }
  const day = (d) => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'

  function card(s) {
    const refs = (s.competitor_refs || [])
    const status = s.status === 'proposé' ? '' : ` · <strong>${esc(s.status)}</strong>${s.decided_at ? ` le ${day(s.decided_at)}` : ''}`
    return `<div class="ocx-card" data-id="${esc(s.id)}">
      <h4>${s.score != null ? `<span class="ocx-score" title="Valeur commerciale 40 %, concurrents 25 %, notre position 20 %, effort 15 %">${s.score}</span> ` : ''}${esc(s.topic)}</h4>
      <div class="ocx-meta">
        ${s.target_keyword ? `<span>Mot-clé : <strong>${esc(s.target_keyword)}</strong></span>` : ''}
        ${s.intent ? `<span>Intention ${esc(INTENT[s.intent] || s.intent)}</span>` : ''}
        <span>${s.competitors_count} concurrent(s)</span>
        <span>Notre position : ${s.our_position != null ? esc(String(s.our_position).replace('.', ',')) : 'absent'}</span>
        ${s.effort ? `<span>Effort ${esc(s.effort)}</span>` : ''}
        ${s.existing_path ? `<span>Notre page : <a href="${esc(s.existing_path)}" target="_blank" rel="noopener">${esc(s.existing_path)}</a>${s.our_word_count ? ` (${s.our_word_count} mots)` : ''}</span>` : ''}
        ${s.link_page ? `<span>Lien vers : ${esc(s.link_page)}</span>` : ''}${status}
      </div>
      ${s.reason ? `<p class="ocx-p">${esc(s.reason)}</p>` : ''}
      ${s.weakness ? `<p class="ocx-p"><strong>Ce qui manque :</strong> ${esc(s.weakness)}</p>` : ''}
      ${refs.length ? `<details class="ocx-refs"><summary>Articles concurrents (référence seulement, jamais recopiés ni donnés à Marco) : ${refs.length}</summary><ul>${refs.map(r => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener nofollow">${esc(r.title || r.url)}</a> — ${esc(r.domain)}${r.word_count ? `, ${r.word_count} mots` : ''}${r.published_on ? `, ${day(r.published_on)}` : ''}</li>`).join('')}</ul></details>` : ''}
      ${s.status === 'proposé' && s.kind === 'improve' && !/^\/blog\//.test(s.existing_path || '') ? `<div class="ocx-note">Page de service : Marco ne modifie que les articles du blog. Cette amélioration se fait à la main.</div><div class="ocx-actions"><button class="ocx-btn danger" data-act="reject">Ignorer</button></div>` : ''}
      ${s.status === 'proposé' && !(s.kind === 'improve' && !/^\/blog\//.test(s.existing_path || '')) ? `<div class="ocx-actions"><button class="ocx-btn primary" data-act="approve">Approuver (ajouter au plan de Marco)</button><button class="ocx-btn danger" data-act="reject">Rejeter</button></div>` : ''}
    </div>`
  }

  function render() {
    const d = state.data
    if (!d) { root.innerHTML = '<div class="ocx-head"><h2>Suggestions d\'Oscar</h2></div><p class="ocx-sub">Chargement…</p>'; return }
    const head = `<div class="ocx-head"><h2>Suggestions d'Oscar</h2>
      <select id="ocx-show" class="ocx-btn"><option value="proposé">À décider</option><option value="approuvé">Approuvées</option><option value="rejeté">Rejetées</option><option value="all">Toutes</option></select></div>
      <p class="ocx-sub">Oscar lit les blogs de vos concurrents approuvés (pages publiques, robots.txt respecté) et ne garde que les sujets et mots-clés, jamais leurs textes. Chaque sujet approuvé s'ajoute à la fin du plan de Marco, qui écrit un article original (700 à 1 100 mots) avec vos faits et vos prix, vérifiés avant publication.</p>`
    if (d.migrationMissing) { root.innerHTML = head + `<div class="ocx-note">${esc(d.message)}${d.initialFile ? '<br>La première analyse (29/12/2026) est prête : elle sera chargée par un bouton ici une fois la migration exécutée.' : ''}</div>`; return }
    if (d.error) { root.innerHTML = head + `<div class="ocx-note">${esc(d.error)}</div>`; return }
    let html = head
    if (!d.imported && d.initialFile) html += `<div class="ocx-note">La première analyse des blogs concurrents (29/12/2026) n'est pas encore en base. <button class="ocx-btn primary" id="ocx-import">Charger l'analyse</button></div>`
    if ((d.inventory || []).length) {
      html += `<table class="ocx-table"><thead><tr><th>Concurrent</th><th>Articles</th><th>Pages de ville</th><th>31 derniers jours</th><th>Thèmes principaux</th></tr></thead><tbody>${d.inventory.sort((a, b) => b.articles - a.articles).map(c => `<tr><td>${esc(c.name || c.domain)}</td><td>${c.articles}</td><td>${c.city_pages || '—'}</td><td>${c.recent}</td><td>${(c.top_clusters || []).map(x => `${esc(x.cluster)} (${x.n})`).join(', ')}</td></tr>`).join('')}</tbody></table>`
    }
    if (d.lastReport) html += `<p class="ocx-sub">Dernière analyse : ${day(d.lastReport.content?.at || d.lastReport.created_at)} · passage mensuel le 3 de chaque mois.</p>`
    const pick = (list) => (d.suggestions || []).filter(s => s.list === list && (state.show === 'all' || s.status === state.show || (list === 'avantage')))
    const groups = [['manquant', 'Sujets manquants', 'Couverts par des concurrents, absents chez nous'], ['renforcer', 'À renforcer', 'Nous les traitons, mais notre page est plus faible'], ['avantage', 'Nos avantages', 'À garder tels quels']]
    for (const [k, label, sub] of groups) {
      const list = pick(k)
      if (!list.length && k === 'avantage') continue
      html += `<div class="ocx-group">${label} <span class="ocx-sub">— ${sub} (${list.length})</span></div>`
      html += list.length ? list.map(card).join('') : '<p class="ocx-sub">Rien ici.</p>'
    }
    root.innerHTML = html
    const sel = document.getElementById('ocx-show'); if (sel) { sel.value = state.show; sel.onchange = () => { state.show = sel.value; render() } }
    const imp = document.getElementById('ocx-import')
    if (imp) imp.onclick = async () => {
      imp.disabled = true; imp.textContent = 'Chargement…'
      const r = await API('/api/admin/dashboard?resource=oscar-content', { method: 'POST', body: JSON.stringify({ action: 'import' }) }).catch(() => ({ error: 'Erreur réseau' }))
      if (r.error) alert(r.error); else alert(`Analyse chargée : ${r.pages} pages, ${r.suggestions} suggestion(s).${r.skipped?.length ? `\nConcurrents non approuvés, ignorés : ${r.skipped.join(', ')}` : ''}`)
      load()
    }
    root.querySelectorAll('[data-act]').forEach(b => {
      b.onclick = async () => {
        const id = b.closest('[data-id]').dataset.id; const act = b.dataset.act
        if (act === 'reject' && !confirm('Rejeter ce sujet ? Oscar ne le reproposera plus.')) return
        b.disabled = true
        const r = await API('/api/admin/dashboard?resource=oscar-content', { method: 'POST', body: JSON.stringify({ action: act, id }) }).catch(() => ({ error: 'Erreur réseau' }))
        if (r.error) { alert(r.error); b.disabled = false; return }
        if (act === 'approve') alert(`Ajouté au plan de Marco (rang ${r.priority}). Marco le prendra à son tour, dans l'ordre du plan.`)
        load()
      }
    })
  }

  function load() {
    API('/api/admin/dashboard?resource=oscar-content').then(d => { state.data = d || { error: 'Réponse vide' }; render() }).catch(e => { state.data = { error: e.message || 'Erreur réseau' }; render() })
  }
  render()
  const tabBtn = document.querySelector('[data-tab="blog"]')
  let loaded = false
  const once = () => { if (!loaded) { loaded = true; load() } }
  if (tabBtn) tabBtn.addEventListener('click', once)
  if (tab.classList.contains('active')) once()
})()
