#!/usr/bin/env node
// Lists every [À COMPLÉTER] left in the public pages, grouped by page.
// Exit code 1 if any remains: run it before deploying the content pages.
//   node scripts/check-a-completer.js          (liste lisible)
//   node scripts/check-a-completer.js --md     (liste Markdown pour RAPPORT.md)
const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..')
const md = process.argv.includes('--md')
const files = [
  ...fs.readdirSync(ROOT).filter(f => f.endsWith('.html')),
  ...fs.readdirSync(path.join(ROOT, 'blog')).filter(f => f.endsWith('.html')).map(f => `blog/${f}`),
  ...fs.readdirSync(path.join(ROOT, 'templates')).filter(f => f.endsWith('.html')).map(f => `templates/${f}`),
  'llms.txt'
]
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/\s+/g, ' ').trim()
let total = 0
for (const f of files) {
  const html = fs.readFileSync(path.join(ROOT, f), 'utf8')
  const hits = []
  const re = /\[\s*À\s*COMPLÉTER[^\]]*\]/gi
  let m
  while ((m = re.exec(html))) {
    const line = html.slice(0, m.index).split('\n').length
    hits.push({ line, what: text(m[0]).replace(/^\[\s*À\s*COMPLÉTER\s*:?\s*/i, '').replace(/\]$/, '').trim() || '(sans précision)' })
  }
  if (!hits.length) continue
  total += hits.length
  if (md) {
    console.log(`\n### ${f} (${hits.length})`)
    hits.forEach(h => console.log(`- [ ] ${h.what} — ligne ${h.line}`))
  } else {
    console.log(`${f} : ${hits.length}`)
    hits.forEach(h => console.log(`  l.${h.line} : ${h.what}`))
  }
}
console.log(md ? `\nTotal : ${total}` : `\nTotal : ${total} [À COMPLÉTER]`)
process.exit(total ? 1 : 0)
