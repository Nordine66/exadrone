// Paul — polite reader (same rules as Sacha) of public web pages: clear user agent, robots.txt
// respected (« * » and our own token), one read per page per run, no login,
// no cookie, no retry on a block. 401/403/429/503 or a challenge page = the
// site is left alone (« bloqué ») — never bypassed.
const { USER_AGENT, BOT_TOKEN } = require('./config')

const robotsCache = new Map()
const pageCache = new Map()
const blockedHosts = new Set()
const CHALLENGE = /cf-chl|challenge-platform|captcha|are you a robot|access denied|attention required/i

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase() } catch { return null } }

// Une requête par seconde au plus et par site (règle du 30/12/2026).
const nextSlot = new Map()
async function waitTurn(host) {
  if (!host) return
  const now = Date.now(), at = Math.max(now, nextSlot.get(host) || 0)
  nextSlot.set(host, at + 1000)
  if (at > now) await new Promise(r => setTimeout(r, at - now))
}

async function fetchText(url, { timeoutMs = 12000, maxBytes = 1500000 } = {}) {
  await waitTurn(hostOf(url))
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', 'Accept-Language': 'fr-FR,fr;q=0.9' }, redirect: 'follow', signal: ctrl.signal })
    const type = r.headers.get('content-type') || ''
    let body = ''
    if (r.ok && /text|html|xml/.test(type)) body = (await r.text()).slice(0, maxBytes)
    return { status: r.status, url: r.url || url, body, type }
  } catch (e) {
    return { status: 0, url, body: '', error: e.name === 'AbortError' ? 'délai dépassé' : e.message }
  } finally { clearTimeout(t) }
}

// robots.txt groups for « * » and our token; longest matching rule wins.
function parseRobots(txt) {
  const groups = []; let cur = null; let lastWasAgent = false
  for (const raw of String(txt || '').split('\n')) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue
    const i = line.indexOf(':'); if (i < 0) continue
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim()
    if (k === 'user-agent') { if (!lastWasAgent || !cur) { cur = { agents: [], rules: [] }; groups.push(cur) } cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue }
    lastWasAgent = false
    if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', path: v })
  }
  const own = groups.filter(g => g.agents.some(a => a && BOT_TOKEN.includes(a.replace(/\*$/, '')) && a !== '*'))
  const rules = (own.length ? own : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules)
  return { rules }
}
function allowedBy(robots, url) {
  let path; try { const u = new URL(url); path = u.pathname + u.search } catch { return false }
  let best = null
  for (const r of robots.rules) {
    if (!r.path) continue // « Disallow: » vide = tout est permis
    const re = new RegExp('^' + r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'))
    if (re.test(path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r
  }
  return !best || best.allow
}
async function robotsFor(origin) {
  if (robotsCache.has(origin)) return robotsCache.get(origin)
  const r = await fetchText(`${origin}/robots.txt`, { timeoutMs: 8000, maxBytes: 300000 })
  // 4xx = no robots.txt (everything allowed); 5xx / network error = stay away.
  const parsed = r.status >= 200 && r.status < 300 ? parseRobots(r.body) : r.status >= 400 && r.status < 500 ? { rules: [] } : { rules: [{ allow: false, path: '/' }] }
  robotsCache.set(origin, parsed)
  return parsed
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr|section|article|header|footer)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&#64;|&commat;/g, '@')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
}

// Same-site links with their text (contact, mentions légales…).
function sameSiteLinks(html, baseUrl) {
  const out = []; const seen = new Set(); const host = hostOf(baseUrl)
  const re = /<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m
  while ((m = re.exec(String(html || '')))) {
    let abs; try { abs = new URL(m[1], baseUrl).toString() } catch { continue }
    if (!/^https?:/.test(abs) || hostOf(abs) !== host || seen.has(abs)) continue
    seen.add(abs); out.push({ href: abs, text: htmlToText(m[2]).slice(0, 80) })
  }
  return out
}

async function politeFetch(url) {
  if (pageCache.has(url)) return pageCache.get(url)
  const host = hostOf(url)
  let result
  if (!host) result = { ok: false, status: 'adresse invalide', url }
  else if (blockedHosts.has(host)) result = { ok: false, status: 'bloqué', url }
  else {
    const origin = new URL(url).origin
    const robots = await robotsFor(origin)
    if (!allowedBy(robots, url)) result = { ok: false, status: 'interdit par robots.txt', url }
    else {
      const r = await fetchText(url)
      if ([401, 403, 429, 503].includes(r.status) || (r.body && CHALLENGE.test(r.body.slice(0, 5000)) && r.body.length < 30000)) {
        blockedHosts.add(host); result = { ok: false, status: 'bloqué', url }
      } else if (r.status >= 200 && r.status < 300 && r.body) {
        result = { ok: true, status: r.status, url: r.url, html: r.body, text: htmlToText(r.body) }
      } else result = { ok: false, status: r.status || r.error || 'erreur', url }
    }
  }
  pageCache.set(url, result)
  return result
}

function resetRun() { pageCache.clear(); robotsCache.clear(); blockedHosts.clear() }

module.exports = { politeFetch, sameSiteLinks, htmlToText, hostOf, parseRobots, allowedBy, resetRun }
