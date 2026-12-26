#!/usr/bin/env node
// Génère les visuels de test (Partie 5) avec la clé Gemini de .env.local.
//   node scripts/visuals-generate.js            → tout ce qui manque
//   node scripts/visuals-generate.js photos     → seulement les 4 photos
//   (étapes : photos, videos, avatars, loop)
// La clé n'est jamais affichée. Plafond dur : 15 € (compté en dollars, donc plus strict).
// Les fichiers bruts restent dans .private-refs/out/ (jamais publiés) ;
// seules les versions WebP / MP4 finales sont copiées dans preview/visuels/ et admin/avatars/.
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const REFS = path.join(ROOT, '.private-refs')
const RAW = path.join(REFS, 'out')
const PUB = path.join(ROOT, 'preview', 'visuels')
const AVA = path.join(ROOT, 'admin', 'avatars')
const LEDGER = path.join(RAW, 'ledger.json')
const BUDGET = 15 // € (comparé à des dollars : marge de sécurité)

// Tarifs publics Gemini (offre payante), en dollars.
const PRICE = {
  'gemini-nano-banana-3': { '1K': 0.0336, '2K': 0.0504, '4K': 0.1 },
  'gemini-omni-1.2-flash': { perSecond720: 0.07 },
}
const IMAGE_MODEL = 'gemini-nano-banana-3'
const VIDEO_MODEL = 'gemini-omni-1.2-flash'

function readKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY
  const line = fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split('\n').find((l) => l.startsWith('GEMINI_API_KEY='))
  return line ? line.slice('GEMINI_API_KEY='.length).trim().replace(/^["']|["']$/g, '') : ''
}

const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : { spent: 0, calls: [] }
function charge(label, cost) {
  ledger.spent = Math.round((ledger.spent + cost) * 10000) / 10000
  ledger.calls.push({ label, cost, at: new Date().toISOString() })
  fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 2))
}
function canSpend(cost) { return ledger.spent + cost <= BUDGET }

const NO_TEXT = 'Absolutely no text, no letters, no logos, no signs, no brand names anywhere in the image, including on the drone and on the buildings. No people.'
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

const VIDEOS = [
  { id: 'spray-sr-facade', from: 'spray-sr-facade', seconds: 6, prompt: 'Animate this photo as a realistic, steady 6-second shot. The drone hovers in place with spinning propellers and gently moves sideways along the façade while the fine water mist sprays onto the stone. Camera almost static, slight handheld feel. Silent: no dialogue, no music, only faint propeller hum and spray noise. Do not add any text or logo.' },
  { id: 'air-3s-solaire', from: 'air-3s-solaire', seconds: 6, prompt: 'Animate this photo as a realistic, smooth 6-second shot. The drone flies slowly forward above the rows of solar panels, propellers spinning, light reflections shifting on the panels. Camera follows smoothly. Silent: no dialogue, no music, only faint propeller hum. Do not add any text or logo.' },
]

const AVATAR_STYLE = 'Stylized 3D character portrait in a modern animated-film style: soft global illumination, subsurface skin shading, slightly large expressive eyes, friendly and professional. Head and shoulders, facing the camera, centered, eyes open looking at the viewer, neutral pleasant expression, mouth closed. Plain smooth background in the given colour gradient, no props behind the head. Same art style, lighting and framing for the whole set. No text, no logos.'
const AVATARS = [
  { slug: 'victoria', bg: 'blue (#2563eb) to light sky blue (#38bdf8)', who: 'Victoria, the website reception assistant who answers visitors and books quotes: a woman in her thirties with a light headset microphone, warm smile, navy blazer.' },
  { slug: 'oscar', bg: 'teal (#0d9488) to cyan (#22d3ee)', who: 'Oscar, the competitor watch analyst: a man in his forties with short beard and round glasses, dark green quarter-zip sweater, attentive observant look.' },
  // Les 6 autres (Marco, Alice, Chloé, Hugo, Margaux, Sacha) seront ajoutés après validation du style.
]

async function call(body, key) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', 'Api-Revision': '2026-05-20' },
    body: JSON.stringify(body),
  })
  const txt = await res.text()
  if (!res.ok) {
    let msg = txt.slice(0, 300)
    try { msg = JSON.parse(txt).error.message.split('.')[0] } catch {}
    throw new Error(`HTTP ${res.status} : ${msg}`)
  }
  const j = JSON.parse(txt)
  for (const s of j.steps || []) {
    if (s.type !== 'model_output') continue
    for (const c of s.content || []) if ((c.type === 'image' || c.type === 'video') && c.data) return Buffer.from(c.data, 'base64')
  }
  throw new Error('réponse sans image ni vidéo')
}
const b64 = (f) => ({ type: 'image', mime_type: /\.png$/i.test(f) ? 'image/png' : 'image/jpeg', data: fs.readFileSync(f).toString('base64') })

async function genImage(key, label, prompt, refs, out, aspect, size) {
  if (fs.existsSync(out)) return console.log(`= ${label} déjà généré`)
  const cost = PRICE[IMAGE_MODEL][size]
  if (!canSpend(cost)) throw new Error(`budget : ${ledger.spent.toFixed(2)} dépensés, plafond ${BUDGET}`)
  const buf = await call({ model: IMAGE_MODEL, input: [{ type: 'text', text: prompt }, ...refs.map(b64)], response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: aspect, image_size: size } }, key)
  fs.writeFileSync(out, buf); charge(label, cost)
  console.log(`+ ${label} (${cost.toFixed(3)} $, total ${ledger.spent.toFixed(2)} $)`)
}
async function genVideo(key, label, prompt, image, out, seconds, aspect) {
  if (fs.existsSync(out)) return console.log(`= ${label} déjà généré`)
  const cost = PRICE[VIDEO_MODEL].perSecond720 * seconds
  if (!canSpend(cost)) throw new Error(`budget : ${ledger.spent.toFixed(2)} dépensés, plafond ${BUDGET}`)
  const buf = await call({ model: VIDEO_MODEL, input: [b64(image), { type: 'text', text: prompt }], response_format: { type: 'video', duration: `${seconds}s`, resolution: '720p', aspect_ratio: aspect } }, key)
  fs.writeFileSync(out, buf); charge(label, cost)
  console.log(`+ ${label} (${cost.toFixed(2)} $, total ${ledger.spent.toFixed(2)} $)`)
}

async function toWebp(src, dest, width, quality = 80) {
  const sharp = require('sharp')
  await sharp(src).resize({ width, withoutEnlargement: true }).webp({ quality }).toFile(dest)
}
function compressVideo(src, dest, extra = []) {
  const { execFileSync } = require('child_process')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, ...extra, '-an', '-c:v', 'libx264', '-crf', '28', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dest])
}

async function main() {
  const only = process.argv[2]
  const key = readKey()
  if (!key) throw new Error('GEMINI_API_KEY absente de .env.local')
  for (const d of [RAW, PUB, AVA]) fs.mkdirSync(d, { recursive: true })
  const step = (s) => !only || only === s
  const errors = []
  const attempt = async (label, fn) => { try { await fn() } catch (e) { errors.push(`${label} : ${e.message}`); console.log(`! ${label} : ${e.message}`); if (/HTTP 402|budget/.test(e.message)) throw e } }

  try {
    if (step('photos')) for (const p of PHOTOS) {
      await attempt(p.id, async () => {
        const raw = path.join(RAW, `${p.id}.jpg`)
        await genImage(key, `photo ${p.id}`, p.prompt, [path.join(REFS, p.ref)], raw, '16:9', '2K')
        await toWebp(raw, path.join(PUB, `${p.id}-1600.webp`), 1600)
        await toWebp(raw, path.join(PUB, `${p.id}-800.webp`), 800, 75)
      })
    }
    if (step('videos')) for (const v of VIDEOS) {
      await attempt(`vidéo ${v.id}`, async () => {
        const raw = path.join(RAW, `${v.id}.mp4`)
        await genVideo(key, `vidéo ${v.id}`, v.prompt, path.join(RAW, `${v.from}.jpg`), raw, v.seconds, '16:9')
        compressVideo(raw, path.join(PUB, `${v.id}.mp4`))
      })
    }
    if (step('avatars')) for (const a of AVATARS) {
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
    if (step('loop')) {
      await attempt('boucle avatar victoria', async () => {
        const raw = path.join(RAW, 'avatar-victoria-loop.mp4')
        await genVideo(key, 'boucle avatar victoria', 'Animate this character portrait as a calm, seamless idle loop: subtle breathing, one natural blink, a very small head tilt, then return exactly to the starting pose so the clip loops. Camera fixed. Silent: no sound, no dialogue. No text.', path.join(RAW, 'avatar-victoria.jpg'), raw, 4, '1:1')
        compressVideo(raw, path.join(AVA, 'victoria-loop.mp4'), ['-vf', 'scale=256:256'])
      })
    }
  } catch (e) {
    console.log(`Arrêt : ${e.message}`)
  }
  console.log(`\nDépense estimée totale : ${ledger.spent.toFixed(2)} $ (plafond ${BUDGET}).`)
  if (errors.length) { console.log('Problèmes :'); errors.forEach((e) => console.log(' - ' + e)) }
}
main()
