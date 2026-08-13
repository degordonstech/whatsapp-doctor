// A stand-in for fetch, so the whole tool can be exercised with no network and
// no credentials. Handlers are matched in order and the first one that returns
// something wins, which keeps individual tests short.

export function fakeFetch(handlers) {
  const calls = []

  const impl = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init.method || 'GET').toUpperCase()
    calls.push({ url, method, init })

    for (const handler of handlers) {
      const out = handler({ url, method, init })
      if (out === undefined || out === null) continue

      if (out instanceof Error) throw out

      const status = out.status ?? 200
      const headers = new Headers(out.headers || {})
      const bodyText = typeof out.body === 'string' ? out.body : JSON.stringify(out.body ?? {})

      return {
        ok: status >= 200 && status < 300,
        status,
        headers,
        text: async () => bodyText,
        json: async () => JSON.parse(bodyText),
      }
    }

    throw new Error(`fakeFetch: nothing handled ${method} ${url}`)
  }

  impl.calls = calls
  return impl
}

// Convenience matchers.
export const graphPath = (fragment, body, status = 200) => ({ url }) =>
  url.includes('graph.facebook.com') && url.includes(fragment) ? { status, body } : null

export const anyGraph = (body, status = 200) => ({ url }) =>
  url.includes('graph.facebook.com') ? { status, body } : null

export const callback = (respond) => ({ url, method, init }) =>
  url.includes('graph.facebook.com') ? null : respond({ url, method, init })

export const validTokenHandler = (overrides = {}) => graphPath('debug_token', {
  data: {
    app_id: '1234567890',
    type: 'SYSTEM_USER',
    is_valid: true,
    expires_at: 0,
    scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
    ...overrides,
  },
})
