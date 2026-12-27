// Avatars animés des agents (test Partie 5).
// Portraits 3D : /admin/avatars/<slug>.webp (+ <slug>-blink.webp, yeux fermés).
// Tant qu'un portrait manque, l'icône actuelle reste affichée, avec les mêmes animations d'état.
// États : idle (respiration, clignement, léger mouvement de tête), working, error, paused.
;(function () {
  const PORTRAITS = ['victoria', 'oscar', 'marco', 'alice', 'chloe', 'hugo', 'margaux', 'sacha', 'max', 'paul', 'rose']
  const LOOP_VIDEO = {} // version CSS retenue le 27/12/2026 (pas de boucle vidéo)
  const STATE_LABEL = { idle: 'Au repos', working: 'Au travail', error: 'Erreur', paused: 'En pause' }

  const css = `
  .av3d{position:relative;isolation:isolate;width:100%;height:100%;border-radius:inherit;display:flex;align-items:center;justify-content:center;transform-origin:50% 90%}
  .av3d-head{position:absolute;inset:0;border-radius:inherit;overflow:hidden;transform-origin:50% 85%}
  .av3d-head img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block}
  .av3d-head img.av3d-blink{opacity:0}
  .av3d.blinking .av3d-head img.av3d-blink{opacity:1}
  .av3d-fallback{display:none;align-items:center;justify-content:center}
  .av3d.av3d-missing .av3d-head{display:none}
  .av3d.av3d-missing .av3d-fallback{display:flex}
  .av3d.av3d-missing.blinking .av3d-fallback{transform:scaleY(.92)}
  /* idle : respiration + tête */
  .av3d.st-idle{animation:av3d-breathe 4.2s ease-in-out infinite}
  .av3d.st-idle .av3d-head,.av3d.st-idle .av3d-fallback{animation:av3d-sway 7.5s ease-in-out infinite}
  /* working : respiration plus rapide, anneau qui tourne */
  .av3d.st-working{animation:av3d-breathe 2.2s ease-in-out infinite}
  .av3d.st-working .av3d-head,.av3d.st-working .av3d-fallback{animation:av3d-nod 1.6s ease-in-out infinite}
  .av3d.st-working::before{content:'';position:absolute;inset:-4px;border-radius:inherit;padding:2px;background:conic-gradient(from var(--av3d-a),transparent 0 55%,#34d399 80%,transparent 100%);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;animation:av3d-spin 1.4s linear infinite;z-index:2;pointer-events:none}
  /* error : anneau rouge + secousse */
  .av3d.st-error{animation:av3d-shake 3s ease-in-out infinite}
  .av3d.st-error::before{content:'';position:absolute;inset:-3px;border-radius:inherit;box-shadow:0 0 0 2px #f87171,0 0 14px rgba(248,113,113,.6);z-index:1;pointer-events:none}
  .av3d.st-error .av3d-head{filter:saturate(.6)}
  /* paused : immobile, gris, yeux fermés */
  .av3d.st-paused,:has(> .av3d.st-paused){filter:grayscale(.9);opacity:.72}
  .av3d.st-paused .av3d-head img.av3d-blink{opacity:1}
  @keyframes av3d-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.025,1.035)}}
  @keyframes av3d-sway{0%,100%{transform:rotate(0) translateX(0)}25%{transform:rotate(-1.6deg) translateX(-1px)}70%{transform:rotate(1.3deg) translateX(1px)}}
  @keyframes av3d-nod{0%,100%{transform:translateY(0)}50%{transform:translateY(1.5px) rotate(.6deg)}}
  @property --av3d-a{syntax:'<angle>';inherits:false;initial-value:0deg}
  @keyframes av3d-spin{to{--av3d-a:360deg}}
  @keyframes av3d-shake{0%,88%,100%{transform:translateX(0)}90%{transform:translateX(-2px)}93%{transform:translateX(2px)}96%{transform:translateX(-1px)}}
  @media (prefers-reduced-motion:reduce){.av3d,.av3d *,.av3d::before{animation:none!important}}
  .agent-avatar.has-portrait{width:64px;height:64px;border-radius:18px}
  .health-av{display:inline-block;width:26px;height:26px;border-radius:8px;vertical-align:middle;margin-right:8px;background:var(--surface2,#1e293b)}
  .health-av .av3d-fallback svg{width:14px;height:14px}
  .av-lab{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin-top:12px}
  .av-lab figure{margin:0;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:14px;text-align:center}
  .av-lab .av-box{width:96px;height:96px;border-radius:24px;margin:6px auto 10px;color:#fff}
  .av-lab .av-box svg{width:38px;height:38px}
  .av-lab video{width:96px;height:96px;border-radius:24px;object-fit:cover;display:block;margin:6px auto 10px}
  .av-lab figcaption{font-size:.76rem;color:var(--muted)}`
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

  // État affiché à partir du statut de l'agent et de son dernier passage (table agent_health).
  function stateOf(agent, health, settings) {
    if (!agent || agent.status !== 'active' || settings?.paused_all) return 'paused'
    if (health?.last_error_at && (!health.last_success_at || health.last_error_at > health.last_success_at)) return 'error'
    if (health?.last_success_at && Date.now() - new Date(health.last_success_at).getTime() < 15 * 60 * 1000) return 'working'
    return 'idle'
  }

  function html(slug, state, fallback) {
    const s = STATE_LABEL[state] ? state : 'idle'
    const portrait = PORTRAITS.includes(slug)
    const head = portrait
      ? `<div class="av3d-head"><img class="av3d-open" src="/admin/avatars/${esc(slug)}.webp" alt="" onerror="this.closest('.av3d').classList.add('av3d-missing')"><img class="av3d-blink" src="/admin/avatars/${esc(slug)}-blink.webp" alt="" onerror="this.remove()"></div>`
      : ''
    return `<div class="av3d st-${s}${portrait ? '' : ' av3d-missing'}" data-slug="${esc(slug)}" title="${esc(STATE_LABEL[s])}">${head}<span class="av3d-fallback">${fallback || ''}</span></div>`
  }

  // Clignement : chaque avatar cligne toutes les 3 à 6 s, à un moment différent.
  setInterval(() => {
    const now = Date.now()
    document.querySelectorAll('.av3d:not(.av3d-missing) img.av3d-open').forEach((img) => { if (img.complete && !img.naturalWidth) img.closest('.av3d').classList.add('av3d-missing') })
    document.querySelectorAll('.av3d:not(.st-paused)').forEach((el) => {
      const next = Number(el.dataset.nextBlink || 0)
      if (!next) { el.dataset.nextBlink = now + 1000 + Math.random() * 4000; return }
      if (now < next) return
      el.classList.add('blinking')
      setTimeout(() => el.classList.remove('blinking'), 140)
      el.dataset.nextBlink = now + 3000 + Math.random() * 3000
    })
  }, 200)

  async function weight(url) {
    try {
      const r = await fetch(url, { method: 'HEAD', cache: 'no-store' })
      if (!r.ok) return null
      const n = Number(r.headers.get('content-length') || 0)
      return n ? `${Math.max(1, Math.round(n / 1024))} Ko` : '?'
    } catch { return null }
  }

  // Panneau de comparaison : animation CSS (4 états) contre boucle vidéo.
  async function renderLab(el, fallbackFor) {
    if (!el) return
    const slug = 'victoria'
    const cells = Object.keys(STATE_LABEL).map((st) => `<figure><div class="av-box" style="background:${fallbackFor.bg(slug)}">${html(slug, st, fallbackFor.icon(slug))}</div><figcaption>CSS · ${STATE_LABEL[st]}</figcaption></figure>`).join('')
    el.innerHTML = `<div class="av-lab">${cells}<figure id="av-lab-video"><div class="av-box" style="background:var(--surface2,#1e293b);display:flex;align-items:center;justify-content:center;font-size:.72rem;color:var(--muted)">vidéo pas encore générée</div><figcaption>Boucle vidéo</figcaption></figure></div><div id="av-lab-weights" style="margin-top:10px;font-size:.8rem;color:var(--muted)"></div>`
    const [img, blink, vid] = await Promise.all([weight(`/admin/avatars/${slug}.webp`), weight(`/admin/avatars/${slug}-blink.webp`), weight(LOOP_VIDEO[slug])])
    if (vid) document.getElementById('av-lab-video').innerHTML = `<video src="${LOOP_VIDEO[slug]}" autoplay muted loop playsinline></video><figcaption>Boucle vidéo · ${vid}</figcaption>`
    document.getElementById('av-lab-weights').textContent = img
      ? `Poids — CSS : 2 images ${img} + ${blink || '?'} (un seul état animé par le code, 4 états possibles) · Vidéo : ${vid || 'non générée'} (un seul état, en boucle).`
      : 'Portraits pas encore générés : les animations tournent sur l\'icône provisoire. Ils apparaîtront ici dès que les fichiers seront ajoutés.'
  }

  window.AgentAvatar = { html, stateOf, renderLab, PORTRAITS, STATE_LABEL }
})()
