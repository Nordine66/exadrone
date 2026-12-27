// Publication d'une amélioration d'article STATIQUE (blog/*.html du dépôt).
// Le site ne peut pas modifier ses propres fichiers : la publication passe par
// un commit sur la branche main du dépôt GitHub (API « contents »), que Vercel
// déploie automatiquement (≈ 1 minute). Il faut la variable GITHUB_TOKEN
// (jeton « fine-grained » limité au dépôt, droit Contents : lecture et
// écriture). Le fichier d'origine est gardé dans marco_drafts.previous_version
// pour le bouton « Dépublier ».
const path = require('path')

const REPO = () => process.env.GITHUB_REPO || 'Nordine66/exadrone'
const BRANCH = () => process.env.GITHUB_BRANCH || 'main'

const escAttr = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escText = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const json = (s) => JSON.stringify(String(s || '')).slice(1, -1)
const textOf = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const decode = (s) => String(s || '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")

function replaceOnce(html, re, fn, label) {
  if (!re.test(html)) throw new Error(`Article statique : ${label} introuvable, publication annulée (fichier inchangé)`)
  return html.replace(re, fn)
}

// Questions fréquentes du brouillon : chaque <h3> après le <h2> « Questions
// fréquentes », avec le texte des paragraphes qui le suivent.
function faqFromDraft(body) {
  const start = body.search(/<h2>[^<]*questions fr[ée]quentes[^<]*<\/h2>/i)
  if (start < 0) return []
  const part = body.slice(start).replace(/^<h2>[\s\S]*?<\/h2>/i, '')
  const end = part.search(/<h2>/i)
  const faq = []
  const re = /<h3>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3>|$)/gi
  let m
  while ((m = re.exec(end >= 0 ? part.slice(0, end) : part))) {
    const q = decode(textOf(m[1])); const a = decode(textOf(m[2]))
    if (q && a) faq.push({ q, a })
  }
  return faq
}

// Reconstruit le fichier : même gabarit, même image (légendée « Illustration »),
// mêmes blocs autour ; seuls changent le titre, la meta, le corps, les dates
// et les données structurées qui en dépendent.
function renderStaticArticle(original, draft, today) {
  const title = String(draft.draft_title || '').trim()
  const meta = String(draft.draft_meta || '').trim()
  if (!title || !meta || !draft.draft_html) throw new Error('Brouillon incomplet : publication annulée')
  // Le H1 du brouillon devient le titre de la page ; il ne reste pas dans le corps.
  const body = String(draft.draft_html).replace(/<h1>[\s\S]*?<\/h1>\s*/i, '').trim()
  let html = original
  html = replaceOnce(html, /<title>[\s\S]*?<\/title>/, () => `<title>${escText(title)} | Exadrone Enterprise</title>`, 'balise title')
  html = replaceOnce(html, /<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${escAttr(meta)}">`, 'meta description')
  html = html.replace(/<meta property="og:title" content="[^"]*">/, () => `<meta property="og:title" content="${escAttr(title)} | Exadrone Enterprise">`)
    .replace(/<meta property="og:description" content="[^"]*">/, () => `<meta property="og:description" content="${escAttr(meta)}">`)
    .replace(/<meta name="twitter:title" content="[^"]*">/, () => `<meta name="twitter:title" content="${escAttr(title)} | Exadrone Enterprise">`)
    .replace(/<meta name="twitter:description" content="[^"]*">/, () => `<meta name="twitter:description" content="${escAttr(meta)}">`)
    .replace(/("@type": "Article",[\s\S]*?"headline": ")[^"]*(")/, (m, a, b) => a + json(title) + b)
    .replace(/("@type": "Article",[\s\S]*?"description": ")[^"]*(")/, (m, a, b) => a + json(meta) + b)
    .replace(/("dateModified": ")[^"]*(")/, (m, a, b) => a + today + b)
    .replace(/("position": 3, "name": ")[^"]*(")/, (m, a, b) => a + json(title) + b)
  html = replaceOnce(html, /(<h1 class="article-title">)[\s\S]*?(<\/h1>)/, (m, a, b) => a + escText(decode(textOf(title))) + b, 'titre H1')
  html = html.replace(/(<p class="article-meta">Publié le )([0-9-]+)(?: · Mis à jour le [0-9-]+)?( · Exadrone Enterprise<\/p>)/, (m, a, d, b) => `${a}${d} · Mis à jour le ${today}${b}`)
  // Corps : du <div class="article-body"> au premier </div> (le brouillon n'a
  // pas de <div> : sanitizeHtml les retire).
  html = replaceOnce(html, /(<div class="article-body">)[\s\S]*?(\n?\s*<\/div>)/, (m, a, b) => `${a}\n${body}\n${b.replace(/^\n?/, '')}`, 'corps de l\'article')
  // Données structurées FAQ : refaites d'après le brouillon, ou retirées s'il
  // n'a plus de questions fréquentes (jamais de FAQ absente de la page).
  const faq = faqFromDraft(body)
  const faqRe = /<script type="application\/ld\+json">\s*\{\s*"@context": "https:\/\/schema\.org",\s*"@type": "FAQPage"[\s\S]*?<\/script>\n?/
  const faqBlock = faq.length ? `<script type="application/ld+json">\n${JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }, null, 2)}\n</script>\n` : ''
  if (faqRe.test(html)) html = html.replace(faqRe, () => faqBlock)
  else if (faqBlock) html = html.replace('</head>', () => faqBlock + '</head>')
  // Contrôle final : chaque bloc JSON-LD doit rester valide.
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(m[1])
  return html
}

async function gh(method, url, body) {
  const token = process.env.GITHUB_TOKEN
  if (!token) throw new Error('Publication d\'un article statique impossible : la variable GITHUB_TOKEN n\'est pas configurée dans Vercel (voir le rapport).')
  const r = await fetch(`https://api.github.com/repos/${REPO()}/${url}`, {
    method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'exadrone-marco', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(`GitHub ${r.status} : ${data.message || 'erreur'}`)
  return data
}

const filePath = (slug) => `blog/${path.basename(String(slug))}`

async function readRemote(slug) {
  const data = await gh('GET', `contents/${encodeURI(filePath(slug))}?ref=${encodeURIComponent(BRANCH())}`)
  return { sha: data.sha, content: Buffer.from(data.content || '', 'base64').toString('utf8') }
}

async function writeRemote(slug, content, sha, message) {
  const data = await gh('PUT', `contents/${encodeURI(filePath(slug))}`, {
    message, branch: BRANCH(), sha, content: Buffer.from(content, 'utf8').toString('base64'),
    committer: { name: 'Marco (Exadrone)', email: 'contact@exadrone-enterprise.com' }
  })
  return data.commit && data.commit.sha
}

// Publie : renvoie la version précédente (pour « Dépublier ») et le commit.
async function publishStatic(draft) {
  const today = new Date().toISOString().slice(0, 10)
  const { sha, content } = await readRemote(draft.existing_slug)
  const next = renderStaticArticle(content, draft, today)
  const commit = await writeRemote(draft.existing_slug, next, sha, `Marco : amélioration approuvée de /blog/${draft.existing_slug}`)
  return { previous: { type: 'static', slug: draft.existing_slug, content }, commit }
}

async function restoreStatic(previous) {
  const { sha } = await readRemote(previous.slug)
  return writeRemote(previous.slug, previous.content, sha, `Marco : dépublication, retour à la version précédente de /blog/${previous.slug}`)
}

// Fichier binaire (illustration de Marco) : création, ou remplacement s'il existe.
async function putFile(repoPath, buffer, message) {
  if (!/^images\/blog\/marco-[a-zA-Z0-9-]+-(800|1600)\.webp$/.test(repoPath)) throw new Error('Chemin d\'illustration refusé')
  let sha
  try { sha = (await gh('GET', `contents/${repoPath}?ref=${encodeURIComponent(BRANCH())}`)).sha } catch { sha = undefined }
  const data = await gh('PUT', `contents/${repoPath}`, {
    message, branch: BRANCH(), ...(sha ? { sha } : {}), content: Buffer.from(buffer).toString('base64'),
    committer: { name: 'Marco (Exadrone)', email: 'contact@exadrone-enterprise.com' }
  })
  return data.commit && data.commit.sha
}

module.exports = { renderStaticArticle, publishStatic, restoreStatic, faqFromDraft, putFile }
