// Appels à l'API Telegram pour Max. Le jeton (TELEGRAM_BOT_TOKEN) ne sort
// jamais de ce fichier : il n'est ni journalisé, ni renvoyé, ni mis dans une
// erreur (les erreurs ne gardent que la description renvoyée par Telegram).
'use strict'
const crypto = require('crypto')

const token = () => process.env.TELEGRAM_BOT_TOKEN || ''
const configured = () => !!token()
const allowedChat = () => String(process.env.TELEGRAM_ALLOWED_CHAT_ID || '').trim()

// Secret du webhook (en-tête X-Telegram-Bot-Api-Secret-Token) dérivé du jeton :
// aucune variable de plus à créer, et il change si le jeton change.
function webhookSecret() {
  if (!token()) return ''
  return crypto.createHmac('sha256', token()).update('exadrone-max-webhook-v1').digest('base64url')
}

function verifyWebhook(req) {
  const expected = webhookSecret()
  const got = String(req.headers['x-telegram-bot-api-secret-token'] || '')
  if (!expected || got.length !== expected.length) return false
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected))
}

async function api(method, body, { timeoutMs = 10000 } = {}) {
  if (!token()) throw new Error('TELEGRAM_BOT_TOKEN absent')
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    })
    const j = await r.json().catch(() => ({}))
    if (!j.ok) throw new Error(`Telegram ${method} : ${String(j.description || r.status).slice(0, 200)}`)
    return j.result
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`Telegram ${method} : délai dépassé`)
    throw new Error(String(e.message || e).split(token()).join('***'))
  } finally {
    clearTimeout(timer)
  }
}

// Telegram limite un message à 4 096 caractères.
const cut = (s) => { s = String(s || ''); return s.length > 4000 ? s.slice(0, 3990) + '\n…' : s }
const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function sendMessage(chatId, text, { html = false, buttons = null } = {}) {
  return api('sendMessage', {
    chat_id: chatId, text: cut(text), ...(html ? { parse_mode: 'HTML' } : {}),
    disable_web_page_preview: true,
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {})
  })
}
const editMessage = (chatId, messageId, text, { html = false } = {}) => api('editMessageText', { chat_id: chatId, message_id: messageId, text: cut(text), ...(html ? { parse_mode: 'HTML' } : {}), disable_web_page_preview: true })
const answerCallback = (id, text = '') => api('answerCallbackQuery', { callback_query_id: id, text: String(text).slice(0, 190) })
const typing = (chatId) => api('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {})

function setWebhook(url) {
  return api('setWebhook', { url, secret_token: webhookSecret(), allowed_updates: ['message', 'callback_query'], drop_pending_updates: true, max_connections: 5 })
}
const webhookInfo = () => api('getWebhookInfo', {})
const getMe = () => api('getMe', {})
const setCommands = (commands) => api('setMyCommands', { commands })

module.exports = { configured, allowedChat, webhookSecret, verifyWebhook, sendMessage, editMessage, answerCallback, typing, setWebhook, webhookInfo, getMe, setCommands, escHtml }
