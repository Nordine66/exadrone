// Paul — deliverability (PROSPECT_FROM): DNS of the sending domain (SPF, DKIM, DMARC, return
// path used by Resend) and the advice on a separate sending subdomain.
const dns = require('dns').promises
const { fromAddress } = require('./config')

const txt = async (name) => { try { return (await dns.resolveTxt(name)).map(r => r.join('')) } catch { return [] } }
const mx = async (name) => { try { return (await dns.resolveMx(name)).map(r => r.exchange.toLowerCase()) } catch { return [] } }

async function dnsCheck(domain = String(fromAddress()).match(/@([^>\s]+)/)?.[1] || 'exadrone-enterprise.com') {
  const root = await txt(domain)
  const spf = root.find(r => /^v=spf1/i.test(r)) || null
  const dmarc = (await txt(`_dmarc.${domain}`)).find(r => /^v=DMARC1/i.test(r)) || null
  const dkim = (await txt(`resend._domainkey.${domain}`)).find(r => /p=/.test(r)) || null
  const returnPathSpf = (await txt(`send.${domain}`)).find(r => /^v=spf1/i.test(r)) || null
  const returnPathMx = await mx(`send.${domain}`)
  const inboundMx = await mx(domain)
  const policy = dmarc ? (dmarc.match(/p=(\w+)/i)?.[1] || '').toLowerCase() : null
  const checks = [
    { key: 'dkim', label: 'DKIM (signature Resend, resend._domainkey)', ok: !!dkim, detail: dkim ? 'clé publiée' : 'absente : les emails ne seraient pas signés' },
    { key: 'spf_return', label: 'SPF du domaine de retour (send.' + domain + ')', ok: !!returnPathSpf && /amazonses|resend/i.test(returnPathSpf), detail: returnPathSpf || 'absent' },
    { key: 'mx_return', label: 'MX du domaine de retour (rebonds)', ok: returnPathMx.some(m => /amazonses|resend/.test(m)), detail: returnPathMx.join(', ') || 'absent' },
    { key: 'spf_root', label: 'SPF du domaine principal', ok: !!spf, detail: spf || 'absent' },
    { key: 'dmarc', label: 'DMARC', ok: !!dmarc, detail: dmarc ? `politique « ${policy} »${policy === 'none' ? ' (observation seulement : suffisant pour commencer, à durcir en « quarantine » après quelques semaines sans problème)' : ''}` : 'absent : à créer avant tout envoi' }
  ]
  const replies = inboundMx.some(m => /resend|amazonses|inbound/.test(m)) ? 'resend' : inboundMx.some(m => /improvmx/.test(m)) ? 'improvmx' : (inboundMx[0] || 'aucun')
  const advice = [
    'Sous-domaine d\'envoi conseillé : la prospection à froid (Paul, Sacha, et Chloé si elle reprend) devrait partir d\'un sous-domaine dédié, par exemple prospection.' + domain + ', ajouté et vérifié dans Resend (ses propres DKIM/SPF). Ainsi, une éventuelle baisse de réputation ne touche pas les emails de devis et de contact envoyés depuis ' + domain + '. Puis régler PROSPECT_FROM sur cette adresse (tant qu\'elle n\'est pas réglée, Paul n\'envoie rien aux partenaires).',
    replies === 'improvmx'
      ? 'Réponses : le MX de ' + domain + ' pointe vers ImprovMX (transfert vers votre boîte). Les réponses vous arrivent bien, mais Paul ne les voit pas automatiquement : utilisez le bouton « A répondu » dans l\'onglet Paul (le contact passe alors dans le pipeline et la relance est annulée). Pour l\'automatique, il faudrait une adresse de réponse sur un sous-domaine dont le MX pointe vers Resend (réception), puis régler PROSPECT_REPLY_TO.'
      : replies === 'resend' ? 'Réponses : reçues par Resend, Paul les traite automatiquement.' : 'Réponses : aucun MX trouvé, les réponses risquent d\'être perdues.'
  ]
  return { domain, checked_at: new Date().toISOString(), ok: checks.filter(c => ['dkim', 'spf_return', 'dmarc'].includes(c.key)).every(c => c.ok), checks, replies, advice }
}

module.exports = { dnsCheck }
