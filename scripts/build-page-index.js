#!/usr/bin/env node
// Builds lib/data/site-pages.json: the static pages and blog articles that
// exist in the repository (path, H1, title). Marco reads it to check whether a
// topic is already covered before proposing it (duplicate check).
// Run after adding or renaming a static page: node scripts/build-page-index.js
const fs = require('fs')
const path = require('path')
const { isRedirectedSlug } = require('../lib/redirected-articles')

const ROOT = path.join(__dirname, '..')
const clean = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const SKIP = new Set(['cgv.html', 'mentions-legales.html', 'politique-de-confidentialite.html', 'politique-de-cookies.html', 'contact.html'])
// Pages served without .html (rewrites in vercel.json)
const CLEAN = new Set(['solaire', 'nettoyage-toiture', 'nettoyage-facade', 'tarifs', 'faq', 'nettoyage-bardage', 'nettoyage-vitres-hauteur', 'inspection-toiture', 'cartographie-drone', 'nettoyage-drone-perpignan', 'nettoyage-drone-paris'])

function entry(file, urlPath, type) {
  const html = fs.readFileSync(file, 'utf8')
  const h1 = clean((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1])
  const title = clean((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]).replace(/\s*\|\s*Exadrone Enterprise\s*$/i, '')
  return { path: urlPath, type, h1, title }
}

const pages = []
for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.html') && !SKIP.has(f)).sort()) {
  const base = f.replace(/\.html$/, '')
  const urlPath = f === 'index.html' ? '/' : CLEAN.has(base) ? `/${base}` : `/${f}`
  pages.push(entry(path.join(ROOT, f), urlPath, 'page'))
}
for (const f of fs.readdirSync(path.join(ROOT, 'blog')).filter(f => f.endsWith('.html') && f !== 'index.html').sort()) {
  if (isRedirectedSlug(f)) continue
  pages.push(entry(path.join(ROOT, 'blog', f), `/blog/${f}`, 'article'))
}
fs.writeFileSync(path.join(ROOT, 'lib/data/site-pages.json'), JSON.stringify(pages, null, 1) + '\n')
console.log(`${pages.length} pages écrites dans lib/data/site-pages.json`)
