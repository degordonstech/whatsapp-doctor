// Minimal Graph API client.
//
// Meta's errors are the reason this tool exists, so nothing here swallows one.
// Every failure comes back as a structured object with the code, subcode and
// the human message, because the subcode is usually the only part that tells
// you what actually went wrong.

export const DEFAULT_VERSION = 'v23.0'

export class GraphError extends Error {
  constructor(status, body) {
    const e = body?.error || {}
    super(e.message || `Graph request failed with HTTP ${status}`)
    this.name = 'GraphError'
    this.status = status
    this.code = e.code
    this.subcode = e.error_subcode
    this.type = e.type
    this.userTitle = e.error_user_title
    this.userMessage = e.error_user_msg
    this.fbtrace = e.fbtrace_id
  }

  // The one-line form worth showing a user. Meta's `message` is often generic
  // ("Unsupported get request"), so the subcode and user message are appended
  // when present.
  get summary() {
    const bits = [this.message]
    if (this.userMessage && this.userMessage !== this.message) bits.push(this.userMessage)
    const codes = [this.code && `code ${this.code}`, this.subcode && `subcode ${this.subcode}`].filter(Boolean)
    if (codes.length) bits.push(`(${codes.join(', ')})`)
    return bits.join(' ')
  }
}

export function createGraph({ token, version = DEFAULT_VERSION, fetchImpl = globalThis.fetch, timeoutMs = 20000 }) {
  if (!fetchImpl) throw new Error('No fetch available. Node 18 or newer is required.')

  async function get(path, params = {}) {
    const url = new URL(`https://graph.facebook.com/${version}/${String(path).replace(/^\//, '')}`)
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v))
    }

    // AbortSignal.timeout would be tidier but is not on every Node 18 patch
    // release, so this uses a controller that works everywhere.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let res
    try {
      res = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: controller.signal,
      })
    } catch (err) {
      if (err?.name === 'AbortError') throw new Error(`Graph request timed out after ${timeoutMs}ms`)
      throw err
    } finally {
      clearTimeout(timer)
    }

    const text = await res.text()
    let body = null
    try { body = text ? JSON.parse(text) : null } catch { /* non-JSON error page */ }
    if (!res.ok) throw new GraphError(res.status, body)
    return body
  }

  return { get, version }
}

// Tokens turn up in URLs, error bodies and debug output. Redact anything that
// looks like one before it reaches a terminal or a log.
export function redact(value) {
  if (value == null) return value
  return String(value)
    .replace(/\b(EA[A-Za-z0-9]{20,})\b/g, 'EAA...[redacted]')
    .replace(/\b(gh[posu]_[A-Za-z0-9]{20,})\b/g, 'gh*_[redacted]')
    .replace(/(access_token=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(Bearer )\S+/gi, '$1[redacted]')
}
