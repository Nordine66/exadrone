// Paul — the company's own public website and a professional contact address
// published by the company itself. Rules (same as Sacha):
// - website: the one declared in the RGE directory (free), otherwise one web
//   search (Claude Haiku) whose result must match the company name;
// - email: only a GENERIC address (contact@, info@, devis@…) on the site's own
//   domain, read on the site (home, contact or legal page), or declared by the
//   company in the RGE directory on that same domain. Never guessed, never
//   built from a name; a personal-looking address (prenom.nom@, gmail…) is not used.
const { callClaude } = require('../claude')
const { MODELS, ACTIVITIES } = require('./config')
const { politeFetch, sameSiteLinks, hostOf } = require('./fetcher')

const DIRECTORIES = /(^|\.)(pagesjaunes|societe|pappers|verif|infogreffe|manageo|kompass|annuaire[a-z-]*|118712|118000|mappy|facebook|linkedin|instagram|youtube|twitter|x|google|bing|wikipedia|leboncoin|figaro|lefigaro|ouestfrance|leparisien|data|gouv|hellowork|indeed|trustpilot|yelp|cylex-france|cylex-locale|justacote|hoodspot|corporama|score3|e-pro|rubypayeur|infonet|findglocal|telephone|inpi|societeinfo|entreprises|dun|bodacc|net-entreprises|qualit-enr|qualibat|qualifelec|france-renov|travaux|habitatpresto|quotatis|starofservice|houzz|batiweb|izi-by-edf|effy|hellowatt|monexpert-renovation-energie|in-sun|solaire-info|ootravaux|123devis|batiproxi|kiwiz|allovoisins|nextdoor|tiktok|lagazettefrance|placedestendances|annuaire-du-btp|btp-annuaire|plus-que-pro|planete-couvreur|mesdepanneurs)\.[a-z.]+$/i
const WEBMAIL = /@(gmail|yahoo|hotmail|outlook|live|msn|orange|wanadoo|free|sfr|neuf|laposte|icloud|aol|gmx|bbox|numericable|club-internet|protonmail)\./i
const STOP = new Set(['SARL', 'SAS', 'SA', 'SASU', 'EURL', 'SNC', 'SCI', 'ENTREPRISE', 'ETS', 'ETABLISSEMENTS', 'SOCIETE', 'GROUPE', 'FRANCE', 'PARIS', 'SERVICES', 'SERVICE', 'DE', 'DU', 'DES', 'LA', 'LE', 'LES', 'ET', 'EN', 'L', 'D', 'SAINT', 'SAINTE', 'BATIMENT', 'BTP', 'TRAVAUX', 'NETTOYAGE', 'COUVERTURE', 'TOITURE', 'PEINTURE', 'SOLAIRE', 'ENERGIE', 'ENERGIES', 'RENOVATION', 'MAINTENANCE', 'MULTISERVICES', 'HABITAT', 'CIE', 'ASSOCIES', 'FILS'])
const norm = (s) => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim()
const tokens = (name) => norm(name).split(' ').filter(t => t.length >= 3 && !STOP.has(t))
const flat = (s) => norm(s).replace(/ /g, '').toLowerCase()

// Generic, non-personal local parts.
const ROLE = /^(contact|contacts|info|infos|information|accueil|bonjour|hello|devis|commercial|commerce|vente|ventes|bureau|agence|secretariat|administration|admin|direction|entreprise|societe|service|services|serviceclient|service-client|clients|clientele|sav|technique|travaux|chantier|chantiers|planning|exploitation|office|mail|standard|reception|toiture|couverture|solaire|energie|photovoltaique|pv|peinture|facade|ravalement|nettoyage|proprete|maintenance|multiservices|etancheite|renovation|batiment|btp|pro|partenaires|partenariat)$/i

// A French company's own site: .fr or a generic extension, never another country's.
const TLD_OK = /\.(fr|com|net|org|eu|info|biz|pro|paris|bzh|alsace|corsica|site|online|immo)$/i
function domainMatches(domain, name) {
  if (!TLD_OK.test(String(domain))) return false
  const label = flat(String(domain).split('.').slice(0, -1).join(''))
  const toks = tokens(name).map(t => t.toLowerCase())
  if (!toks.length) return false
  return toks.some(t => t.length >= 4 && label.includes(t)) || label.includes(toks.join('')) || (toks.length >= 2 && label === toks.map(t => t[0]).join(''))
}
const matchStrength = (domain, name) => { const label = flat(String(domain).split('.').slice(0, -1).join('')); return tokens(name).filter(t => label.includes(t.toLowerCase())).reduce((x, t) => x + t.length, 0) }

const LEGAL = /\b(SARL|SAS|SASU|SA|EURL|SNC|SCI|ET CIE)\b\.?/gi
function searchName(name) {
  const brackets = [...String(name).matchAll(/\(([^()]+)\)/g)].map(m => m[1].trim()).filter(Boolean)
  const base = String(name).replace(/\([^()]*\)/g, ' ')
  const pick = brackets.length ? brackets[brackets.length - 1] : base
  return pick.replace(LEGAL, ' ').replace(/\s+/g, ' ').trim() || base.trim()
}

// Claude web search (Haiku, exactly one search): result list read from the tool blocks.
async function searchSite(target, { supabase = null, meter = null } = {}) {
  meter?.guard(0.02)
  const word = { solaire: 'panneaux solaires', couverture: 'couvreur', etancheite: 'étanchéité', peinture: 'peinture façade', nettoyage: 'nettoyage', maintenance: 'maintenance bâtiment' }[target.activity] || ''
  const q = `${searchName(target.name)} ${target.office_commune || ''} ${word} site officiel`.replace(/\s+/g, ' ').trim()
  const { message, usage, model } = await callClaude({
    agent: 'paul', model: MODELS.light, supabase, allowPause: true, timeoutMs: 90000,
    params: {
      max_tokens: 1500, output_config: { effort: 'low' },
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 1, user_location: { type: 'approximate', country: 'FR', timezone: 'Europe/Paris' } }],
      messages: [{ role: 'user', content: `Fais exactement une recherche web avec cette requête, mot pour mot : « ${q} ». N'en fais pas d'autre. Réponds ensuite seulement « ok ».` }]
    }
  })
  meter?.add(usage, message?.usage?.server_tool_use?.web_search_requests ?? 1, model)
  const results = []
  for (const b of message?.content || []) if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) b.content.forEach(r => { if (r.url) results.push({ url: r.url, title: r.title || '', domain: hostOf(r.url) }) })
  return { query: q, results }
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
function emailsIn(html, text) {
  const out = new Set()
  for (const m of String(html || '').matchAll(/mailto:([^"'?>\s]+)/gi)) { try { out.add(decodeURIComponent(m[1]).toLowerCase()) } catch { /* bad escape */ } }
  for (const m of String(text || '').match(EMAIL_RE) || []) out.add(m.toLowerCase())
  return [...out].filter(e => !/\.(png|jpe?g|gif|webp|svg)$/i.test(e) && !/example|exemple|sentry|wixpress|domain\.com|votre-?email|nom@/.test(e))
}
const onDomain = (email, domain) => { const d = String(email).split('@')[1] || ''; return d === domain || d.endsWith(`.${domain}`) || domain.endsWith(`.${d}`) }
const isGeneric = (email, domain) => { const local = String(email).split('@')[0]; return ROLE.test(local) || flat(local) === flat(String(domain).split('.')[0]) }

function pickEmail(emails, domain) {
  const own = emails.filter(e => onDomain(e, domain) && !WEBMAIL.test(e))
  const role = own.filter(e => isGeneric(e, domain))
  return { email: role[0] || null, personalOnly: !role.length && own.length > 0 }
}

// Fixed line or switchboard only (01-05, 08, 09): a mobile can be a person's.
function phonesIn(html, text) {
  const raw = []
  for (const m of String(html || '').matchAll(/href=["']tel:([^"']+)["']/gi)) { try { raw.push(decodeURIComponent(m[1])) } catch { /* bad escape */ } }
  for (const m of String(text || '').matchAll(/(?:\+33\s?\(?0?\)?\s?|\b0)[1-9](?:[\s.\-]?\d{2}){4}\b/g)) raw.push(m[0])
  const out = []
  for (const r of raw) {
    let d = r.replace(/[^\d+]/g, '')
    if (d.startsWith('+33')) d = '0' + d.slice(3).replace(/^0/, '')
    if (/^0\d{9}$/.test(d)) out.push(d)
  }
  return [...new Set(out)]
}
const fmtPhone = (d) => d.replace(/(\d{2})(?=\d)/g, '$1 ').trim()

/**
 * Official site and a generic contact address.
 * @param {object} target  { name, siren, office_commune, activity, rge_website, rge_email }
 * @returns {object} website, website_source, email, email_status (vérifié | à vérifier | non trouvé), email_source_url, why, phone, facts[], searched
 */
async function findContact(target, { supabase = null, meter = null, now = new Date() } = {}) {
  const seenAt = now.toISOString()
  let homeUrl = null, websiteSource = null, searched = false, query = null
  if (target.rge_website && hostOf(target.rge_website) && !DIRECTORIES.test(hostOf(target.rge_website))) {
    homeUrl = `https://${new URL(target.rge_website).hostname}/`; websiteSource = 'annuaire RGE (déclaré par l\'entreprise)'
  } else {
    const s = await searchSite(target, { supabase, meter }); searched = true; query = s.query
    const cand = s.results.filter(r => r.domain && !DIRECTORIES.test(r.domain) && domainMatches(r.domain, target.name))
      .sort((a, b) => matchStrength(b.domain, target.name) - matchStrength(a.domain, target.name))
    if (!cand.length) return { website: null, email: null, email_status: 'non trouvé', why: 'site officiel non trouvé dans la recherche', searched, search: query, facts: [] }
    homeUrl = `https://${new URL(cand[0].url).hostname}/`; websiteSource = 'recherche web'
  }
  const domain = hostOf(homeUrl)
  let home = await politeFetch(homeUrl)
  if (!home.ok && !/^https:\/\/www\./.test(homeUrl)) home = await politeFetch(homeUrl.replace('https://', 'https://www.'))
  if (!home.ok) return { website: homeUrl, website_source: websiteSource, email: null, email_status: 'non trouvé', why: `site non lu (${home.status})`, searched, search: query, facts: [] }
  const realDomain = hostOf(home.url) || domain
  const links = sameSiteLinks(home.html, home.url)
  const pages = [home]
  for (const l of [...links.filter(l => /contact|nous-joindre|nous-contacter|coordonn|devis/i.test(l.href + ' ' + l.text)).slice(0, 1), ...links.filter(l => /mentions|legal|légal/i.test(l.href + ' ' + l.text)).slice(0, 1)]) {
    const p = await politeFetch(l.href); if (p.ok) pages.push(p)
  }
  const allText = pages.map(p => p.text).join('\n')
  if (/\bdrones?\b/i.test(allText.slice(0, 20000)) && /nettoyage|inspection|t[ée]l[ée]pilot/i.test(allText.slice(0, 20000)) && /drone/i.test(norm(target.name) + ' ' + realDomain)) {
    return { website: home.url, website_source: websiteSource, email: null, email_status: 'non trouvé', why: 'entreprise de drones : concurrent, pas un partenaire', competitor: true, searched, search: query, facts: [] }
  }
  // Is it really this company, in this trade? SIREN on the site, or name + trade words.
  const sirenOnSite = allText.replace(/[\s.  ]/g, '').includes(target.siren)
  const nameOnSite = tokens(target.name).some(t => t.length >= 4 && norm(allText).includes(t))
  const trade = (ACTIVITIES[target.activity]?.trade || /./).test(allText)
  const verified = (sirenOnSite || (nameOnSite && trade))
  const sorted = pages.slice().sort((a, b) => (/contact/i.test(b.url) - /contact/i.test(a.url)))
  let picked = null, pickedFrom = null, personalOnly = false
  for (const p of sorted) {
    const r = pickEmail(emailsIn(p.html, p.text), realDomain)
    if (r.email) { picked = r.email; pickedFrom = p.url; break }
    if (r.personalOnly) personalOnly = true
  }
  let fromRge = false
  if (!picked && target.rge_email && onDomain(target.rge_email, realDomain) && isGeneric(target.rge_email, realDomain) && !WEBMAIL.test(target.rge_email)) {
    picked = target.rge_email; pickedFrom = target.rge_source_url || null; fromRge = true
  }
  let phone = null, phoneFrom = null
  for (const p of sorted) { const f = phonesIn(p.html, p.text).filter(d => /^0[1-589]/.test(d)); if (f.length) { phone = fmtPhone(f[0]); phoneFrom = p.url; break } }
  const facts = [{ fact: `Site officiel : ${home.url}${sirenOnSite ? ' (SIREN présent sur le site)' : ''} — trouvé via ${websiteSource}`, source: 'site de l\'entreprise', source_url: home.url, seen_at: seenAt }]
  if (phone) facts.push({ fact: `Téléphone publié : ${phone}`, source: 'site de l\'entreprise', source_url: phoneFrom, seen_at: seenAt })
  if (picked) facts.push({ fact: `Adresse de contact professionnelle publiée : ${picked}`, source: fromRge ? 'annuaire RGE (déclarée par l\'entreprise), même domaine que son site' : 'site de l\'entreprise', source_url: pickedFrom, seen_at: seenAt })
  return withNamed('paul', {
    website: home.url, website_source: websiteSource, email: picked, email_source_url: pickedFrom, email_seen_at: picked ? seenAt : null,
    email_status: picked ? (verified ? 'vérifié' : 'à vérifier') : 'non trouvé',
    why: picked ? (verified ? (sirenOnSite ? 'SIREN trouvé sur le site' : 'nom et métier trouvés sur le site') : 'site probable mais non confirmé : à vérifier') : personalOnly ? 'seules des adresses nominatives sont publiées : non utilisées' : 'aucune adresse générique publiée sur le site',
    phone, phone_source_url: phoneFrom, facts, searched, search: query
  }, { pages, domain: realDomain, picked, pickedFrom, verified, supabase, meter, now })
}

// Contact nominatif (décision du 30/12/2026) : la bonne personne d'abord, sinon
// l'adresse générique ; un site qui refuse la prospection exclut l'entreprise.
async function withNamed(agent, base, { pages, domain, picked, pickedFrom, verified, supabase, meter, now }) {
  const { findNamed } = require('../prospect/named')
  const n = await findNamed({ agent, pages, domain, genericRe: ROLE, generic: picked ? { email: picked, email_source_url: pickedFrom } : null, fetch: politeFetch, links: sameSiteLinks, model: MODELS.light, supabase, meter, now })
  const generic = { generic_email: picked || null, generic_source_url: pickedFrom || null }
  if (n.refused) return { ...base, ...generic, email: null, email_source_url: null, email_seen_at: null, email_status: 'refus', why: `le site refuse la prospection (« ${n.refusal.phrase} », ${n.refusal.url}) : entreprise exclue`, refusal: n.refusal, contact_kind: null }
  const out = { ...base, ...generic, named_found: n.named_found || 0, named_fitting: n.named_fitting || 0 }
  if (n.kind === 'nominatif') {
    out.email = n.email; out.email_source_url = n.source_url; out.email_seen_at = n.seen_at
    out.contact_kind = 'nominatif'; out.contact_name = n.name; out.contact_role = n.role; out.contact_source_url = n.source_url; out.contact_seen_at = n.seen_at
    out.email_status = verified && n.status === 'fonction confirmée' ? 'vérifié' : 'à vérifier'
    out.why = n.status === 'fonction confirmée' ? `contact nominatif publié sur le site (${n.role})${verified ? '' : ' — site non confirmé'}` : 'contact nominatif publié sur le site, fonction non indiquée : à vérifier'
    out.facts = [...(base.facts || []).filter(f => !/^Adresse de contact/.test(f.fact)), { fact: `Contact publié sur le site : ${n.name}, ${n.role} — ${n.email}`, source: 'site de l\'entreprise', source_url: n.source_url, seen_at: n.seen_at }]
  } else if (n.kind === 'générique') out.contact_kind = 'générique'
  return out
}

module.exports = { withNamed, findContact, searchSite, searchName, pickEmail, emailsIn, isGeneric, domainMatches, ROLE, DIRECTORIES, WEBMAIL }
