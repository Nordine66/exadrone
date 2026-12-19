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

module.exports = { draftReady, summary }
