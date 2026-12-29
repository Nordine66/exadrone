// « Envoyer un email de test » (onglets Sacha et Paul) : UN email construit
// exactement comme les vrais (adresse d'expédition SACHA_FROM / PROSPECT_FROM,
// pied de page, lien et en-tête de désinscription), envoyé SEULEMENT à
// l'adresse de Nordine, jamais à une cible. Le texte est neutre et marqué TEST :
// aucun fait, prix ou client n'y est affirmé.
// Sert à vérifier le sous-domaine d'envoi : nom d'expéditeur, lien de
// désinscription, arrivée en boîte de réception ou en spam.
const TEST_TO = 'contact@exadrone-enterprise.com'

const TEXT = {
  sacha: { objet: '[TEST Sacha] Vérification de l\'adresse d\'envoi', texte: 'Bonjour,\n\nCeci est un email de test envoyé par Sacha à la demande de Nordine, pour vérifier l\'adresse d\'envoi de la prospection des syndics : nom de l\'expéditeur, lien de désinscription en bas de page, arrivée en boîte de réception ou en spam.\n\nAucune action n\'est attendue.' },
  paul: { objet: '[TEST Paul] Vérification de l\'adresse d\'envoi', texte: 'Bonjour,\n\nCeci est un email de test envoyé par Paul à la demande de Nordine, pour vérifier l\'adresse d\'envoi de la prospection des partenaires : nom de l\'expéditeur, lien de désinscription en bas de page, arrivée en boîte de réception ou en spam.\n\nAucune action n\'est attendue.' }
}

async function sendTestEmail(agent) {
  if (!TEXT[agent]) throw new Error('agent inconnu')
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY absente')
  const mail = require(`./${agent}/mail`)
  const { fromAddress, replyTo } = require(`./${agent}/config`)
  const envName = agent === 'sacha' ? 'SACHA_FROM' : 'PROSPECT_FROM'
  if (!String(process.env[envName] || '').trim()) throw new Error(`${envName} n'est pas réglé dans Vercel : le test enverrait depuis l'adresse principale, pas depuis le sous-domaine.`)
  const m = mail.compose({ to: TEST_TO, ...TEXT[agent] })
  const rt = replyTo()
  const { Resend } = require('resend')
  const { data, error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: fromAddress(), to: TEST_TO, subject: m.subject, html: m.html, text: m.text, headers: m.headers,
    ...(rt && !fromAddress().includes(rt) ? { reply_to: rt } : {})
  })
  if (error) throw new Error(error.message || 'Resend error')
  return { ok: true, to: TEST_TO, from: fromAddress(), resend_id: data?.id || null, unsubscribe: m.unsubscribe, message: `Email de test envoyé à ${TEST_TO} depuis « ${fromAddress()} ». Regardez s'il arrive en boîte de réception ou en spam, et vérifiez que le lien « se désinscrire » est bien en bas (ne cliquez pas : il désinscrirait ${TEST_TO}).` }
}

module.exports = { sendTestEmail, TEST_TO }
