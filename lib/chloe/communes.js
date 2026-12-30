// Chloé — communes de plus de 3 000 habitants (France métropolitaine hors
// Corse) et le bon contact pour leurs bâtiments : les services techniques.
//
// Sources officielles seulement :
// - populations légales Insee, via geo.api.gouv.fr ;
// - annuaire de l'administration (DILA, service-public.fr) : site et adresse
//   générale de chaque mairie, rapprochés par code INSEE ;
// - le site de la commune elle-même (robots.txt respecté, 1 requête/s par site) ;
// - les avis BOAMP (Licence Ouverte) : contacts des marchés de la commune.
//
// Ordre des contacts (règle du 30/12/2026) :
//   a. adresse des services techniques publiée sur le site de la commune ;
//   b. adresse technique publiée dans un avis BOAMP de la commune ;
//   c. adresse nominative du DST publiée sur le site (nom et fonction écrits
//      sur la page) : toujours soumise à l'accord de Nordine ;
//   d. adresse générale, « À l'attention du Directeur des services techniques ».
// Jamais d'adresse devinée ni construite, jamais de boîte personnelle (gmail,
// orange…), jamais d'annuaire tiers. Une page qui refuse la prospection exclut
// la commune.
const { politeFetch, sameSiteLinks, hostOf } = require('../sacha/fetcher')

const GEO_URL = 'https://geo.api.gouv.fr/communes?fields=nom,code,siren,population,codeDepartement,codeRegion,codesPostaux&format=json'
const DILA_URL = 'https://api-lannuaire.service-public.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration/exports/json?where=pivot%20like%20%22mairie%22&select=nom,code_insee_commune,adresse_courriel,site_internet,pivot'
const BOAMP_URL = 'https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/exports/json'

const POP_MIN = 3000
const PRIORITY_REGIONS = { '76': 'Occitanie', '11': 'Île-de-France' }
const OUTSIDE = /^(2A|2B|97|98)/ // Corse, outre-mer

const WEBMAIL = /@(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|orange|wanadoo|free|sfr|neuf|laposte|aol|icloud|me|bbox|numericable|club-internet|aliceadsl|gmx|protonmail|proton)\.[a-z.]+$/i
const REFUSAL = /(ne souhaitons? pas|refusons?|aucun|pas de|interdi[ts]|opposons?)[^.]{0,40}(d[ée]marchage|prospection|sollicitations? commerciales?)/i
// Adresse de service (pas une personne) des services techniques.
const TECH_LOCAL = /^(st|dst|dgst|stm|ctm|cdv|stech|s\.?tech|serv(ices?)?[._-]?tech(niques?)?|tech(nique|niques)?|services?[._-]?techniques?|travaux|batiments?|patrimoine|regie|centre[._-]?technique|cadre[._-]?de[._-]?vie|amenagement|urbanisme[._-]?travaux)([._-].*)?$/i
const GENERIC_LOCAL = /^(contact|mairie|accueil|info|infos|secretariat|secretariat[._-]?mairie|courrier|hotel[._-]?de[._-]?ville|administration|standard|ville|commune|mairie[._-].*)$/i
const PERSON_LOCAL = /^[a-z]{2,}[._-][a-z]{2,}([._-][a-z]{2,})?$|^[a-z][._-]?[a-z]{3,}$/i
const TECH_CONTEXT = /services?\s+techniques?|centre\s+technique\s+municipal|r[ée]gie\s+des?\s+b[âa]timents?/i
const DST_ROLE = /(directeur|directrice|responsable|chef)\s+(g[ée]n[ée]ral(e)?\s+)?(des\s+|du\s+)?services?\s+techniques?|\bD\.?G?\.?S\.?T\.?\b/i
const TECH_PAGE = /services?[- _]?techniques?|technique|travaux|cadre[- ]de[- ]vie|contact|nous[- ]contacter|annuaire|organigramme|services[- ]municipaux|vos[- ]services|services[- ]de[- ]la[- ]mairie/i

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const domainOf = (email) => String(email || '').split('@')[1]?.toLowerCase().replace(/^www\./, '') || null
// Même organisation : même domaine, ou sous-domaine l'un de l'autre.
const sameOrg = (a, b) => !!a && !!b && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a))

async function getJson(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' } })
  if (!r.ok) throw new Error(`${url.split('?')[0]} : HTTP ${r.status}`)
  return r.json()
}

function dilaWebsite(raw) {
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw
    const v = (Array.isArray(list) ? list : []).map(x => x?.valeur || x).find(x => /^https?:/i.test(String(x)))
    return v ? String(v).trim() : null
  } catch { return /^https?:/i.test(String(raw || '')) ? String(raw).trim() : null }
}

// Les communes visées, avec site et adresse générale de la mairie (DILA).
// geo et dila peuvent être fournis (fichiers déjà téléchargés).
async function listCommunes({ geo, dila } = {}) {
  geo = geo || await getJson(GEO_URL)
  dila = dila || await getJson(DILA_URL)
  const byInsee = new Map()
  for (const m of dila) {
    const code = m.code_insee_commune
    if (!code) continue
    const prev = byInsee.get(code)
    // Une seule mairie par commune : la mairie principale (pas une annexe).
    if (prev && !/annexe|d[ée]l[ée]gu/i.test(prev.nom || '')) continue
    byInsee.set(code, m)
  }
  return geo
    .filter(c => c.population > POP_MIN && !OUTSIDE.test(c.codeDepartement))
    .map(c => {
      const m = byInsee.get(c.code)
      const email = String(m?.adresse_courriel || '').split(/[;,\s]+/)[0].trim().toLowerCase() || null
      return {
        insee: c.code, siren: c.siren || null, nom: c.nom, population: c.population, departement: c.codeDepartement, region: c.codeRegion,
        codes_postaux: c.codesPostaux || [], site: dilaWebsite(m?.site_internet),
        email_generale: email && !WEBMAIL.test(email) ? email : null,
        email_generale_webmail: !!(email && WEBMAIL.test(email))
      }
    })
}

// SIREN d'une commune = « 21 » + département (2) + « 0 » + numéro de la
// commune (3) + clé : 215903782 = Marcq-en-Barœul, code INSEE 59378.
const inseeOfSiret = (id) => { const m = String(id || '').replace(/\s/g, '').match(/^21(\d{2})0(\d{3})\d/); return m ? m[1] + m[2] : null }

// Avis BOAMP de communes sur toitures, façades ou démoussage depuis `since`.
// Une seule requête d'export (le site BOAMP reçoit au plus 1 requête/s).
const CLEANING_QUERY = '(search(objet,"toiture") or search(objet,"toitures") or search(objet,"demoussage") or search(objet,"façade") or search(objet,"façades") or search(objet,"ravalement") or search(objet,"hydrofuge")) and (search(objet,"nettoyage") or search(objet,"demoussage") or search(objet,"ravalement") or search(objet,"entretien") or search(objet,"traitement"))'
async function boampBuyers({ since = '2024-01-01', communes } = {}) {
  const where = `dateparution>="${since}" and ${CLEANING_QUERY}`
  const url = `${BOAMP_URL}?select=${encodeURIComponent('idweb,objet,dateparution,nomacheteur,donnees')}&where=${encodeURIComponent(where)}`
  const rows = await getJson(url)
  const byName = new Map(), bySiren = new Map()
  for (const c of communes || []) {
    for (const cp of c.codes_postaux) byName.set(`${norm(c.nom)}|${cp}`, c.insee)
    if (c.siren) bySiren.set(String(c.siren), c.insee)
  }
  const out = new Map()
  for (const r of rows) {
    const d = String(r.donnees || '')
    let insee = null
    for (const m of d.matchAll(/"(?:cbc:CompanyID|CODE_IDENT_NATIONAL|codeIdentificationNational|siret)": ?"([^"]+)"/g)) {
      const siren = m[1].replace(/\s/g, '').slice(0, 9)
      insee = bySiren.get(siren) || inseeOfSiret(siren)
      if (insee) break
    }
    if (!insee) {
      // Ancien format : nom « Commune / Ville / Mairie de X » + code postal.
      const name = norm(String(r.nomacheteur || '').replace(/^(commune|ville|mairie)\s+(de\s+la|de\s+l|de|du|des|d)\s+/i, ''))
      const cp = (d.match(/"(?:CP|cp|cbc:PostalZone)": ?"(\d{5})"/) || [])[1]
      if (/^(commune|ville|mairie)\b/i.test(r.nomacheteur || '')) insee = byName.get(`${name}|${cp}`) || null
    }
    if (!insee) continue
    // Adresses publiées dans l'avis : seules celles des services techniques
    // (adresse de service, pas une personne) servent de contact « b ».
    const emails = [...new Set([...d.matchAll(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi)].map(m => m[0].toLowerCase()))]
    const tech = emails.filter(e => TECH_LOCAL.test(e.split('@')[0]) && !WEBMAIL.test(e))
    const entry = out.get(insee) || { insee, avis: [], tech_emails: new Set() }
    entry.avis.push({ id: r.idweb, objet: r.objet, date: r.dateparution, url: `https://www.boamp.fr/pages/avis/?q=idweb:%22${r.idweb}%22` })
    for (const e of tech) entry.tech_emails.add(JSON.stringify({ email: e, url: `https://www.boamp.fr/pages/avis/?q=idweb:%22${r.idweb}%22` }))
    out.set(insee, entry)
  }
  for (const e of out.values()) { e.tech_emails = [...e.tech_emails].map(s => JSON.parse(s)); e.avis.sort((a, b) => String(b.date).localeCompare(String(a.date))) }
  return out
}

// Occitanie et Île-de-France d'abord, puis les communes qui ont acheté
// récemment un nettoyage de toiture ou de façade ; à égalité, la plus peuplée.
function prioritize(communes, buyers = new Map()) {
  const rank = (c) => (PRIORITY_REGIONS[c.region] ? 0 : 2) + (buyers.has(c.insee) ? 0 : 1)
  return [...communes].sort((a, b) => rank(a) - rank(b) || b.population - a.population)
}

// Adresses d'une page avec le texte autour (mailto et texte brut, y compris
// « [at] » écrit en clair sur la page : c'est l'adresse publiée, pas devinée).
function emailsIn(page) {
  const html = String(page.html || '')
  const text = String(page.text || '')
  const found = new Map()
  const add = (raw, ctx) => {
    const e = String(raw).toLowerCase().replace(/^mailto:/, '').split('?')[0].trim().replace(/\.$/, '')
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) || /\.(png|jpe?g|gif|svg|webp)$/.test(e)) return
    if (!found.has(e)) found.set(e, ctx)
  }
  const re = /([a-z0-9._%+-]+)\s*(?:@|\[at\]|\(at\)|\s+arobase\s+)\s*([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi
  for (const m of text.matchAll(re)) add(`${m[1]}@${m[2]}`, text.slice(Math.max(0, m.index - 250), m.index + m[0].length + 120))
  // Adresse seulement en lien « mailto » : le texte autour, pris dans le HTML.
  for (const m of html.matchAll(/mailto:([^"'?>\s]+)/gi)) {
    let e; try { e = decodeURIComponent(m[1]) } catch { e = m[1] }
    add(e, htmlCtx(html, m.index))
  }
  return found
}
function htmlCtx(html, i) {
  return String(html).slice(Math.max(0, i - 900), i + 300).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ').slice(-450)
}

// Nom et fonction d'une adresse nominative, recopiés de la page (jamais
// déduits de l'adresse). `readPerson` (IA) est optionnel : sans lui, seule
// une ligne « Prénom NOM, Directeur des services techniques » est reconnue.
function personNear(ctx) {
  const m = String(ctx).match(/([A-ZÉÈ][a-zéèëêïîôç-]+(?:\s+[A-ZÉÈ][A-Za-zéèëêïîôç-]+){1,2})\s*[,–—:-]?\s*((?:directeur|directrice|responsable|chef)\s+(?:g[ée]n[ée]ral(?:e)?\s+)?(?:des\s+|du\s+)?services?\s+techniques?)/i)
  return m ? { nom: m[1].trim(), fonction: m[2].trim() } : null
}

// Le contact d'une commune, dans l'ordre a → b → c → d.
async function findContact(commune, { boamp = null, readPerson = null, maxPages = 4 } = {}) {
  const out = { insee: commune.insee, type: null, email: null, source_url: null, nom: null, fonction: null, pages_lues: 0, raison: null, refus: false }
  const generalDomain = domainOf(commune.email_generale)
  let siteDomain = null
  const candidates = { a: [], c: [], d: [] }

  if (commune.site) {
    const home = await politeFetch(commune.site)
    if (!home.ok) out.raison = `site non lu (${home.status})`
    else {
      siteDomain = hostOf(home.url)
      const pages = [home]
      const links = sameSiteLinks(home.html, home.url)
        .filter(l => TECH_PAGE.test(`${l.text} ${l.href}`))
        .sort((x, y) => (/techni/i.test(`${y.text} ${y.href}`) ? 1 : 0) - (/techni/i.test(`${x.text} ${x.href}`) ? 1 : 0))
      for (const l of links.slice(0, maxPages - 1)) {
        const p = await politeFetch(l.href)
        if (p.ok) pages.push(p)
      }
      out.pages_lues = pages.length
      for (const p of pages) {
        if (REFUSAL.test(p.text || '')) { out.refus = true; out.type = null; out.raison = `la page refuse la prospection (${p.url})`; return out }
        for (const [email, ctx] of emailsIn(p)) {
          const dom = domainOf(email)
          if (WEBMAIL.test(email) || !(sameOrg(dom, siteDomain) || sameOrg(dom, generalDomain))) continue
          const local = email.split('@')[0]
          const isPerson = PERSON_LOCAL.test(local) && !TECH_LOCAL.test(local) && !GENERIC_LOCAL.test(local)
          if (!isPerson && (TECH_LOCAL.test(local) || TECH_CONTEXT.test(ctx.slice(-260)))) candidates.a.push({ email, url: p.url })
          else if (isPerson && DST_ROLE.test(ctx)) candidates.c.push({ email, url: p.url, ctx })
          else if (GENERIC_LOCAL.test(local)) candidates.d.push({ email, url: p.url })
        }
      }
    }
  } else out.raison = 'pas de site dans l\'annuaire officiel'

  const pick = (type, c, extra = {}) => Object.assign(out, { type, email: c.email, source_url: c.url, raison: null }, extra)
  if (candidates.a.length) {
    // Une adresse dont le nom dit « technique » passe avant une adresse
    // trouvée seulement à côté du mot « services techniques ».
    const best = candidates.a.find(c => TECH_LOCAL.test(c.email.split('@')[0])) || candidates.a[0]
    return pick('a', best)
  }
  const fromBoamp = (boamp?.tech_emails || []).find(c => sameOrg(domainOf(c.email), siteDomain) || sameOrg(domainOf(c.email), generalDomain) || /mairie|ville/.test(domainOf(c.email) || ''))
  if (fromBoamp) return pick('b', fromBoamp)
  for (const c of candidates.c) {
    let person = personNear(c.ctx)
    if (!person && readPerson) person = await readPerson(c.ctx, c.email)
    // Le nom et la fonction doivent être écrits sur la page.
    if (person && c.ctx.includes(person.nom) && DST_ROLE.test(person.fonction || '')) return pick('c', c, { nom: person.nom, fonction: person.fonction })
  }
  if (candidates.d.length) return pick('d', candidates.d[0])
  if (commune.email_generale) return pick('d', { email: commune.email_generale, url: 'https://lannuaire.service-public.fr/' })
  out.raison = out.raison || (commune.email_generale_webmail ? 'seule adresse publiée : une boîte personnelle (non utilisée)' : 'aucune adresse publiée')
  return out
}

module.exports = { listCommunes, boampBuyers, prioritize, findContact, emailsIn, personNear, inseeOfSiret, WEBMAIL, TECH_LOCAL, GENERIC_LOCAL, PRIORITY_REGIONS, POP_MIN }
