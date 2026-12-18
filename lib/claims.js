// Unsourced claims removed from the site (Nordine, 18/12/2026): the
// « 30 à 50 % moins cher qu'un échafaudage » figure has no source. Static
// pages were edited directly; articles stored in Supabase are neutralised at
// display time (api/blog/content.js) until they are rewritten through Marco's
// approval workflow. The database itself is never modified here.
const FACT = "Avec le drone, pas d'échafaudage à monter, moins de matériel d'accès et moins de temps passé sur place."
const CLAIM = /30\s?(?:à|a|-|–)\s?50\s?(?:&nbsp;|\s)?%/i
// One sentence (no tag inside) containing the claim, with its trailing punctuation.
const SENTENCE = /[^.!?<>]*?30\s?(?:à|a|-|–)\s?50\s?(?:&nbsp;|\s)?%[^.!?<>]*[.!?]?/gi

function neutralizeSavingsClaim(html, { replacement = FACT } = {}) {
  if (!html || !CLAIM.test(html)) return html
  let first = true
  let out = String(html).replace(SENTENCE, (m) => {
    const lead = m.match(/^\s*/)[0]
    const r = first && replacement ? `${lead}${replacement}` : ''
    first = false
    return r
  })
  // Blocks left empty by the removal.
  out = out.replace(/<(p|li)(\s[^>]*)?>\s*(<(strong|em|b)>[^<]*<\/\4>\s*)?<\/\1>/gi, (m, tag, attrs, inner) => (inner && /[^:\s]/.test(inner.replace(/<[^>]+>|:/g, '')) ? m : ''))
  return out
}

module.exports = { neutralizeSavingsClaim, SAVINGS_CLAIM_FACT: FACT }
