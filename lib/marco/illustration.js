// Une illustration par article hebdomadaire de Marco (décision du 27/12/2026).
// - Générée le dimanche, dès que le brouillon passe tous les contrôles, avec
//   Vertex AI (lib/vertex.js), puis enregistrée dans le dépôt GitHub
//   (images/blog/marco-<id>-1600.webp et -800.webp) : Vercel la déploie avant lundi.
// - Lundi, si l'image est en ligne, elle est insérée dans l'article avec la
//   légende « Illustration » ; sinon l'article part sans image (jamais bloqué).
// - Mêmes règles que les visuels du site : drone exact (images de référence =
//   nos illustrations déjà publiées), aucun texte, aucun logo, aucune personne
//   reconnaissable, aucun avant/après, jamais présentée comme un chantier réel.
// - Plafond : 0,20 € par image. Après le 13/02/2027 (fin des crédits Google
//   Cloud) : plus aucune génération, un email à Nordine.
'use strict'
const { logActivity } = require('../activity')

const SITE = 'https://exadrone-enterprise.com'
const CREDIT_END = new Date('2027-02-13T23:59:59+01:00')
const MAX_EUR = 0.2
const fileBase = (draft) => `images/blog/marco-${String(draft.id).replace(/[^a-zA-Z0-9-]/g, '')}`

const NO_TEXT = 'Absolutely no text, no letters, no numbers, no logos, no signs, no brand names anywhere in the image. No people, no faces, no cars, no licence plates. Not a before/after comparison.'
const PHOTO = 'Photorealistic professional photograph, full-frame camera, natural light, true-to-life colours, documentary style, sharp focus.'
const SPRAY = 'a large hexacopter cleaning drone that must look exactly like the drone in the reference image: six black carbon arms with large black two-blade propellers, a plain blue and white central canopy, black landing gear, a vertical black rod ending in a horizontal metal spray bar with four black nozzles, a thin flexible supply hose hanging to the ground; about 1.5 m wide'
const MATRICE = 'a compact grey foldable enterprise survey drone that must look exactly like the drone in the reference image: light grey body, four grey arms, black propellers with orange tips, a gimbal with a multi-lens camera block; about 40 cm wide'

// Scène selon le sujet (mots du sujet, du mot-clé et de la page de service).
function sceneFor(draft) {
  const t = `${draft.topic || ''} ${draft.target_keyword || ''} ${draft.service_page || ''}`.toLowerCase()
  const light = ['soft morning light', 'clear afternoon light', 'bright overcast daylight', 'warm late-afternoon light'][(String(draft.id).charCodeAt(0) || 0) % 4]
  if (/inspect|cartograph|photogramm|thermi|relev|diagnost|fuite/.test(t)) return { ref: 'matrice-4e-inspection', label: 'drone d\'inspection au-dessus d\'une toiture', prompt: `${PHOTO} ${light}. ${MATRICE}, inspecting the roof of a French building from a few meters away; chimneys, tiles and gutters visible. ${NO_TEXT}` }
  if (/solaire|photovolta|panneau/.test(t)) return { ref: 'spray-sr-toiture', label: 'drone de nettoyage au-dessus de panneaux solaires', prompt: `${PHOTO} ${light}. ${SPRAY}, hovering about 2 meters above rows of solar panels on a French industrial roof and spraying a fine water mist on them. ${NO_TEXT}` }
  if (/vitre|vitrage|verri|bardage/.test(t)) return { ref: 'spray-sr-vitres', label: 'drone de nettoyage devant une façade vitrée', prompt: `${PHOTO} ${light}. ${SPRAY}, hovering in front of the glass or metal-clad façade of a modern French office building and spraying a fine water mist. ${NO_TEXT}` }
  if (/fa[cç]ade|enduit|pierre|ravalement|mur/.test(t)) return { ref: 'spray-sr-facade', label: 'drone de nettoyage devant une façade', prompt: `${PHOTO} ${light}. ${SPRAY}, hovering about 3 meters in front of the façade of a French residential building and spraying a fine water mist on the wall. ${NO_TEXT}` }
  return { ref: 'spray-sr-toiture', label: 'drone de nettoyage au-dessus d\'une toiture', prompt: `${PHOTO} ${light}. ${SPRAY}, hovering about 2 meters above the tiled roof of a house in France and spraying a fine water mist on the tiles; some moss on the dry part. ${NO_TEXT}` }
}

function altFor(draft) {
  return `Illustration générée par IA : ${sceneFor(draft).label} (image non réelle, pas un chantier Exadrone)`
}

// L'article statique amélioré garde son image actuelle : pas de seconde image.
function needsImage(draft) {
  if (draft.kind === 'amelioration' && /\.html$/.test(String(draft.existing_slug || ''))) return false
  return true
}

async function onGithub(path) {
  const token = process.env.GITHUB_TOKEN
  if (!token) return false
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPO || 'Nordine66/exadrone'}/contents/${path}?ref=${process.env.GITHUB_BRANCH || 'main'}`, {
    method: 'HEAD', headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'exadrone-marco' }
  })
  return r.ok
}

async function creditExpired(supabase, sendEmail) {
  if (Date.now() <= CREDIT_END.getTime()) return false
  const { data: agent } = await supabase.from('agents').select('config').eq('slug', 'marco').single()
  if (!agent?.config?.images_credit_end_notified && sendEmail) {
    await sendEmail({
      subject: 'Marco : génération d\'images arrêtée (fin des crédits Google Cloud)',
      text: 'Les crédits Google Cloud ont expiré le 13 février 2027. Marco ne génère plus aucune image, pour que rien ne soit facturé sur votre carte. Les articles continuent de paraître, sans illustration. Pour relancer les images, il faudra une décision de votre part.',
      html: '<p>Les crédits Google Cloud ont expiré le 13 février 2027. Marco ne génère plus aucune image, pour que rien ne soit facturé sur votre carte.</p><p>Les articles continuent de paraître, sans illustration. Pour relancer les images, il faudra une décision de votre part.</p>'
    })
    await supabase.from('agents').update({ config: { ...(agent?.config || {}), images_credit_end_notified: new Date().toISOString() } }).eq('slug', 'marco')
  }
  return true
}

/**
 * Dimanche : crée l'illustration du brouillon s'il n'en a pas encore.
 * Ne lève jamais d'erreur : renvoie { done | skipped | failed, message }.
 */
async function ensureImage(supabase, draft, { sendEmail = null, deadline = Date.now() + 120000 } = {}) {
  try {
    if (!needsImage(draft)) return { skipped: true, message: 'article statique : image existante conservée' }
    if (await creditExpired(supabase, sendEmail)) return { skipped: true, message: 'crédits Google Cloud expirés : pas d\'image' }
    if (!process.env.GITHUB_TOKEN) return { skipped: true, message: 'GITHUB_TOKEN absent : pas d\'image' }
    const base = fileBase(draft)
    if (await onGithub(`${base}-1600.webp`)) return { done: true, message: 'illustration déjà créée' }
    if (deadline - Date.now() < 90000) return { skipped: true, message: 'pas assez de temps dans ce passage' }
    const scene = sceneFor(draft)
    const refRes = await fetch(`${SITE}/images/illustrations/${scene.ref}-800.webp`)
    const refs = refRes.ok ? [{ mimeType: 'image/webp', data: Buffer.from(await refRes.arrayBuffer()).toString('base64') }] : []
    const vertex = require('../vertex')
    const { buffer, usd } = await vertex.generateImage({ prompt: scene.prompt, refs, imageSize: '2K' })
    if (usd > MAX_EUR) throw new Error(`coût ${usd.toFixed(3)} $ au-dessus du plafond de ${MAX_EUR} €`)
    const sharp = require('sharp')
    const encode = async (width, maxBytes) => {
      for (let q = 80; q >= 30; q -= 5) {
        const out = await sharp(buffer).resize({ width, withoutEnlargement: true }).webp({ quality: q, effort: 5 }).toBuffer()
        if (out.length <= maxBytes || q === 30) return out
      }
    }
    const big = await encode(1600, 150 * 1024)
    const small = await encode(800, 60 * 1024)
    const { putFile } = require('./static-publish')
    await putFile(`${base}-800.webp`, small, `Marco : illustration (800 px) pour « ${draft.draft_title || draft.topic} »`)
    await putFile(`${base}-1600.webp`, big, `Marco : illustration (1600 px) pour « ${draft.draft_title || draft.topic} »`)
    await logActivity(supabase, { agent: 'marco', kind: 'illustration', summary: `Illustration générée (Vertex, ${usd.toFixed(3)} $) pour « ${draft.draft_title || draft.topic} »`, meta: { draft_id: draft.id, usd } })
    return { done: true, message: `illustration créée (${usd.toFixed(3)} $)`, usd }
  } catch (e) {
    await logActivity(supabase, { agent: 'marco', kind: 'illustration_failed', summary: `Illustration non générée pour « ${draft.draft_title || draft.topic} » : ${String(e.message).slice(0, 200)} — l'article paraîtra sans image`, meta: { draft_id: draft.id } }).catch(() => {})
    return { failed: true, message: e.message }
  }
}

/**
 * Lundi : bloc HTML de l'illustration si elle est en ligne, sinon ''.
 */
async function figureHtml(draft) {
  try {
    if (!needsImage(draft)) return ''
    const base = fileBase(draft)
    const r = await fetch(`${SITE}/${base}-800.webp`, { method: 'HEAD' })
    if (!r.ok) return ''
    const alt = altFor(draft).replace(/"/g, '&quot;')
    return `<figure class="landing-figure"><img src="/${base}-1600.webp" srcset="/${base}-800.webp 800w, /${base}-1600.webp 1600w" sizes="(max-width: 860px) 100vw, 800px" alt="${alt}" width="1600" height="893" loading="lazy" decoding="async"><figcaption>Illustration</figcaption></figure>`
  } catch { return '' }
}

// Place l'illustration après « L'essentiel », avant le premier intertitre H2.
function insertFigure(html, figure) {
  if (!figure) return html
  const i = html.search(/<h2[\s>]/i)
  return i < 0 ? `${html}\n${figure}` : `${html.slice(0, i)}${figure}\n${html.slice(i)}`
}

module.exports = { ensureImage, figureHtml, insertFigure, sceneFor, altFor, needsImage, CREDIT_END }
