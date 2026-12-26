// Email à Nordine quand un brouillon de Marco passe tous les contrôles
// (décision du 19/12/2026) : un paragraphe de résumé, rédigé par le code à
// partir des contrôles (aucun appel IA, donc rien d'inventé), et le lien vers
// l'admin, où il approuve en un clic. Avec MARCO_AUTOPUBLISH, le lien en ligne.
// Le lien de l'email ouvre l'admin : il ne publie jamais à lui seul (les
// filtres anti-spam ouvrent les liens des emails pour les analyser).
const { Resend } = require('resend')

const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function siteBase() {
  if (process.env.VERCEL_ENV === 'production' || !process.env.VERCEL_URL) return 'https://exadrone-enterprise.com'
  return `https://${process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL}`
}

function summary(d) {
  const list = d.fact_check?.affirmations || []
  const sources = d.sources || []
  const official = sources.filter(s => s.officielle).length
  const af = d.auto_fix
  const changes = (af?.historique || []).flatMap(h => h.changements || [])
  const what = d.kind === 'amelioration' ? `amélioration de /blog/${d.existing_slug}` : 'nouvel article'
  const parts = [
    `« ${d.draft_title} » (${what}) a passé tous les contrôles.`,
    `Mot-clé : « ${d.target_keyword || d.topic} », lien vers ${d.service_page}.`,
    `${list.length} affirmation(s) vérifiée(s), aucune non étayée ; ${sources.length} source(s) dont ${official} officielle(s) ; aucun doublon ; prix conformes à la grille.`,
    af && af.tentatives ? `Marco a fait ${af.tentatives} correction(s) automatique(s) (${changes.length} modification(s)${changes.length ? ', par exemple : ' + changes.slice(0, 2).map(c => `« ${String(c.avant).slice(0, 70)} » → ${c.apres ? `« ${String(c.apres).slice(0, 70)} »` : 'supprimé'}`).join(' ; ') : ''}).` : 'Aucune correction automatique n\'a été nécessaire.'
  ]
  return parts.join(' ')
}

async function draftReady({ draft, url = null, autoError = null, autopublish = false }) {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFICATION_EMAIL) throw new Error('RESEND_API_KEY ou NOTIFICATION_EMAIL manquant')
  const preview = process.env.VERCEL_ENV !== 'production'
  const admin = `${siteBase()}/admin/#blog`
  const text = summary(draft)
  const subject = `${preview ? '[APERÇU] ' : ''}${url ? 'Marco a publié' : 'Prêt à publier'} : ${draft.draft_title}`
  const action = url
    ? `<p>Publication automatique (MARCO_AUTOPUBLISH activé) : <a href="${esc(url)}">${esc(url)}</a>${/\.html$/.test(url) ? ' — en ligne après le déploiement Vercel, environ 1 minute.' : ''} Pour revenir en arrière : bouton « Dépublier » dans l'admin.</p>`
    : `<p>${autoError ? `La publication automatique a échoué : ${esc(autoError)}. ` : ''}Pour publier : ouvrez l'admin, onglet Blog, puis « ✓ Approuver et publier » (un clic).</p>`
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:620px">
<p>${esc(text)}</p>
${action}
<p><a href="${esc(admin)}" style="display:inline-block;background:#1f6feb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Ouvrir l'admin (onglet Blog)</a></p>
${preview ? '<p style="color:#666;font-size:13px">Email envoyé depuis un aperçu Vercel : la publication n\'y est pas possible, elle se fait depuis le site en production.</p>' : ''}
</div>`
  const resend = new Resend(process.env.RESEND_API_KEY)
  const { error } = await resend.emails.send({
    from: 'Marco - Exadrone Enterprise <contact@exadrone-enterprise.com>',
    to: process.env.NOTIFICATION_EMAIL,
    subject, html,
    text: `${text}\n\n${url ? `En ligne : ${url}` : 'Pour publier : admin, onglet Blog, « Approuver et publier ».'}\n${admin}`
  })
  if (error) throw new Error(error.message || 'envoi refusé')
  return { autopublish }
}

// ── Publication hebdomadaire (lib/marco/weekly.js) ───────────────────────────
// Emails construits par le code à partir des contrôles : rien d'inventé.
const wrap = (inner) => `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;color:#111;max-width:620px">${inner}</div>`
const plain = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const adminLink = (d) => `${siteBase()}/admin/#blog${d && d.id ? `/draft-${d.id}` : ''}`

// Résumé en 3 lignes : ce que dit l'article (sa meta description), ce qui a été
// vérifié, et les sources.
function threeLines(d) {
  const list = d.fact_check?.affirmations || []
  const sources = d.sources || []
  return [
    plain(d.draft_meta) || plain(d.draft_title),
    `${d.kind === 'amelioration' ? `Amélioration de /blog/${d.existing_slug}` : 'Nouvel article'} · ${list.length} affirmation(s) vérifiée(s), aucune non étayée · prix conformes à la grille · aucun doublon${d.auto_fix?.tentatives ? ` · ${d.auto_fix.tentatives} correction(s) automatique(s)` : ''}.`,
    `${sources.length} source(s) dont ${sources.filter(s => s.officielle).length} officielle(s) ; lien vers ${d.service_page}.`
  ]
}

function weeklyPublishedEmail({ draft, url }) {
  const preview = process.env.VERCEL_ENV !== 'production'
  const lines = threeLines(draft)
  const admin = adminLink(draft)
  return {
    subject: `${preview ? '[APERÇU] ' : ''}Nouvel article publié : ${draft.draft_title}`,
    html: wrap(`<p><a href="${esc(url)}">${esc(url)}</a>${/\.html$/.test(url) ? ' (en ligne environ 1 minute après le déploiement Vercel)' : ''}</p>
<p>${lines.map(esc).join('<br>')}</p>
<p>Mot-clé visé : « ${esc(draft.target_keyword || draft.topic)} »</p>
<p>Pour le retirer : <a href="${esc(admin)}">admin, onglet Blog, bouton « Dépublier »</a> (un clic, puis confirmation).</p>
<p style="font-size:12px;color:#64748b">Publication automatique du lundi (MARCO_AUTOPUBLISH). Un article par semaine au plus.</p>`),
    text: `${url}\n\n${lines.join('\n')}\n\nMot-clé visé : « ${draft.target_keyword || draft.topic} »\nDépublier : ${admin}`
  }
}

function weeklyBlockedEmail({ draft, reason }) {
  const preview = process.env.VERCEL_ENV !== 'production'
  const admin = adminLink(draft)
  const title = draft ? (draft.draft_title || draft.topic) : 'aucun article'
  return {
    subject: `${preview ? '[APERÇU] ' : ''}Article bloqué : ${title}`,
    html: wrap(`<p>Marco n'a pas publié cette semaine : ${esc(reason)}</p>
<p>Rien n'a été mis en ligne. <a href="${esc(admin)}">Ouvrir l'onglet Blog</a> pour corriger, réécrire ou rejeter le brouillon.</p>`),
    text: `Marco n'a pas publié cette semaine : ${reason}\n\nRien n'a été mis en ligne. ${admin}`
  }
}

function planFinishedEmail(status) {
  const admin = adminLink(null)
  return {
    subject: 'Marco : plan de sujets terminé',
    html: wrap(`<p>Les ${status.plan_total} sujets du plan SEO ont été traités : Marco ne prépare pas d'article cette semaine et n'invente aucun sujet.</p>
<p>Dernier article publié : ${status.last_published ? `« ${esc(status.last_published.title)} » le ${new Date(status.last_published.at).toLocaleDateString('fr-FR')}` : 'aucun'}.</p>
<p>Pour continuer, ajoutez des sujets au plan (blog_topics, avec une priorité) : <a href="${esc(admin)}">onglet Blog</a>.</p>`),
    text: `Plan de sujets terminé (${status.plan_total} sujets). Aucun sujet inventé. Ajoutez des sujets au plan pour continuer. ${admin}`
  }
}

// Envoi (Resend) à Nordine seulement.
async function sendToNordine({ subject, html, text }) {
  if (!process.env.RESEND_API_KEY || !process.env.NOTIFICATION_EMAIL) throw new Error('RESEND_API_KEY ou NOTIFICATION_EMAIL manquant')
  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: 'Marco - Exadrone Enterprise <contact@exadrone-enterprise.com>', to: process.env.NOTIFICATION_EMAIL, subject, html, text })
  if (error) throw new Error(error.message || 'envoi refusé')
}

module.exports = { draftReady, summary, weeklyPublishedEmail, weeklyBlockedEmail, planFinishedEmail, sendToNordine, threeLines }
