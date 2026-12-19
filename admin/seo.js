// Onglet « SEO » (décision du 18/12/2026) : import des exports CSV de Search
// Console, requêtes de marque / hors marque, pages de service, requêtes
// locales, position moyenne, demandes de devis et clics téléphone, comparés à
// la référence du 13/12/2026. Serveur : api/admin/dashboard.js resource=seo,
// calculs dans lib/seo/stats.js. Dépend de API(), esc(), fmtDate().
(function () {
  const root = document.getElementById('tab-seo')
  if (!root) return
  const state = { loaded: false }
  const css = document.createElement('style')
  css.textContent = `
    .seo-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-bottom:18px}
    .seo-kpi{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px}
    .seo-kpi .l{font-size:.76rem;color:var(--muted)}
    .seo-kpi .v{font-family:var(--font);font-size:1.35rem;font-weight:700;margin-top:4px}
    .seo-kpi .b{font-size:.74rem;color:var(--muted);margin-top:4px}
    .seo-up{color:var(--green)}.seo-down{color:var(--red)}
    .seo-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:16px}
    .seo-card h3{font-family:var(--font);font-size:.95rem;margin:0 0 10px;font-weight:700}
    .seo-t{width:100%;border-collapse:collapse;font-size:.8rem}
    .seo-t th,.seo-t td{padding:6px 8px;border-bottom:1px solid var(--border);text-align:left}
    .seo-t th{color:var(--muted);font-weight:500}
    .seo-t td.n{text-align:right;font-variant-numeric:tabular-nums}
    .seo-form{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
    .seo-form input[type=text]{background:var(--surface2);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:.8rem;min-width:220px}
    .seo-note{font-size:.78rem;color:var(--muted);margin-top:8px;line-height:1.5}
    .seo-warn{background:rgba(248,113,113,.08);border:1px solid rgba(248,113,113,.25);color:var(--red);border-radius:8px;padding:8px 10px;font-size:.8rem;margin-bottom:14px}
  `
  document.head.appendChild(css)

  const n = (v) => v == null ? '—' : Number(v).toLocaleString('fr-FR')
  // City-page rule: alert only, never create a page (plan SEO, étape 3.3).
  const cityCard = (cities) => {
    const alerts = cities.filter(c => c.alert)
    const rows = cities.slice(0, 12).map(c => `<tr><td>${esc(c.city)}${c.alert ? ' <strong style="color:var(--red)">⚠ seuil atteint</strong>' : ''}${c.page ? ` <span style="color:var(--muted)">(page existante ${esc(c.page)})</span>` : ''}</td><td class="n">${n(c.impressions)}</td><td>${c.queries.map(x => esc(x.cle)).join(' · ')}</td></tr>`).join('')
    return `<div class="seo-card"><h3>Villes : règle des 50 impressions</h3>
      ${alerts.length ? `<p style="margin:0 0 8px"><strong>${alerts.length} ville(s) ont atteint le seuil :</strong> ${alerts.map(a => esc(a.city)).join(', ')}. Décidez s'il faut une page : rien n'est créé automatiquement.</p>` : '<p style="margin:0 0 8px">Aucune ville sans page n\'a atteint 50 impressions.</p>'}
      ${rows ? `<table class="seo-t"><tr><th>Ville</th><th class="n">Impressions</th><th>Requêtes</th></tr>${rows}</table>` : ''}
      <div class="seo-note" style="margin-top:8px">Règle : 50 impressions sur 3 mois pour les requêtes qui contiennent la ville. Exportez « 3 derniers mois » dans Search Console.</div></div>`
  }
  const pos = (v) => v == null ? '—' : Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 1 })
  // Position: lower is better
  const delta = (now, before, lowerIsBetter = false) => {
    if (now == null || before == null) return ''
    const d = Math.round((now - before) * 10) / 10
    if (!d) return ' (=)'
    const good = lowerIsBetter ? d < 0 : d > 0
    return ` <span class="${good ? 'seo-up' : 'seo-down'}">(${d > 0 ? '+' : ''}${pos(d)})</span>`
  }
  const kpi = (label, value, base) => `<div class="seo-kpi"><div class="l">${label}</div><div class="v">${value}</div>${base ? `<div class="b">${base}</div>` : ''}</div>`

  function render(r) {
    const B = r.baseline
    const q = r.queries
    const p = r.pages
    const c = r.conversions
    root.innerHTML = `
      ${r.migrationMissing ? `<div class="seo-warn">${esc(r.message)}</div>` : ''}
      <div class="seo-card"><h3>Importer un export Search Console</h3>
        <div class="seo-form">
          <input type="file" id="seo-file" accept=".csv,text/csv">
          <input type="text" id="seo-period" placeholder="Période (ex. 3 mois au 15/03/2027)">
          <button class="btn-primary" id="seo-import">Importer</button>
          <span class="mw-status" id="seo-status"></span>
        </div>
        <div class="seo-note">Dans Search Console : Performances → Exporter → CSV, puis importez « Requêtes.csv » et « Pages.csv » (un fichier à la fois, le type est reconnu automatiquement). La requête « travauxpilot » est ignorée partout (ce n'est pas une recherche de client).</div>
        ${(r.imports || []).length ? `<table class="seo-t" style="margin-top:10px"><tr><th>Importé le</th><th>Type</th><th>Période</th><th>Fichier</th><th class="n">Lignes</th></tr>
          ${r.imports.map(i => `<tr><td>${fmtDate(i.imported_at)}</td><td>${i.kind === 'requetes' ? 'Requêtes' : 'Pages'}</td><td>${esc(i.period_label || '—')}</td><td>${esc(i.file_name || '—')}</td><td class="n">${n(i.row_count)}</td></tr>`).join('')}</table>` : ''}
      </div>

      <h3 style="font-family:var(--font);font-size:1rem;margin:0 0 10px">Ce qui compte : les demandes</h3>
      <div class="seo-grid">
        ${kpi('Demandes de devis (30 jours)', n(c.quotes30d), c.quotesBySource30d.map(([s, k]) => `${esc(s)} : ${k}`).join(' · ') || 'aucune')}
        ${kpi(`Demandes depuis le ${new Date(B.date).toLocaleDateString('fr-FR')}`, n(c.quotesSinceBaseline), 'formulaires, devis instantané, Victoria')}
        ${kpi('Clics sur le téléphone (30 jours)', n(c.phoneClicks30d), c.phoneClicksByPage30d.slice(0, 4).map(([pg, k]) => `${esc(pg)} : ${k}`).join(' · ') || 'aucun')}
        ${kpi('Devis par page (30 jours, avec consentement)', n(c.quoteEvents30d || 0), (c.quotesByPage30d || []).slice(0, 4).map(([pg, k]) => `${esc(pg)} : ${k}`).join(' · ') || 'aucun')}
        ${kpi("Devis par page d'entrée de la visite", n(c.quoteEvents30d || 0), (c.quotesByEntryPage30d || []).slice(0, 4).map(([pg, k]) => `${esc(pg)} : ${k}`).join(' · ') || 'aucun')}
      </div>
      <div class="seo-note" style="margin:-8px 0 18px">${esc(c.consentNote)}</div>

      <h3 style="font-family:var(--font);font-size:1rem;margin:0 0 10px">Requêtes Google ${q ? `<span style="font-weight:400;color:var(--muted);font-size:.8rem">— ${esc(q.period_label || 'export du ' + fmtDate(q.imported_at))}</span>` : ''}</h3>
      ${q ? `<div class="seo-grid">
        ${kpi('Hors marque : impressions', n(q.nonBrand.impressions) + delta(q.nonBrand.impressions, B.nonBrand.impressions), `référence ${n(B.nonBrand.impressions)} — ${n(q.nonBrand.count)} requêtes (réf. ${B.nonBrand.queries})`)}
        ${kpi('Hors marque : clics', n(q.nonBrand.clicks) + delta(q.nonBrand.clicks, B.nonBrand.clicks), `référence ${n(B.nonBrand.clicks)}`)}
        ${kpi('Hors marque : position moyenne', pos(q.nonBrand.position) + delta(q.nonBrand.position, B.nonBrand.position, true), `référence ${pos(B.nonBrand.position)} (plus bas = mieux)`)}
        ${kpi('Marque « exadrone »', `${n(q.brand.impressions)} impr. · pos. ${pos(q.brand.position)}`, `référence ${n(B.brand.impressions)} impr. · pos. ${pos(B.brand.position)}`)}
        ${kpi('Requêtes de prix : position', pos(q.price.position) + delta(q.price.position, B.pricePosition, true), `référence ${pos(B.pricePosition)} — ${n(q.price.count)} requêtes`)}
        ${kpi('Requêtes locales (Perpignan, 66, Paris, IDF)', `${n(q.local.count)} · ${n(q.local.impressions)} impr.`, `référence : ${B.localQueries} requête visible`)}
      </div>
      <div class="seo-note" style="margin:-8px 0 12px">${esc(B.nonBrand.note)}</div>
      <div class="seo-card"><h3>Principales requêtes hors marque</h3>${table(q.nonBrand.top)}</div>
      ${q.local.top.length ? `<div class="seo-card"><h3>Requêtes locales</h3>${table(q.local.top)}</div>` : ''}
      ${cityCard(q.cities || [])}`
      : '<div class="seo-note" style="margin-bottom:18px">Aucun export « Requêtes » importé.</div>'}

      <h3 style="font-family:var(--font);font-size:1rem;margin:0 0 10px">Pages qui vendent ${p ? `<span style="font-weight:400;color:var(--muted);font-size:.8rem">— ${esc(p.period_label || 'export du ' + fmtDate(p.imported_at))}</span>` : ''}</h3>
      ${p ? `<div class="seo-card"><table class="seo-t"><tr><th>Page</th><th class="n">Impressions</th><th class="n">Clics</th><th class="n">Position</th><th class="n">Référence 13/12</th></tr>
        ${p.services.map(s => `<tr><td>${esc(s.label)} <span style="color:var(--muted)">${esc(s.path)}</span></td><td class="n">${n(s.impressions)}</td><td class="n">${n(s.clicks)}</td><td class="n">${pos(s.position)}${delta(s.position, s.baseline?.position, true)}</td><td class="n">${s.baseline ? `${n(s.baseline.impressions)} impr. · pos. ${pos(s.baseline.position)}` : '—'}</td></tr>`).join('')}
        </table></div>
        <div class="seo-card"><h3>Articles les plus vus</h3><table class="seo-t"><tr><th>Article</th><th class="n">Impressions</th><th class="n">Clics</th><th class="n">Position</th><th class="n">Référence 13/12</th></tr>
        ${p.blog.map(s => `<tr><td>${esc(s.path)}</td><td class="n">${n(s.impressions)}</td><td class="n">${n(s.clicks)}</td><td class="n">${pos(s.position)}</td><td class="n">${s.baseline ? `${n(s.baseline.impressions)} impr. · pos. ${pos(s.baseline.position)}` : '—'}</td></tr>`).join('')}
        </table></div>
        <div class="seo-note">Total : ${n(p.total.clicks)} clics (référence ${B.totalClicks}), dont page d'accueil ${n(p.homepage.clicks)} (référence ${B.homepageClicks}).</div>`
      : '<div class="seo-note">Aucun export « Pages » importé.</div>'}`
    document.getElementById('seo-import').onclick = doImport
  }

  function table(rows) {
    if (!rows.length) return '<div class="seo-note">—</div>'
    return `<table class="seo-t"><tr><th>Requête</th><th class="n">Impressions</th><th class="n">Clics</th><th class="n">Position</th></tr>
      ${rows.map(r => `<tr><td>${esc(r.cle)}</td><td class="n">${n(r.impressions)}</td><td class="n">${n(r.clics)}</td><td class="n">${pos(r.position)}</td></tr>`).join('')}</table>`
  }

  function doImport() {
    const file = document.getElementById('seo-file').files[0]
    const status = document.getElementById('seo-status')
    if (!file) { status.textContent = 'Choisissez un fichier CSV'; return }
    if (file.size > 2_000_000) { status.textContent = 'Fichier trop volumineux (2 Mo maximum)'; return }
    const reader = new FileReader()
    reader.onload = async () => {
      status.textContent = 'Import…'
      const r = await API('/api/admin/dashboard?resource=seo', { method: 'POST', body: JSON.stringify({ csv: reader.result, file_name: file.name, period_label: document.getElementById('seo-period').value }) }).catch(() => ({ error: 'Erreur réseau' }))
      if (r.error || r.migrationMissing) { status.textContent = r.error || r.message; return }
      status.textContent = `${r.imported.row_count} lignes importées (${r.imported.kind === 'requetes' ? 'requêtes' : 'pages'})`
      load()
    }
    reader.readAsText(file, 'utf-8')
  }

  function load() {
    API('/api/admin/dashboard?resource=seo').then(r => {
      if (r.error) { root.innerHTML = `<div class="seo-warn">${esc(r.error)}</div>`; return }
      render(r)
    }).catch(() => { root.innerHTML = '<div class="seo-warn">Erreur réseau</div>' })
  }

  window.SeoTab = { open() { if (!state.loaded) { state.loaded = true; root.innerHTML = '<div class="empty-state"><span class="spinner"></span></div>'; load() } } }
})()
