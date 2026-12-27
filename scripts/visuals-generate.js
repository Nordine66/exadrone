#!/usr/bin/env node
// Génère les visuels de test (Partie 5) avec Google Vertex AI.
// Authentification : gcloud Application Default Credentials (gcloud auth application-default login),
// projet lu dans .env.local (GOOGLE_CLOUD_PROJECT). Aucune clé API ni fichier de compte de service.
//   node scripts/visuals-generate.js            → tout ce qui manque
//   node scripts/visuals-generate.js photos     → seulement les 4 photos
//   (étapes : photos, videos, avatars, loop)
// Aucun secret n'est affiché. Plafond dur : 15 € (compté en dollars, donc plus strict).
// Les fichiers bruts restent dans .private-refs/out/ (jamais publiés) ;
// seules les versions WebP / MP4 finales sont copiées dans preview/visuels/ et admin/avatars/.
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const REFS = path.join(ROOT, '.private-refs')
const RAW = path.join(REFS, 'out')
const PUB = path.join(ROOT, 'images', 'illustrations')
const PUB_VIDEO = path.join(ROOT, 'preview', 'visuels')
const AVA = path.join(ROOT, 'admin', 'avatars')
const LEDGER = path.join(RAW, 'ledger.json')
const BUDGET = Number(process.env.VISUALS_BUDGET || 20) // € (comparé à des dollars : marge de sécurité)
// Crédits Google Cloud valables jusqu'au 13/02/2027 : après, plus aucune génération.
const CREDIT_END = new Date('2027-02-13T23:59:59+01:00')

// Tarifs publics, en dollars. Image : coût calculé sur les jetons réellement facturés.
const IMAGE_MODEL = 'gemini-3.1-flash-image'
const IMAGE_PRICE = { inPerMTok: 0.5, outPerMTok: 60, outTokens: { '1K': 1120, '2K': 1680 } }
const VIDEO_MODEL = 'veo-3.1-fast-generate-001'
const VIDEO_USD_PER_SECOND = 0.15 // estimation prudente (vidéo sans son), à confirmer dans Facturation
const VIDEO_REGION = 'us-central1'

function envLocal(name) {
  if (process.env[name]) return process.env[name]
  const line = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split('\n').find((l) => l.startsWith(name + '='))
  return line ? line.slice(name.length + 1).trim().replace(/^["']|["']$/g, '') : ''
}
let PROJECT = ''
let LOCATION = 'global'
let tokenCache = { value: '', at: 0 }
function accessToken() {
  if (tokenCache.value && Date.now() - tokenCache.at < 30 * 60 * 1000) return tokenCache.value
  const { execFileSync } = require('child_process')
  tokenCache = { value: execFileSync('gcloud', ['auth', 'application-default', 'print-access-token'], { encoding: 'utf8' }).trim(), at: Date.now() }
  return tokenCache.value
}

const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : { spent: 0, calls: [] }
function charge(label, cost) {
  ledger.spent = Math.round((ledger.spent + cost) * 10000) / 10000
  ledger.calls.push({ label, cost, at: new Date().toISOString() })
  fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))
}
function canSpend(cost) { return ledger.spent + cost <= BUDGET }

const NO_TEXT = 'Absolutely no text, no letters, no numbers, no logos, no signs, no brand names anywhere in the image, including on the drone and on the buildings. No people, no cars, no licence plates.'
const PHOTO = 'Photorealistic professional photograph, full-frame camera, natural daylight, true-to-life colours, documentary style, sharp focus.'

const PHOTOS = [
  {
    id: 'spray-sr-facade',
    ref: 'spray_sr.png',
    alt: 'Illustration générée par IA : drone de nettoyage pulvérisant une façade d\'immeuble en pierre (image non réelle, pas un chantier Exadrone)',
    prompt: `${PHOTO} A large hexacopter cleaning drone hovers about 3 meters in front of the façade of a typical French four-storey residential building (cream limestone, tall windows with grey shutters, wrought-iron balconies) in a French town. The drone must look exactly like the reference image: six black carbon arms with large black two-blade propellers, a plain blue and white central canopy, black landing gear, a vertical black rod under the body ending in a horizontal metal spray bar with four black nozzles. The spray bar projects a fine mist of water onto the stone; the wetted area is slightly darker. A thin flexible supply hose hangs from the drone down to the ground. Realistic scale: the drone is about 1.5 m wide. Three-quarter view from the street, the façade fills most of the frame. ${NO_TEXT}`,
  },
  {
    id: 'spray-sr-toiture',
    ref: 'spray_sr.png',
    alt: 'Illustration générée par IA : drone de nettoyage au-dessus d\'une toiture en tuiles du sud de la France (image non réelle, pas un chantier Exadrone)',
    prompt: `${PHOTO} A large hexacopter cleaning drone hovers about 2 meters above the terracotta canal-tile (tuiles canal) roof of a house in the south of France, Mediterranean light, blue sky, pine trees and other tiled roofs in the background. The drone must look exactly like the reference image: six black carbon arms with large black two-blade propellers, a plain blue and white central canopy, black landing gear, a vertical black rod ending in a horizontal metal spray bar with four black nozzles. The spray bar projects a fine mist of water onto the tiles; the wetted tiles are slightly darker and some lichen is visible on the dry part. A thin flexible supply hose hangs from the drone down to the ground. Realistic scale: the drone is about 1.5 m wide. Elevated three-quarter view. ${NO_TEXT}`,
  },
  {
    id: 'matrice-4e-inspection',
    ref: 'm4e.png',
    alt: 'Illustration générée par IA : drone d\'inspection survolant une toiture (image non réelle, pas un chantier Exadrone)',
    prompt: `${PHOTO} A compact grey foldable enterprise survey drone inspects the slate and tile roof of a French building from about 4 meters away. The drone must look exactly like the reference image: light grey body, four grey arms with black propellers with orange tips, a front gimbal carrying a multi-lens camera block (three lenses side by side). Realistic scale: the drone is about 40 cm wide, small compared with the roof. Soft morning light, chimneys and roof details visible, slight motion blur on the propellers. ${NO_TEXT}`,
  },
  {
    id: 'air-3s-solaire',
    ref: 'air3s.png',
    alt: 'Illustration générée par IA : petit drone au-dessus de panneaux solaires sur un toit industriel (image non réelle, pas un chantier Exadrone)',
    prompt: `${PHOTO} A small grey foldable camera drone flies about 3 meters above rows of solar panels covering the flat roof of an industrial warehouse in France. The drone must look exactly like the reference image: grey body, four grey arms, black propellers with orange tips, a front gimbal with a dual camera. Realistic scale: the drone is about 30 cm wide, much smaller than one panel row. Clear afternoon light, reflections on the panels, industrial roof edge and countryside in the distance. ${NO_TEXT}`,
  },
]

PHOTOS.push(
  {
    id: 'spray-sr-vitres',
    ref: 'spray_sr.png',
    alt: 'Illustration générée par IA : drone de nettoyage devant la façade vitrée d\'un immeuble de bureaux (image non réelle, pas un chantier Exadrone)',
    prompt: `${PHOTO} A large hexacopter cleaning drone hovers about 3 meters in front of the glass curtain-wall façade of a modern five-storey office building in a French business district. The drone must look exactly like the reference image: six black carbon arms with large black two-blade propellers, a plain blue and white central canopy, black landing gear, a vertical black rod ending in a horizontal metal spray bar with four black nozzles. The spray bar projects a fine mist of water onto the glass panels; the wetted glass shows water sheeting. A thin flexible supply hose hangs from the drone down to the ground. Realistic scale: the drone is about 1.5 m wide. Bright overcast daylight, reflections of the sky in the glass, three-quarter view from below. ${NO_TEXT}`,
  },
  {
    id: 'matrice-4e-cartographie',
    ref: 'm4e.png',
    alt: 'Illustration générée par IA : drone de cartographie survolant un chantier et des bâtiments (image non réelle, pas un chantier Exadrone)',
    prompt: `${PHOTO} A compact grey foldable enterprise survey drone flies a mapping mission about 40 meters above a French construction site next to a few buildings with grey and terracotta roofs, seen from a higher elevated viewpoint behind and above the drone so that the site below is visible. The drone must look exactly like the reference image: light grey body, four grey arms with black propellers with orange tips, a gimbal under the nose with a multi-lens camera block (three lenses side by side) pointing straight down. Realistic scale: the drone is about 40 cm wide. Earthworks, a crane, stacked materials and roads visible below, soft morning light. ${NO_TEXT}`,
  },
)

const VIDEOS = [
  { id: 'spray-sr-facade', from: 'spray-sr-facade', seconds: 6, prompt: 'Animate this photo as a realistic, steady 6-second shot. The drone hovers in place with spinning propellers and gently moves sideways along the façade while the fine water mist sprays onto the stone. Camera almost static, slight handheld feel. Silent: no dialogue, no music, only faint propeller hum and spray noise. Do not add any text or logo.' },
  { id: 'air-3s-solaire', from: 'air-3s-solaire', seconds: 6, prompt: 'Animate this photo as a realistic, smooth 6-second shot. The drone flies slowly forward above the rows of solar panels, propellers spinning, light reflections shifting on the panels. Camera follows smoothly. Silent: no dialogue, no music, only faint propeller hum. Do not add any text or logo.' },
]

const AVATAR_STYLE = 'Stylized 3D character portrait in a modern animated-film style: soft global illumination, subsurface skin shading, slightly large expressive eyes, friendly and professional. Head and shoulders, facing the camera, centered, eyes open looking at the viewer, neutral pleasant expression, mouth closed. Plain smooth background in the given colour gradient, no props behind the head. Same art style, lighting and framing for the whole set. No text, no logos.'
const AVATARS = [
  { slug: 'victoria', bg: 'blue (#2563eb) to light sky blue (#38bdf8)', who: 'Victoria, the website reception assistant who answers visitors and books quotes: a woman in her thirties with a light headset microphone, warm smile, navy blazer.' },
  { slug: 'oscar', bg: 'teal (#0d9488) to cyan (#22d3ee)', who: 'Oscar, the competitor watch analyst: a man in his forties with short beard and round glasses, dark green quarter-zip sweater, attentive observant look.' },
  { slug: 'marco', bg: 'violet (#8b5cf6) to indigo (#6366f1)', who: 'Marco, the blog writer and web editor: a man in his thirties with short curly brown hair and light stubble, rust-coloured crew-neck sweater over a white T-shirt, curious creative look.' },
  { slug: 'alice', bg: 'olive green (#65a30d) to lime (#a3e635)', who: 'Alice, the public tender analyst: a woman in her late forties with grey-streaked hair tied in a bun, thin reading glasses, beige cardigan over a white blouse, precise thoughtful look.' },
  { slug: 'chloe', bg: 'pink (#ec4899) to coral (#fb7185)', who: 'Chloé, who contacts town halls by email: a young woman in her twenties with long dark braided hair, bright pink blouse, energetic friendly smile.' },
  { slug: 'hugo', bg: 'emerald (#10b981) to mint (#34d399)', who: 'Hugo, who handles follow-up emails: a man in his thirties with dark skin and a short fade haircut, emerald polo shirt, calm reliable smile.' },
  { slug: 'margaux', bg: 'amber (#f59e0b) to orange (#f97316)', who: 'Margaux, the sales pipeline and figures analyst: a woman in her thirties with an auburn bob, crisp white shirt and a small amber scarf, confident analytical look.' },
  { slug: 'sacha', bg: 'fuchsia (#c026d3) to light orchid (#e879f9)', who: 'Sacha, who prospects building managers (syndics): a person in their late twenties with short platinum hair, charcoal turtleneck, open approachable smile.' },
  { slug: 'max', bg: 'deep navy (#1e3a8a) to warm gold (#d4a017)', who: 'Max, the chief of all the agents who coordinates the team and briefs the founder: a man in his early fifties with short salt-and-pepper hair, neat short grey beard, navy blazer over a light blue open-collar shirt, calm confident leader look.' },
  { slug: 'paul', bg: 'deep amber (#b45309) to sunny yellow (#facc15)', who: 'Paul, who builds partnerships with roofers, solar panel installers and façade companies: a man in his late thirties with short dark-blond hair and a trimmed beard, olive work shirt with rolled-up sleeves over a grey T-shirt, friendly down-to-earth handshake-ready smile.' },
  { slug: 'rose', bg: 'crimson (#be123c) to soft pink (#fda4af)', who: 'Rose, who looks after existing clients and asks them for reviews: a woman in her fifties with short wavy silver hair, small pearl earrings, soft burgundy knit cardigan over a cream top, warm attentive smile.' },
]

// Réessaie sur limite de débit (429, non facturé) : 20 s, 40 s, 80 s.
async function fetchRetry(url, opts) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, opts)
    if (res.status !== 429 || i >= 3) return res
    await new Promise((r) => setTimeout(r, 20000 * 2 ** i))
  }
}
const headers = () => ({ Authorization: `Bearer ${accessToken()}`, 'Content-Type': 'application/json', 'x-goog-user-project': PROJECT })
const errText = async (res) => { const t = await res.text(); try { return `HTTP ${res.status} : ${JSON.parse(t).error.message.slice(0, 200)}` } catch { return `HTTP ${res.status} : ${t.slice(0, 200)}` } }
const part = (f) => ({ inlineData: { mimeType: /\.png$/i.test(f) ? 'image/png' : 'image/jpeg', data: fs.readFileSync(f).toString('base64') } })

async function genImage(_key, label, prompt, refs, out, aspect, size) {
  if (fs.existsSync(out)) return console.log(`= ${label} déjà généré`)
  const estimate = IMAGE_PRICE.outTokens[size] * IMAGE_PRICE.outPerMTok / 1e6 + 0.002
  if (!canSpend(estimate)) throw new Error(`budget : ${ledger.spent.toFixed(2)} dépensés, plafond ${BUDGET}`)
  const host = LOCATION === 'global' ? 'aiplatform.googleapis.com' : `${LOCATION}-aiplatform.googleapis.com`
  const res = await fetchRetry(`https://${host}/v1/projects/${PROJECT}/locations/${LOCATION}/publishers/google/models/${IMAGE_MODEL}:generateContent`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }, ...refs.map(part)] }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect, imageSize: size } } }),
  })
  if (!res.ok) throw new Error(await errText(res))
  const j = await res.json()
  const u = j.usageMetadata || {}
  const cost = ((u.promptTokenCount || 0) * IMAGE_PRICE.inPerMTok + (u.candidatesTokenCount || 0) * IMAGE_PRICE.outPerMTok) / 1e6
  charge(label, cost) // facturé même si le modèle ne renvoie pas d'image
  const img = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)
  if (!img) throw new Error(`pas d'image (${j.candidates?.[0]?.finishReason || 'raison inconnue'})`)
  fs.writeFileSync(out, Buffer.from(img.inlineData.data, 'base64'))
  console.log(`+ ${label} (${cost.toFixed(3)} $, total ${ledger.spent.toFixed(2)} $)`)
}

async function genVideo(_key, label, prompt, image, out, seconds, aspect, resizeMode = 'pad', personGeneration = 'dont_allow') {
  if (fs.existsSync(out)) return console.log(`= ${label} déjà généré`)
  const cost = VIDEO_USD_PER_SECOND * seconds
  if (!canSpend(cost)) throw new Error(`budget : ${ledger.spent.toFixed(2)} dépensés, plafond ${BUDGET}`)
  const base = `https://${VIDEO_REGION}-aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/${VIDEO_REGION}/publishers/google/models/${VIDEO_MODEL}`
  const img = part(image).inlineData
  const res = await fetchRetry(`${base}:predictLongRunning`, {
    method: 'POST', headers: headers(),
    body: JSON.stringify({ instances: [{ prompt, image: { bytesBase64Encoded: img.data, mimeType: img.mimeType } }], parameters: { durationSeconds: seconds, aspectRatio: aspect, resolution: '720p', generateAudio: false, sampleCount: 1, personGeneration, resizeMode } }),
  })
  if (!res.ok) throw new Error(await errText(res))
  const { name } = await res.json()
  charge(label, cost)
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 10000))
    const r = await fetch(`${base}:fetchPredictOperation`, { method: 'POST', headers: headers(), body: JSON.stringify({ operationName: name }) })
    if (!r.ok) throw new Error(await errText(r))
    const op = await r.json()
    if (!op.done) continue
    if (op.error) throw new Error(`vidéo refusée : ${op.error.message}`)
    const v = op.response?.videos?.[0]
    if (!v?.bytesBase64Encoded) throw new Error(`pas de vidéo (${op.response?.raiMediaFilteredReasons?.join(', ') || 'filtrée'})`)
    fs.writeFileSync(out, Buffer.from(v.bytesBase64Encoded, 'base64'))
    return console.log(`+ ${label} (≈ ${cost.toFixed(2)} $, total ${ledger.spent.toFixed(2)} $)`)
  }
  throw new Error('vidéo : délai dépassé (10 min)')
}

// WebP sous un poids maximal (1600 px ≤ 150 Ko, 800 px ≤ 60 Ko) : qualité baissée par paliers.
async function toWebp(src, dest, width, quality = 80, maxBytes = null) {
  const sharp = require('sharp')
  if (!maxBytes) maxBytes = width >= 1200 ? 150 * 1024 : width >= 600 ? 60 * 1024 : 40 * 1024
  for (let q = quality; q >= 30; q -= 5) {
    const buf = await sharp(src).resize({ width, withoutEnlargement: true }).webp({ quality: q, effort: 6 }).toBuffer()
    if (buf.length <= maxBytes || q - 5 < 30) { fs.writeFileSync(dest, buf); return buf.length }
  }
}
function compressVideo(src, dest, extra = []) {
  const { execFileSync } = require('child_process')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, ...extra, '-an', '-c:v', 'libx264', '-crf', '28', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dest])
}

async function main() {
  const only = process.argv[2]
  PROJECT = envLocal('GOOGLE_CLOUD_PROJECT')
  LOCATION = envLocal('GOOGLE_CLOUD_LOCATION') || 'global'
  if (!PROJECT) throw new Error('GOOGLE_CLOUD_PROJECT absent de .env.local')
  const key = null
  if (Date.now() > CREDIT_END.getTime()) throw new Error('Crédits Google Cloud expirés (13/02/2027) : génération arrêtée, les coûts iraient sur la carte bancaire.')
  for (const d of [RAW, PUB, PUB_VIDEO, AVA]) fs.mkdirSync(d, { recursive: true })
  const step = (s) => !only || only === s
  const errors = []
  const attempt = async (label, fn) => { try { await fn() } catch (e) { errors.push(`${label} : ${e.message}`); console.log(`! ${label} : ${e.message}`); if (/HTTP 40[123]|budget/.test(e.message)) throw e } }

  try {
    if (step('photos')) for (const p of PHOTOS) {
      await attempt(p.id, async () => {
        const raw = path.join(RAW, `${p.id}.jpg`)
        await genImage(key, `photo ${p.id}`, p.prompt, [path.join(REFS, p.ref)], raw, '16:9', '2K')
        await toWebp(raw, path.join(PUB, `${p.id}-1600.webp`), 1600)
        await toWebp(raw, path.join(PUB, `${p.id}-800.webp`), 800)
      })
    }
    if (step('videos')) for (const v of VIDEOS) {
      await attempt(`vidéo ${v.id}`, async () => {
        const raw = path.join(RAW, `${v.id}.mp4`)
        await genVideo(key, `vidéo ${v.id}`, v.prompt, path.join(RAW, `${v.from}.jpg`), raw, v.seconds, '16:9')
        compressVideo(raw, path.join(PUB_VIDEO, `${v.id}.mp4`))
      })
    }
    // node scripts/visuals-generate.js avatars max → un seul avatar
    if (step('avatars')) for (const a of AVATARS.filter(x => !process.argv[3] || x.slug === process.argv[3])) {
      await attempt(`avatar ${a.slug}`, async () => {
        const open = path.join(RAW, `avatar-${a.slug}.jpg`)
        const first = AVATARS[0].slug === a.slug ? [] : [path.join(RAW, `avatar-${AVATARS[0].slug}.jpg`)].filter(fs.existsSync)
        const style = first.length ? `${AVATAR_STYLE} Match exactly the art style, lighting, framing and render quality of the reference portrait, but a different character.` : AVATAR_STYLE
        await genImage(key, `avatar ${a.slug}`, `${style} Character: ${a.who} Background: smooth gradient from ${a.bg}.`, first, open, '1:1', '1K')
        const closed = path.join(RAW, `avatar-${a.slug}-blink.jpg`)
        await genImage(key, `avatar ${a.slug} yeux fermés`, 'Edit this image: the character has both eyes gently closed, as in the middle of a natural blink. Change nothing else at all: same pose, same framing, same lighting, same background, same clothes.', [open], closed, '1:1', '1K')
        await toWebp(open, path.join(AVA, `${a.slug}.webp`), 256, 82)
        await toWebp(closed, path.join(AVA, `${a.slug}-blink.webp`), 256, 82)
      })
    }
    if (only === 'loop') { // plus utilisé : version CSS retenue le 27/12/2026
      await attempt('boucle avatar victoria', async () => {
        const raw = path.join(RAW, 'avatar-victoria-loop.mp4')
        await genVideo(key, 'boucle avatar victoria', 'Animate this character portrait as a calm, seamless idle loop: subtle breathing, one natural blink, a very small head tilt, then return exactly to the starting pose so the clip loops. Camera fixed. Silent: no sound, no dialogue. No text.', path.join(RAW, 'avatar-victoria.jpg'), raw, 4, '9:16', 'crop', 'allow_adult')
        compressVideo(raw, path.join(AVA, 'victoria-loop.mp4'), ['-vf', 'crop=in_w:in_w,scale=256:256'])
      })
    }
  } catch (e) {
    console.log(`Arrêt : ${e.message}`)
  }
  console.log(`\nDépense estimée totale : ${ledger.spent.toFixed(2)} $ (plafond ${BUDGET}).`)
  if (errors.length) { console.log('Problèmes :'); errors.forEach((e) => console.log(' - ' + e)) }
}
main()
