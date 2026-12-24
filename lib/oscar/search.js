// Oscar — public search results through the Claude API web search tool.
// One search per call; the result list is read from the tool result blocks
// themselves (real URLs and titles), never from text written by the model.
const { callClaude } = require('../claude')
const { hostOf } = require('./fetcher')
const { MODELS } = require('./config')

// Basic variant on purpose: we only need the raw result list; the dynamic-
// filtering variant would add code-execution tokens for nothing here.
const TOOL = 'web_search_20250305'

function resultsOf(message) {
  const out = []
  for (const b of message?.content || []) {
    if (b.type !== 'web_search_tool_result') continue
    if (!Array.isArray(b.content)) return { error: b.content?.error_code || 'erreur de recherche', results: out }
    b.content.forEach(r => { if (r.type === 'web_search_result' && r.url) out.push({ position: out.length + 1, url: r.url, domain: hostOf(r.url), title: String(r.title || '').slice(0, 200), page_age: r.page_age || null }) })
  }
  return { results: out }
}

async function searchOnce(q, { supabase = null, meter = null } = {}) {
  meter?.guard(0.06)
  const { message, usage, model } = await callClaude({
    agent: 'oscar', model: MODELS.light, supabase, allowPause: true, timeoutMs: 120000,
    params: {
      max_tokens: 2000,
      output_config: { effort: 'low' },
      tools: [{ type: TOOL, name: 'web_search', max_uses: 1, ...(q.user_location ? { user_location: q.user_location } : {}) }],
      messages: [{ role: 'user', content: `Fais exactement une recherche web avec cette requête, mot pour mot : « ${q.query} ». N'en fais pas d'autre. Réponds ensuite seulement « ok ».` }]
    }
  })
  const searches = message?.usage?.server_tool_use?.web_search_requests ?? 1
  meter?.add(usage, searches, model)
  const r = resultsOf(message)
  return { ...q, ...r, searches }
}

// Reviews visible in search: Claude reads the results and must cite them.
// A rating/count is « vérifié » only if the figures appear in the cited text.
async function reviewsLookup(name, domain, { supabase = null, meter = null } = {}) {
  meter?.guard(0.08)
  // Part of the score: Sonnet (Nordine's decision of 24/12/2026).
  const { message, usage, model } = await callClaude({
    agent: 'oscar', model: MODELS.strong, supabase, allowPause: true, timeoutMs: 120000,
    params: {
      max_tokens: 3000,
      output_config: { effort: 'low' },
      tools: [{ type: TOOL, name: 'web_search', max_uses: 1, user_location: { type: 'approximate', country: 'FR', timezone: 'Europe/Paris' } }],
      messages: [{ role: 'user', content: `Fais une seule recherche web : « ${name} ${domain} avis Google ». Puis indique, uniquement si un résultat l'affiche pour cette entreprise précise (fiche Google Business ou page qui la reprend), la note sur 5 et le nombre d'avis, au format exact « NOTE=4,8 ; AVIS=37 », en citant ta source. Si rien n'est visible, réponds « NOTE=inconnue ; AVIS=inconnu ». N'invente rien.` }]
    }
  })
  meter?.add(usage, message?.usage?.server_tool_use?.web_search_requests ?? 1, model)
  const text = (message.content || []).filter(b => b.type === 'text').map(b => b.text).join(' ')
  const cites = (message.content || []).filter(b => b.type === 'text').flatMap(b => b.citations || []).filter(c => c.url)
  const m = text.match(/NOTE\s*=\s*([0-5](?:[.,]\d)?)\s*;\s*AVIS\s*=\s*(\d[\d\s  ]*)/i)
  if (!m) return null
  const rating = Number(m[1].replace(',', '.')), count = Number(m[2].replace(/[\s  ]/g, ''))
  const cited = cites.map(c => String(c.cited_text || '')).join(' ').replace(/[\s  ]/g, '')
  const verified = cited.includes(m[1].replace('.', ',')) || cited.includes(m[1].replace(',', '.'))
  const ok = verified && cited.includes(String(count))
  return { rating, count, source_url: cites[0]?.url || null, status: ok && cites[0]?.url ? 'vérifié' : 'à vérifier' }
}

module.exports = { searchOnce, reviewsLookup, resultsOf, TOOL }
