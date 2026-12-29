// Paul — deliverability (PROSPECT_FROM): DNS of the sending domain (SPF, DKIM, DMARC, return
// path used by Resend) and the advice on a separate sending subdomain.
const dns = require('dns').promises
const { fromAddress, replyTo } = require('./config')

const txt = async (name) => { try { return (await dns.resolveTxt(name)).map(r => r.join('')) } catch { return [] } }
const mx = async (name) => { try { return (await dns.resolveMx(name)).map(r => r.exchange.toLowerCase()) } catch { return [] } }

async function dnsCheck(domain = String(fromAddress()).match(/@([^>\s]+)/)?.[1] || 'exadrone-enterprise.com') {
  const root = await txt(domain)
  const spf = root.find(r => /^v=spf1/i.test(r)) || null
  // DMARC: a subdomain without its own record inherits the one of the main domain (RFC 7489).
  const parent = domain.split('.').slice(-2).join('.')
  const ownDmarc = (await txt(`_dmarc.${domain}`)).find(r => /^v=DMARC1/i.test(r)) || null
  const parentDmarc = !ownDmarc && parent !== domain ? (await txt(`_dmarc.${parent}`)).find(r => /^v=DMARC1/i.test(r)) || null : null
  const dmarc = ownDmarc || parentDmarc
  const dkim = (await txt(`resend._domainkey.${domain}`)).find(r => /p=/.test(r)) || null
  const returnPathSpf = (await txt(`send.${domain}`)).find(r => /^v=spf1/i.test(r)) || null
  const returnPathMx = await mx(`send.${domain}`)
  // Replies go to the Reply-To address (contact@ by default), not to the sending subdomain.
  const replyDomain = String(replyTo() || '').match(/@([^>\s]+)/)?.[1] || domain
  const inboundMx = await mx(replyDomain)
  const policy = dmarc ? (dmarc.match(/p=(\w+)/i)?.[1] || '').toLowerCase() : null
  const checks = [
    { key: 'dkim', label: 'DKIM (signature Resend, resend._domainkey)', ok: !!dkim, detail: dkim ? 'clé publiée' : 'absente : les emails ne seraient pas signés' },
    { key: 'spf_return', label: 'SPF du domaine de retour (send.' + domain + ')', ok: !!returnPathSpf && /amazonses|resend|rmta\.net/i.test(returnPathSpf), detail: returnPathSpf || 'absent' },
    { key: 'mx_return', label: 'MX du domaine de retour (rebonds)', ok: returnPathMx.some(m => /amazonses|resend|rmta\.net/.test(m)), detail: returnPathMx.join(', ') || 'absent' },
    { key: 'spf_root', label: 'SPF de ' + domain + ' (facultatif : le SPF vérifié est celui du domaine de retour)', ok: !!spf || domain !== parent, detail: spf || (domain !== parent ? 'absent, non nécessaire pour un sous-domaine d\'envoi Resend' : 'absent') },
    { key: 'dmarc', label: 'DMARC', ok: !!dmarc, detail: dmarc ? `${ownDmarc ? '' : `hérité de ${parent} : `}politique « ${policy} »${policy === 'none' ? ' (observation seulement : suffisant pour commencer, à durcir en « quarantine » après quelques semaines sans problème)' : ''}` : 'absent : à créer avant tout envoi' }
  ]
  const replies = inboundMx.some(m => /resend|amazonses|inbound/.test(m)) ? 'resend' : inboundMx.some(m => /improvmx/.test(m)) ? 'improvmx' : (inboundMx[0] || 'aucun')
  const advice = [
    'Sous-domaine d\'envoi conseillé : la prospection à froid (Paul, Sacha, et Chloé si elle reprend) devrait partir d\'un sous-domaine dédié, par exemple prospection.' + domain + ', ajouté et vérifié dans Resend (ses propres DKIM/SPF). Ainsi, une éventuelle baisse de réputation ne touche pas les emails de devis et de contact envoyés depuis ' + domain + '. Puis régler PROSPECT_FROM sur cette adresse (tant qu\'elle n\'est pas réglée, Paul n\'envoie rien aux partenaires).',
    replies === 'improvmx'
      ? 'Réponses : elles vont à ' + replyTo() + ' ; le MX de ' + replyDomain + ' pointe vers ImprovMX (transfert vers votre boîte). Les réponses vous arrivent bien, mais Paul ne les voit pas automatiquement : utilisez le bouton « A répondu » dans l\'onglet Paul (le contact passe alors dans le pipeline et la relance est annulée). Pour l\'automatique, il faudrait une adresse de réponse sur un sous-domaine dont le MX pointe vers Resend (réception), puis régler PROSPECT_REPLY_TO.'
      : replies === 'resend' ? 'Réponses : reçues par Resend, Paul les traite automatiquement.' : 'Réponses : aucun MX trouvé pour ' + replyDomain + ', les réponses risquent d\'être perdues.'
  ]
  return { domain, checked_at: new Date().toISOString(), ok: checks.filter(c => ['dkim', 'spf_return', 'dmarc'].includes(c.key)).every(c => c.ok), checks, replies, advice }
}

module.exports = { dnsCheck }
