// kebab-case, accents removed, at most 60 characters, cut only between two
// words (existing slugs are left untouched — new articles only).
const SLUG_MAX = 60
function generateSlug(text) {
  const full = String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['’]/g, '-')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .replace(/[\s-]+/g, '-')
    .replace(/^-|-$/g, '')
  if (full.length <= SLUG_MAX) return full
  const cut = full.slice(0, SLUG_MAX + 1)
  const lastBreak = cut.lastIndexOf('-')
  return (lastBreak > 0 ? cut.slice(0, lastBreak) : full.slice(0, SLUG_MAX)).replace(/-$/, '')
}
module.exports = { generateSlug, SLUG_MAX }
