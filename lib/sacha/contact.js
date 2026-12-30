// Sacha — the syndic's own public website and a professional contact address
// published on it. Rules: only an address written on the company's own site
// (home, contact or legal page), on the site's domain, and generic (contact@,
// accueil@, syndic@…). Never an address guessed or built from a name; an
// address that looks personal (prenom.nom@) is not used.
const { callClaude } = require('../claude')
const { MODELS } = require('./config')
const { politeFetch, sameSiteLinks, hostOf } = require('./fetcher')

const DIRECTORIES = /(^|\.)(pagesjaunes|societe|pappers|verif|infogreffe|manageo|kompass|annuaire|118712|118000|mappy|facebook|linkedin|instagram|youtube|twitter|x|google|bing|wikipedia|meilleursagents|seloger|leboncoin|bienici|logic-immo|avendrealouer|figaro|lefigaro|pap|ouestfrance|leparisien|data|gouv|immonot|hellowork|indeed|trustpilot|opinionsystem|immodvisor|bing|yelp|cylex-france|justacote|hoodspot|corporama|score3|lagazettefrance|entreprises\.lefigaro|e-pro|syndic-online|copropriete|unis-immo|fnaim|fnaim66|fnaim-grand-paris|syndicompare|meilleurecopro|coproly|vicinorum|annuairedescoproprietes|syndics-paris|rubypayeur|infonet|findglocal|telephone|cylex-locale|immoplanete|francexperts|inpi|aktifimmo|myfrenchstartup|societeinfo|entreprises|dun|bodacc|net-entreprises|kelsyndic|syndic-[a-z-]+|syndics-[a-z-]+)\.[a-z.]+$/i
const STOP = new Set(['SARL', 'SAS', 'SA', 'SASU', 'EURL', 'SCI', 'SNC', 'CABINET', 'IMMOBILIER', 'IMMOBILIERE', 'AGENCE', 'SOCIETE', 'GESTION', 'SYNDIC', 'SYNDICS', 'COPROPRIETE', 'COPROPRIETES', 'ADMINISTRATION', 'ADMINISTRATEUR', 'BIENS', 'DE', 'DU', 'DES', 'LA', 'LE', 'LES', 'ET', 'EN', 'GROUPE', 'FRANCE', 'PARIS', 'IMMO', 'SERVICES', 'CONSEIL', 'TRANSACTIONS', 'L', 'D', 'SAINT', 'SAINTE', 'NOUVELLE', 'GENERALE', 'GERANCE', 'PATRIMOINE', 'INVESTISSEMENT', 'SYNDICAT', 'ASSOCIES', 'CIE', 'SOCIETE'])
const norm = (s) => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim()
const tokens = (name) => norm(name).split(' ').filter(t => t.length >= 3 && !STOP.has(t))
const flat = (s) => norm(s).replace(/ /g, '').toLowerCase()

// Generic, non-personal local parts.
const ROLE = /^(contact|contacts|info|infos|information|accueil|syndic|syndics|syndicat|copro|copropriete|coproprietes|copropriétés|gestion|gerance|gérance|administration|admin|secretariat|secrétariat|agence|bureau|cabinet|immobilier|immo|service|services|serviceclient|service-client|clients|clientele|bonjour|hello|mail|office|standard|reception|direction|commercial|devis|technique|travaux|sinistres|gestion-copro|gestioncopro|syndic-copro|contact-syndic|syndic\.contact)$/i

function domainMatches(domain, name) {
  const label = flat(String(domain).split('.').slice(0, -1).join(''))
  const toks = tokens(name).map(t => t.toLowerCase())
  if (!toks.length) return false
  return toks.some(t => t.length >= 4 && label.includes(t)) || label.includes(toks.join('')) || (toks.length >= 2 && toks.map(t => t[0]).join('').length >= 3 && label === toks.map(t => t[0]).join(''))
}

// The name people know: the trade name in brackets when the register gives
// one, without the legal form. Syndic directories crowd out the official site
// when the query says « syndic de copropriété », so it asks for « site officiel ».
const LEGAL = /\b(SARL|SAS|SASU|SA|EURL|SNC|SCI|SELARL|ET CIE)\b\.?/gi
function searchName(name) {
  const brackets = [...String(name).matchAll(/\(([^()]+)\)/g)].map(m => m[1].trim()).filter(Boolean)
  const base = String(name).replace(/\([^()]*\)/g, ' ')
  const pick = brackets.length ? brackets[brackets.length - 1] : base
  return pick.replace(LEGAL, ' ').replace(/\s+/g, ' ').trim() || base.trim()
}

function matchStrength(domain, name) {
  const label = flat(String(domain).split('.').slice(0, -1).join(''))
  return tokens(name).filter(t => label.includes(t.toLowerCase())).reduce((x, t) => x + t.length, 0)
}

// Claude web search (Haiku, one search): the result list read from the tool blocks.
async function searchSite(target, { supabase = null, meter = null } = {}) {
  meter?.guard(0.02)
  const q = `${searchName(target.name)} ${target.office_commune || ''} site officiel`.replace(/\s+/g, ' ').trim()
  const { message, usage, model } = await callClaude({
    agent: 'sacha', model: MODELS.light, supabase, allowPause: true, timeoutMs: 90000,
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
  for (const m of String(html || '').matchAll(/mailto:([^"'?>\s]+)/gi)) out.add(decodeURIComponent(m[1]).toLowerCase())
  for (const m of String(text || '').match(EMAIL_RE) || []) out.add(m.toLowerCase())
  return [...out].filter(e => !/\.(png|jpe?g|gif|webp|svg)$/i.test(e) && !/example|exemple|sentry|wixpress|domain\.com/.test(e))
}

function pickEmail(emails, siteDomain) {
  const own = emails.filter(e => { const d = e.split('@')[1]; return d === siteDomain || d.endsWith(`.${siteDomain}`) })
  const role = own.filter(e => ROLE.test(e.split('@')[0]) || flat(e.split('@')[0]) === flat(siteDomain.split('.')[0]))
  return { email: role[0] || null, personalOnly: !role.length && own.length > 0, others: own.length }
}

// Téléphone public de la société, lu sur son propre site (liens tel: et texte).
// Seulement un numéro fixe ou un standard (01-05, 08, 09) : un mobile (06, 07)
// peut être celui d'une personne, il n'est pas retenu.
function phonesIn(html, text) {
  const raw = []
  for (const m of String(html || '').matchAll(/href=["']tel:([^"']+)["']/gi)) raw.push(decodeURIComponent(m[1]))
  for (const m of String(text || '').matchAll(/(?:\+33\s?\(?0?\)?\s?|\b0)[1-9](?:[\s.\-]?\d{2}){4}\b/g)) raw.push(m[0])
  const out = []
  for (const r of raw) {
    let d = r.replace(/[^\d+]/g, '')
    if (d.startsWith('+33')) d = '0' + d.slice(3).replace(/^0/, '')
    if (d.startsWith('0033')) d = '0' + d.slice(4)
    if (!/^0\d{9}$/.test(d)) continue
    out.push(d)
  }
  return [...new Set(out)]
}
const fmtPhone = (d) => d.replace(/(\d{2})(?=\d)/g, '$1 ').trim()
function pickPhone(pages) {
  let mobileOnly = false
  for (const p of pages) {
    const all = phonesIn(p.html, p.text)
    const fixed = all.filter(d => /^0[1-589]/.test(d))
    if (fixed.length) return { phone: fmtPhone(fixed[0]), source_url: p.url }
    if (all.length) mobileOnly = true
  }
  return { phone: null, source_url: null, mobileOnly }
}

/**
 * Finds the official site and a generic contact address.
 * @returns {object} website, email, email_status (vérifié | à vérifier | non trouvé), email_source_url, why, facts[]
 */
async function findContact(target, { supabase = null, meter = null, now = new Date() } = {}) {
  const seenAt = now.toISOString()
  const s = await searchSite(target, { supabase, meter })
  const cand = s.results.filter(r => r.domain && !DIRECTORIES.test(r.domain) && domainMatches(r.domain, target.name))
    .sort((a, b) => matchStrength(b.domain, target.name) - matchStrength(a.domain, target.name))
  if (!cand.length) return { website: null, email: null, email_status: 'non trouvé', why: 'site officiel non trouvé dans la recherche', search: s.query }
  const domain = cand[0].domain
  const homeUrl = `https://${new URL(cand[0].url).hostname}/`
  let home = await politeFetch(homeUrl)
  if (!home.ok) home = await politeFetch(cand[0].url)
  if (!home.ok) return { website: homeUrl, email: null, email_status: 'non trouvé', why: `site non lu (${home.status})`, search: s.query }
  const links = sameSiteLinks(home.html, home.url)
  const pages = [home]
  for (const l of [...links.filter(l => /contact|nous-joindre|nous-contacter|coordonn/i.test(l.href + ' ' + l.text)).slice(0, 1), ...links.filter(l => /mentions|legal|légal/i.test(l.href + ' ' + l.text)).slice(0, 1)]) {
    const p = await politeFetch(l.href); if (p.ok) pages.push(p)
  }
  // Is it really this company, and a syndic? SIREN on the site, or name + trade words.
  const allText = pages.map(p => p.text).join('\n')
  const sirenOnSite = allText.replace(/[\s.  ]/g, '').includes(target.siren)
  const nameOnSite = tokens(target.name).some(t => t.length >= 4 && norm(allText).includes(t))
  const trade = /syndic|copropri/i.test(allText)
  const verified = trade && (sirenOnSite || nameOnSite)
  let picked = null, pickedFrom = null, personalOnly = false
  for (const p of pages.slice().sort((a, b) => (/contact/i.test(b.url) - /contact/i.test(a.url)))) {
    const r = pickEmail(emailsIn(p.html, p.text), domain)
    if (r.email) { picked = r.email; pickedFrom = p.url; break }
    if (r.personalOnly) personalOnly = true
  }
  const ph = pickPhone(pages.slice().sort((a, b) => (/contact/i.test(b.url) - /contact/i.test(a.url))))
  const facts = [{ fact: `Site officiel : ${home.url}${sirenOnSite ? ' (SIREN présent sur le site)' : ''}`, source: 'site de la société', source_url: home.url, seen_at: seenAt }]
  if (ph.phone) facts.push({ fact: `Téléphone publié : ${ph.phone}`, source: 'site de la société', source_url: ph.source_url, seen_at: seenAt })
  if (picked) facts.push({ fact: `Adresse de contact professionnelle publiée : ${picked}`, source: 'site de la société', source_url: pickedFrom, seen_at: seenAt })
  return withNamed('sacha', {
    website: home.url, email: picked, email_source_url: pickedFrom, email_seen_at: picked ? seenAt : null,
    email_status: picked ? (verified ? 'vérifié' : 'à vérifier') : 'non trouvé',
    why: picked ? (verified ? (sirenOnSite ? 'SIREN trouvé sur le site' : 'nom et activité de syndic trouvés sur le site') : 'site probable mais non confirmé : à vérifier') : personalOnly ? 'seules des adresses nominatives sont publiées : non utilisées' : 'aucune adresse générique publiée sur le site',
    phone: ph.phone, phone_source_url: ph.source_url, phone_seen_at: ph.phone ? seenAt : null,
    phone_why: ph.phone ? (verified ? 'standard publié sur le site' : 'standard publié sur un site probable : à vérifier') : ph.mobileOnly ? 'seul un mobile est publié : non retenu' : 'aucun numéro fixe publié sur le site',
    facts, search: s.query
  }, { pages, domain, picked, pickedFrom, verified, supabase, meter, now })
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

module.exports = { withNamed, findContact, searchSite, searchName, phonesIn, pickPhone, pickEmail, emailsIn, domainMatches, ROLE, DIRECTORIES }
