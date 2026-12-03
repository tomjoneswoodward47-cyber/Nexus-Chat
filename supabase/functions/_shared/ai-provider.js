// Open-source AI provider for the Edge Functions.
//
// The AI features run on a fully open-source stack and need no proprietary
// credentials. By default they use the built-in, dependency-free generators in
// this module, which run inside the Edge Function with no network call and no
// API key. An operator who wants a larger model can self-host an open-source,
// OpenAI-compatible runtime (Ollama, llama.cpp, vLLM, ...) and point AI_API_URL
// at it; AI_API_KEY stays optional and is only sent when it is set. Because no
// secret is required, a missing credential can never fail the request.

export const DEFAULT_AI_MODEL = 'llama3.2'
export const MAX_BIO_LENGTH = 300

// Reads the runtime environment without referencing its globals directly, so
// the module works on the Deno Edge runtime and under Node test runs alike.
function ambientEnv() {
  const runtime = globalThis
  try {
    const deno = runtime.Deno
    if (deno && deno.env && typeof deno.env.toObject === 'function') return deno.env.toObject()
  } catch { /* not running on the Deno runtime */ }
  try {
    if (runtime.process && runtime.process.env) return runtime.process.env
  } catch { /* no ambient environment available */ }
  return {}
}

// Resolves the provider. It never returns null: with no AI_API_URL the caller
// falls back to the built-in generator, so an absent secret is not an error.
export function resolveAiProvider(env = ambientEnv()) {
  const read = (key) => String((env && env[key]) || '').trim()
  const configuredBase = read('AI_API_URL')
  return {
    baseUrl: configuredBase.replace(/\/+$/, ''),
    model: read('AI_MODEL') || DEFAULT_AI_MODEL,
    key: read('AI_API_KEY'),
    remote: Boolean(configuredBase),
  }
}

// Request headers for an OpenAI-compatible server. Authorization is only added
// when a key is configured, so self-hosted runtimes that need no key work
// out of the box.
export function providerHeaders(ai) {
  const headers = { 'Content-Type': 'application/json' }
  if (ai && ai.key) headers.Authorization = `Bearer ${ai.key}`
  return headers
}

// ---- Built-in open-source generators --------------------------------------

function cleanText(value, max) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function endSentence(text) {
  if (!text) return ''
  return /[.!?]$/.test(text) ? text : `${text}.`
}

function joinNaturally(items) {
  if (items.length <= 1) return items[0] || ''
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function clampBio(text) {
  const value = cleanText(text, MAX_BIO_LENGTH * 2)
  if (value.length <= MAX_BIO_LENGTH) return value
  const cut = value.slice(0, MAX_BIO_LENGTH - 1)
  const boundary = cut.lastIndexOf(' ')
  const body = boundary > 100 ? cut.slice(0, boundary) : cut
  return `${body.replace(/[.,;:!?\s]+$/, '')}.`
}

// Writes a short first-person bio from the same inputs the model would receive:
// the member's name, their interests and any rough draft. Output stays under
// MAX_BIO_LENGTH characters with no hashtags or emojis.
export function composeBio({ name = '', interests = [], draft = '' } = {}) {
  const cleanInterests = (Array.isArray(interests) ? interests : [])
    .map((item) => cleanText(item, 60))
    .filter(Boolean)
    .slice(0, 6)
  const draftText = cleanText(draft, MAX_BIO_LENGTH)
  const firstName = cleanText(name, 120).split(' ')[0]

  const sentences = []
  if (draftText) sentences.push(endSentence(draftText))
  if (cleanInterests.length) sentences.push(`I'm into ${joinNaturally(cleanInterests)}.`)
  if (!sentences.length) {
    sentences.push(firstName ? `Hi, I'm ${firstName}.` : "Hi, I'm new here.")
    sentences.push('Message me and tell me what you enjoy.')
  }
  return clampBio(sentences.join(' '))
}

