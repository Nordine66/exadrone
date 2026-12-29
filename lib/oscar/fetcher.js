// Oscar — public page reader. Rules (Nordine, non négociables) :
// - clear user agent, robots.txt respected (our token, else « * »);
// - never logs in, never bypasses an anti-bot page: 401/403/429/503 or a
//   challenge page = « bloqué », we stop for that site today;
// - at most one fetch per page per day (enforced by the caller with
//   competitor_pages.last_fetched_on; within a run by an in-memory set);
// - at most one request per second per site (robots.txt and sitemaps included).
const crypto = require('crypto')
const { USER_AGENT, BOT_TOKEN } = require('./config')

const TIMEOUT_MS = 15000
const MAX_BYTES = 1500000
const robotsCache = new Map()
const fetchedThisRun = new Set()
const blockedHosts = new Set()
const pageCache = new Map() // pages read in this run (never re-requested the same day)
const MIN_GAP_MS = 1000
const nextSlot = new Map() // host → earliest time of its next request

// One request per second per site, also when several workers read the same site.
async function waitTurn(url) {
  let host; try { host = new URL(url).hostname.replace(/^www\./, '').toLowerCase() } catch (e) { return }
  const now = Date.now(); const at = Math.max(now, nextSlot.get(host) || 0)
  nextSlot.set(host, at + MIN_GAP_MS)
  if (at > now) await new Promise(r => setTimeout(r, at - now))
}

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase() } catch (e) { return null } }

async function rawGet(url) {
  await waitTurn(url)
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'fr-FR,fr;q=0.9' }, redirect: 'follow', signal: ctrl.signal })
    const reader = res.body?.getReader?.()
    let body = ''
    if (reader) {
      const dec = new TextDecoder()
      let size = 0
      for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; body += dec.decode(value, { stream: true }); if (size > MAX_BYTES) { ctrl.abort(); break } }
    }
    return { status: res.status, url: res.url || url, body, type: res.headers.get('content-type') || '' }
  } finally { clearTimeout(t) }
}

// Minimal robots.txt parser: groups for our token or « * », longest match wins,
// Allow beats Disallow on equal length. Sitemap lines are returned too.
function parseRobots(text) {
  const groups = []; const sitemaps = []
  let cur = null, lastWasAgent = false
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue
    const key = m[1].toLowerCase(), val = m[2].trim()
    if (key === 'sitemap') { sitemaps.push(val); continue }
    if (key === 'user-agent') { if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur) } cur.agents.push(val.toLowerCase()); lastWasAgent = true; continue }
    lastWasAgent = false
    if (!cur) continue
    if (key === 'allow' || key === 'disallow') cur.rules.push({ allow: key === 'allow', path: val })
  }
  const mine = groups.filter(g => g.agents.some(a => a !== '*' && BOT_TOKEN.includes(a)))
  const rules = (mine.length ? mine : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules)
  return { rules, sitemaps }
}

function robotsAllows(rules, pathWithQuery) {
  let best = null
  for (const r of rules) {
    if (!r.path) continue // « Disallow: » vide = tout autorisé
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'))
    if (re.test(pathWithQuery) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r
  }
  return !best || best.allow
}

async function robotsFor(origin) {
  if (robotsCache.has(origin)) return robotsCache.get(origin)
  let parsed = { rules: [], sitemaps: [], status: 'absent' }
  try {
    const r = await rawGet(`${origin}/robots.txt`)
    if (r.status >= 200 && r.status < 300 && !/text\/html/i.test(r.type)) parsed = { ...parseRobots(r.body), status: 'ok' }
    // 401/403 on robots.txt: we treat the whole site as off-limits.
    else if ([401, 403].includes(r.status)) parsed = { rules: [{ allow: false, path: '/' }], sitemaps: [], status: 'interdit' }
  } catch (e) { parsed.status = 'injoignable' }
  robotsCache.set(origin, parsed)
  return parsed
}

const CHALLENGE = /cf-chl|challenge-platform|just a moment\.\.\.|captcha|attention required|access denied|ddos-guard|are you a robot|perimeterx/i

/**
 * Fetches one public page if robots.txt allows it and it was not read in this
 * run. Returns { ok, status, url, html, text } — status: 200, 'robots',
 * 'bloqué', 'déjà lue', 'erreur', or the HTTP code.
 */
async function politeFetch(url) {
  let u
  try { u = new URL(url) } catch (e) { return { ok: false, status: 'url invalide', url } }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, status: 'url invalide', url }
  const host = hostOf(url)
  if (blockedHosts.has(host)) return { ok: false, status: 'bloqué', url }
  const key = u.href.replace(/#.*$/, '')
  // One fetch per page per run: a second request reuses the copy already read.
  if (fetchedThisRun.has(key)) return pageCache.get(key) || { ok: false, status: 'déjà lue', url }
  const robots = await robotsFor(u.origin)
  if (!robotsAllows(robots.rules, u.pathname + u.search)) return { ok: false, status: 'robots', url }
  fetchedThisRun.add(key)
  try {
    const r = await rawGet(key)
    if ([401, 403, 429, 503].includes(r.status) || (r.status === 200 && CHALLENGE.test(r.body.slice(0, 5000)) && r.body.length < 30000)) {
      blockedHosts.add(host)
      return { ok: false, status: 'bloqué', url: key, http: r.status }
    }
    if (r.status < 200 || r.status >= 300) return { ok: false, status: String(r.status), url: key }
    const out = { ok: true, status: 200, url: r.url, html: r.body, text: /xml/i.test(r.type) || /^\s*<\?xml/.test(r.body) ? r.body : htmlToText(r.body), type: r.type }
    pageCache.set(key, out)
    return out
  } catch (e) {
    return { ok: false, status: 'erreur', url: key, error: e.name === 'AbortError' ? 'délai dépassé' : e.message }
  }
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|header|footer|br)\s*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&euro;/g, '€').replace(/&#8364;/g, '€').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;|&#8217;/g, "'")
    .replace(/&[a-z]+;/gi, ' ')
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l.length > 1).join('\n')
}

// Links of a page: [{ href (absolute), text }] on the same site.
function sameSiteLinks(html, baseUrl) {
  const base = new URL(baseUrl); const host = hostOf(baseUrl); const out = []; const seen = new Set()
  for (const m of String(html || '').matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let abs; try { abs = new URL(m[1], base).href.replace(/#.*$/, '') } catch (e) { continue }
    if (hostOf(abs) !== host || seen.has(abs)) continue
    seen.add(abs); out.push({ href: abs, text: htmlToText(m[2]).slice(0, 80) })
  }
  return out
}

const SOCIAL = { facebook: /facebook\.com\/(?!sharer|share|dialog|plugins|tr\b)/i, instagram: /instagram\.com\/[^/?"']+/i, linkedin: /linkedin\.com\/(company|in)\//i, youtube: /youtube\.com\/(channel|c|user|@)/i, tiktok: /tiktok\.com\/@/i }
function socialLinks(html) {
  const out = {}
  for (const m of String(html || '').matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) for (const [k, re] of Object.entries(SOCIAL)) if (!out[k] && re.test(m[1])) out[k] = m[1]
  return out
}

// Sitemap: URLs with lastmod (index sitemaps are followed one level, 3 files max).
async function readSitemap(url, depth = 0) {
  const r = await politeFetch(url)
  if (!r.ok) return { ok: false, status: r.status, urls: [] }
  const body = r.html || ''
  if (/<sitemapindex/i.test(body) && depth === 0) {
    const subs = [...body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map(m => m[1]).slice(0, 3)
    const urls = []
    for (const s of subs) { const x = await readSitemap(s, 1); urls.push(...x.urls) }
    return { ok: true, status: 200, urls: urls.slice(0, 3000) }
  }
  const urls = [...body.matchAll(/<url>([\s\S]*?)<\/url>/gi)].map(m => ({ loc: (m[1].match(/<loc>\s*([^<\s]+)/i) || [])[1], lastmod: (m[1].match(/<lastmod>\s*([^<\s]+)/i) || [])[1] || null })).filter(x => x.loc)
  return { ok: true, status: 200, urls: urls.slice(0, 3000) }
}

const hash = (s) => crypto.createHash('sha256').update(String(s || '')).digest('hex').slice(0, 32)
const resetRun = () => { fetchedThisRun.clear(); blockedHosts.clear(); robotsCache.clear(); pageCache.clear() }

module.exports = { politeFetch, robotsFor, parseRobots, robotsAllows, htmlToText, sameSiteLinks, socialLinks, readSitemap, hostOf, hash, resetRun }
