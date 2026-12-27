// Accès à Google Vertex AI depuis Vercel, SANS clé : fédération d'identité
// (Workload Identity Federation). Vercel signe un jeton OIDC pour chaque appel
// de fonction ; Google l'échange contre un jeton d'accès du compte de service
// exadrone-vertex (rôle « Vertex AI User » seulement).
// Configuration côté Google Cloud : voir le rapport du 27/12/2026 (pool « vercel »).
// Toutes les valeurs ci-dessous sont publiques (aucun secret) et surchargeables.
'use strict'

const CFG = () => ({
  project: process.env.GOOGLE_CLOUD_PROJECT || 'project-094ca116-14a5-4088-a02',
  projectNumber: process.env.GCP_PROJECT_NUMBER || '652879428970',
  pool: process.env.GCP_WIF_POOL || 'vercel',
  provider: process.env.GCP_WIF_PROVIDER || 'vercel',
  serviceAccount: process.env.GCP_SERVICE_ACCOUNT || 'exadrone-vertex@project-094ca116-14a5-4088-a02.iam.gserviceaccount.com',
  location: process.env.GOOGLE_CLOUD_LOCATION || 'global',
})

// Jeton OIDC de Vercel : en-tête x-vercel-oidc-token de la requête en cours
// (transmis par api/agents/tasks.js), sinon la variable d'environnement.
let requestOidc = ''
function setOidcToken(token) { if (token) requestOidc = String(token) }

let cached = { token: '', exp: 0 }
async function accessToken() {
  if (cached.token && Date.now() < cached.exp - 60000) return cached.token
  const oidc = requestOidc || process.env.VERCEL_OIDC_TOKEN
  if (!oidc) throw new Error('Jeton OIDC Vercel absent (fédération OIDC non disponible pour cet appel)')
  const c = CFG()
  const sts = await fetch('https://sts.googleapis.com/v1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: `//iam.googleapis.com/projects/${c.projectNumber}/locations/global/workloadIdentityPools/${c.pool}/providers/${c.provider}`,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      subject_token: oidc,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    }),
  })
  const stsBody = await sts.json().catch(() => ({}))
  if (!sts.ok) throw new Error(`Google STS ${sts.status} : ${stsBody.error_description || stsBody.error || 'échange refusé'}`)
  const imp = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(c.serviceAccount)}:generateAccessToken`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${stsBody.access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/cloud-platform'], lifetime: '900s' }),
  })
  const impBody = await imp.json().catch(() => ({}))
  if (!imp.ok) throw new Error(`Google IAM ${imp.status} : ${impBody.error?.message || 'emprunt d\'identité refusé'}`)
  cached = { token: impBody.accessToken, exp: new Date(impBody.expireTime).getTime() }
  return cached.token
}

// Tarif public gemini-3.1-flash-image (dollars) : coût calculé sur les jetons facturés.
const IMAGE_MODEL = 'gemini-3.1-flash-image'
const PRICE = { inPerMTok: 0.5, outPerMTok: 60 }

/**
 * Génère une image. refs : [{ mimeType, data(base64) }]. Renvoie { buffer, usd }.
 */
async function generateImage({ prompt, refs = [], aspectRatio = '16:9', imageSize = '2K', timeoutMs = 90000 }) {
  const c = CFG()
  const token = await accessToken()
  const host = c.location === 'global' ? 'aiplatform.googleapis.com' : `${c.location}-aiplatform.googleapis.com`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`https://${host}/v1/projects/${c.project}/locations/${c.location}/publishers/google/models/${IMAGE_MODEL}:generateContent`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }, ...refs.map(r => ({ inlineData: r }))] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio, imageSize } },
      }),
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`Vertex ${res.status} : ${(j.error && j.error.message || '').slice(0, 200)}`)
    const u = j.usageMetadata || {}
    const usd = ((u.promptTokenCount || 0) * PRICE.inPerMTok + (u.candidatesTokenCount || 0) * PRICE.outPerMTok) / 1e6
    const part = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData)
    if (!part) throw Object.assign(new Error(`Vertex : pas d'image (${j.candidates?.[0]?.finishReason || 'raison inconnue'})`), { usd })
    return { buffer: Buffer.from(part.inlineData.data, 'base64'), usd }
  } finally {
    clearTimeout(timer)
  }
}

module.exports = { setOidcToken, accessToken, generateImage, IMAGE_MODEL }
