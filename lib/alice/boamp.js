// BOAMP open data (DILA, Opendatasoft Explore API v2.1) — official source of
// French public procurement notices. Verified live on 2026-12-15:
//   - one record per notice, id = idweb ("26-120790")
//   - nature: APPEL_OFFRE | ATTRIBUTION | RECTIFICATIF | ANNULATION | MODIFICATION | PRE-INFORMATION …
//   - etat: INITIAL | RECTIFICATIF | MODIFICATION | ANNULATION
//   - dateparution "YYYY-MM-DD", datelimitereponse ISO 8601 with offset (or null)
//   - code_departement: array of strings ("88", "2A", "974")
//   - annonce_lie: array of idweb a correction/cancellation refers to
//   - titulaire: array of winner names on award notices
//   - donnees / gestion: JSON stored as TEXT (eForms for JOUE, FNSimple/MAPA schemas otherwise)
// Quota: X-RateLimit-Limit 2,000,000 calls/day (shared domain quota); pages of
// 100, offset + limit ≤ 10,000, so the query is narrowed server-side first.
const BOAMP_URL = 'https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records'
const PAGE = 100
const MAX_OFFSET = 9900

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function getPage(params, { attempts = 4, timeoutMs = 30000 } = {}) {
  const url = `${BOAMP_URL}?${new URLSearchParams(params)}`
  let lastErr
  for (let i = 0; i < attempts; i++) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`BOAMP HTTP ${res.status}`)
        const retryAfter = Number(res.headers.get('retry-after')) || 0
        await sleep(Math.max(retryAfter * 1000, 1500 * 2 ** i))
        continue
      }
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error(`BOAMP HTTP ${res.status} : ${body?.message || 'erreur'}`)
      return body
    } catch (e) {
      lastErr = e.name === 'AbortError' ? new Error('BOAMP : délai dépassé') : e
      if (/HTTP 4\d\d/.test(lastErr.message) && !/429/.test(lastErr.message)) throw lastErr
      await sleep(1500 * 2 ** i)
    } finally {
      clearTimeout(timer)
    }
  }
  throw new Error(`BOAMP indisponible après ${attempts} essais : ${lastErr?.message}`)
}

// All records matching an ODSQL where clause, oldest first.
async function fetchAll(where, { select, deadline = Infinity } = {}) {
  const out = []
  for (let offset = 0; offset <= MAX_OFFSET; offset += PAGE) {
    if (Date.now() > deadline) return { records: out, truncated: true }
    const page = await getPage({ where, limit: String(PAGE), offset: String(offset), order_by: 'dateparution asc, idweb asc', ...(select ? { select } : {}) })
    out.push(...(page.results || []))
    if (!page.results || page.results.length < PAGE) return { records: out, truncated: false }
  }
  return { records: out, truncated: true }
}

const parseJsonText = (t) => { if (!t || typeof t !== 'string') return t || null; try { return JSON.parse(t) } catch (e) { return null } }

// Every value under a key whose name matches, anywhere in a parsed JSON tree.
function collect(node, keyRe, out = []) {
  if (Array.isArray(node)) node.forEach(n => collect(n, keyRe, out))
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (keyRe.test(k)) out.push(v)
      collect(v, keyRe, out)
    }
  }
  return out
}
const textOfNode = (v) => (v && typeof v === 'object' ? v['#text'] ?? null : v)

// CPV codes: eForms <cbc:ItemClassificationCode listName="cpv">, national
// schemas codeCPV.objetPrincipal.classPrincipale (+ classSupplementaire).
function cpvCodes(donneesText) {
  const s = String(donneesText || '')
  const set = new Set()
  for (const m of s.matchAll(/"@listName":\s*"cpv",\s*"#text":\s*"(\d{8})"/g)) set.add(m[1])
  for (const m of s.matchAll(/"#text":\s*"(\d{8})",\s*"@listName":\s*"cpv"/g)) set.add(m[1])
  for (const m of s.matchAll(/"class(?:Principale|Supplementaire)":\s*"(\d{8})"/g)) set.add(m[1])
  return [...set]
}

// Flattened readable text of the notice for the scorer (values only, keys
// dropped, long technical ids skipped), capped.
function readableText(donnees, max = 12000) {
  const parts = []
  const walk = (n) => {
    if (parts.join(' ').length > max) return
    if (Array.isArray(n)) n.forEach(walk)
    else if (n && typeof n === 'object') Object.entries(n).forEach(([k, v]) => { if (!/^@|schemeName|listName|currencyID|languageID/.test(k)) walk(v) })
    else if (typeof n === 'string' && n.trim().length > 2 && !/^(ORG|TPA|TEN|RES|CON|LOT|PAR|GLO)-\d+$/.test(n)) parts.push(n.trim())
  }
  walk(donnees)
  return parts.join(' · ').slice(0, max)
}

function firstNumber(values) {
  for (const v of values) { const n = Number(textOfNode(v)); if (Number.isFinite(n) && n > 0) return n }
  return null
}

// Award facts read from the official data only (null = « Non précisé »).
function awardFacts(donnees) {
  const amount = firstNumber(collect(donnees, /^cbc:PayableAmount$|^cbc:TotalAmount$/))
  const issue = collect(donnees, /^cbc:IssueDate$/).map(textOfNode).find(v => /^\d{4}-\d{2}-\d{2}/.test(String(v || '')))
  let durationMonths = null
  for (const d of collect(donnees, /^cbc:DurationMeasure$/)) {
    const n = Number(textOfNode(d)); const unit = d && d['@unitCode']
    if (!Number.isFinite(n) || n <= 0) continue
    durationMonths = unit === 'YEAR' ? n * 12 : unit === 'DAY' ? Math.round(n / 30.4) : unit === 'MONTH' ? n : null
    if (durationMonths) break
  }
  const initial = collect(donnees, /^idWeb$/).map(textOfNode).find(Boolean) || null
  return { amount, awardDate: issue ? String(issue).slice(0, 10) : null, durationMonths, initialIdweb: initial }
}

// One normalized notice per BOAMP record.
function normalize(r) {
  const donnees = parseJsonText(r.donnees)
  const arr = (v) => (Array.isArray(v) ? v : v ? [v] : [])
  return {
    idweb: r.idweb,
    nature: r.nature,
    etat: r.etat,
    famille: r.famille,
    objet: r.objet || '',
    buyer: r.nomacheteur || null,
    departments: arr(r.code_departement).map(String),
    published: r.dateparution || null,
    deadline: r.datelimitereponse || null,
    typeMarche: arr(r.type_marche),
    descripteurs: arr(r.descripteur_libelle),
    linked: arr(r.annonce_lie).map(String),
    winners: arr(r.titulaire).map(String).filter(Boolean),
    url: r.url_avis || `https://www.boamp.fr/pages/avis/?q=idweb:${r.idweb}`,
    cpv: cpvCodes(r.donnees),
    text: readableText(donnees),
    award: r.nature === 'ATTRIBUTION' ? awardFacts(donnees) : null
  }
}

module.exports = { BOAMP_URL, getPage, fetchAll, normalize, cpvCodes, awardFacts, readableText, parseJsonText }
