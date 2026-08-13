// Everything about the callback URL, from the point of view of the thing that
// actually calls it.
//
// Two failures here are invisible from a browser and cost people days.
//
// 1. Redirects. Webhook senders do not follow them. If your apex domain
//    redirects to www (or http to https, or a trailing slash is added), your
//    endpoint looks perfectly healthy in a browser and receives nothing, because
//    the POST dies at the 301 or 307 and is never replayed to the target.
//
// 2. Bot protection. A CDN or WAF in front of your app can allow your own curl
//    from a laptop and block the same POST arriving from a datacenter, judged on
//    IP reputation or TLS fingerprint. You test it, it works, you conclude the
//    problem is Meta.
//
// Both are probed here with redirects left unfollowed, which is the only way to
// see what a webhook sender sees.

const META_UA = 'facebookplatform/1.0 (+http://developers.facebook.com)'
const PLAIN_UA = 'whatsapp-doctor'

// Only things that actually sit in front of an app and can refuse a request
// before your code runs.
//
// Deliberately excludes plain hosting platforms. Vercel, for one, stamps
// x-vercel-id on every single response, so treating it as evidence of a WAF
// turns every healthy Vercel webhook into a false accusation of bot protection.
// A host is not a filter.
function proxySignature(headers) {
  const server = (headers.get('server') || '').toLowerCase()
  const hints = []
  if (server.includes('cloudflare') || headers.get('cf-ray') || headers.get('cf-mitigated')) hints.push('Cloudflare')
  if (server.includes('akamai') || headers.get('x-akamai-request-id')) hints.push('Akamai')
  if (headers.get('x-sucuri-id') || headers.get('x-sucuri-block')) hints.push('Sucuri')
  if (headers.get('x-iinfo') || server.includes('incapsula')) hints.push('Imperva')
  return hints
}

// Does this response look like it came from the application, or from an edge
// that never let the request through? An app answering its own 401 typically
// replies with JSON and its own headers; an edge block is usually an HTML
// challenge page.
function looksLikeAppResponse(headers) {
  const type = (headers.get('content-type') || '').toLowerCase()
  return type.includes('json') || type.includes('text/plain')
}

async function probe(url, { method, headers = {}, body, fetchImpl, timeoutMs = 15000 }) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  try {
    const res = await fetchImpl(url, {
      method,
      headers,
      body,
      redirect: 'manual', // the whole point: see the redirect rather than follow it
      signal: controller.signal,
    })
    return { ok: true, status: res.status, headers: res.headers, ms: Date.now() - started, location: res.headers.get('location') }
  } catch (err) {
    return { ok: false, error: err?.name === 'AbortError' ? `no response within ${timeoutMs}ms` : (err?.message || String(err)), ms: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

// The GET handshake Meta performs when you first save a callback URL.
export async function checkCallbackVerify({ callbackUrl, verifyToken, fetchImpl = globalThis.fetch }) {
  const id = 'callback-verify'
  const title = 'Callback verification'

  if (!callbackUrl) return { id, title, status: 'skip', detail: 'No callback URL supplied.' }
  if (!verifyToken) {
    return {
      id, title, status: 'skip',
      detail: 'No verify token supplied, so the handshake cannot be tested.',
      fix: 'Pass --verify-token to confirm your endpoint answers Meta\'s subscription challenge.',
    }
  }

  const challenge = `whatsapp-doctor-${Math.random().toString(36).slice(2, 10)}`
  const url = new URL(callbackUrl)
  url.searchParams.set('hub.mode', 'subscribe')
  url.searchParams.set('hub.verify_token', verifyToken)
  url.searchParams.set('hub.challenge', challenge)

  const res = await probe(url, { method: 'GET', headers: { 'User-Agent': META_UA }, fetchImpl })
  if (!res.ok) {
    return { id, title, status: 'fail', detail: `Could not reach the endpoint: ${res.error}`, fix: 'Confirm the URL is public and serving over HTTPS.' }
  }
  if (res.status >= 300 && res.status < 400) {
    return {
      id, title, status: 'fail',
      detail: `The verification GET was redirected (${res.status} to ${res.location || 'unknown'}).`,
      fix: 'Point the callback URL straight at the final host. Meta will not follow this redirect.',
    }
  }
  if (res.status !== 200) {
    return {
      id, title, status: 'fail',
      detail: `Verification returned HTTP ${res.status}.`,
      fix: 'Your handler must compare hub.verify_token and echo hub.challenge as plain text with a 200.',
    }
  }

  // A 200 is necessary but not sufficient: it must echo the challenge exactly.
  let text = ''
  try {
    const full = await fetchImpl(url, { method: 'GET', headers: { 'User-Agent': META_UA } })
    text = (await full.text()).trim()
  } catch { /* the status probe already succeeded, so treat this as unknown */ }

  if (text && text !== challenge) {
    return {
      id, title, status: 'fail',
      detail: `Endpoint returned 200 but echoed ${JSON.stringify(text.slice(0, 60))} instead of the challenge.`,
      fix: 'Return hub.challenge verbatim, as plain text, with no JSON wrapper and no quotes. Meta compares it byte for byte.',
    }
  }

  return { id, title, status: 'pass', detail: `Handshake answered correctly in ${res.ms}ms.` }
}

// The POST path, which is where real events arrive.
export async function checkCallbackDelivery({ callbackUrl, fetchImpl = globalThis.fetch }) {
  const id = 'callback-delivery'
  const title = 'Callback delivery'

  if (!callbackUrl) return { id, title, status: 'skip', detail: 'No callback URL supplied.' }

  let parsed
  try { parsed = new URL(callbackUrl) } catch {
    return { id, title, status: 'fail', detail: `Not a valid URL: ${callbackUrl}` }
  }
  if (parsed.protocol !== 'https:') {
    return {
      id, title, status: 'fail',
      detail: `Callback URL uses ${parsed.protocol.replace(':', '')}. Meta requires HTTPS.`,
      fix: 'Serve the endpoint over HTTPS with a certificate from a public CA. Self-signed will not do.',
    }
  }

  // A body shaped like a real event, so a handler that parses before replying
  // behaves the way it would in production.
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '0', changes: [] }] })
  const send = (ua) => probe(callbackUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': ua },
    body,
    fetchImpl,
  })

  const meta = await send(META_UA)
  if (!meta.ok) {
    return {
      id, title, status: 'fail',
      detail: `No response to POST: ${meta.error}`,
      fix: 'The endpoint must accept POST from the public internet. Check DNS, the firewall, and that the host is not blocking non-browser clients.',
    }
  }

  // Redirect: the silent killer.
  if (meta.status >= 300 && meta.status < 400) {
    const target = meta.location || 'an unknown location'
    return {
      id, title, status: 'fail',
      detail: `POST was redirected: HTTP ${meta.status} to ${target}. Webhook senders do not follow redirects, so every event is lost here.`,
      fix: `Register the final URL directly (${target}). This is the classic apex-to-www trap: the endpoint looks fine in a browser because your browser follows the redirect, and delivery fails silently because Meta does not.`,
      data: { status: meta.status, location: meta.location },
    }
  }

  const cdn = proxySignature(meta.headers)

  if (meta.status === 401 || meta.status === 403) {
    // Which of the two causes is this?
    //
    // A CDN or WAF in front of the app is the harder one to find, so its
    // signature decides the diagnosis. Note the discriminator is the headers,
    // not the User-Agent: real bot protection judges the ORIGIN (IP reputation,
    // TLS fingerprint), which is exactly why the same POST succeeds from your
    // laptop and fails from a datacenter. Changing the UA from one machine
    // proves nothing, so it is only reported when it visibly changes the answer.
    const plain = await send(PLAIN_UA)
    const uaChangedIt = plain.ok && plain.status >= 200 && plain.status < 300

    if (cdn.length) {
      return {
        id, title, status: 'fail',
        detail: `POST rejected with HTTP ${meta.status} and ${cdn.join('/')} headers are present, so something in front of your app refused it before your code ran.`,
        fix: `This is bot protection, and it judges the caller by IP reputation and TLS fingerprint rather than anything in the request. That is why the same POST succeeds from your own machine and fails from Meta's servers. Confirm it in the ${cdn[0]} dashboard by filtering the security events for this path around the time of a real message, then either exempt the webhook path or serve it from a subdomain that bypasses the proxy.`,
        data: { status: meta.status, cdn, uaChangedIt },
      }
    }

    if (uaChangedIt) {
      return {
        id, title, status: 'fail',
        detail: `POST was rejected with HTTP ${meta.status} using Meta's User-Agent but accepted with a plain one.`,
        fix: 'Something is filtering by User-Agent. Remove that rule: Meta identifies itself as facebookplatform and will keep being blocked.',
        data: { status: meta.status, uaChangedIt },
      }
    }

    // No proxy in front, and the User-Agent made no difference. This is most
    // likely your own handler refusing an unsigned request, which is correct.
    //
    // Meta signs every real delivery with X-Hub-Signature-256. This probe is
    // deliberately unsigned, because forging a signature would need your app
    // secret. So a webhook that fails closed SHOULD reject it, and reporting
    // that as a fault would punish the apps that get security right. It is
    // reported as unresolved rather than broken, with the way to tell.
    const fromApp = looksLikeAppResponse(meta.headers)
    return {
      id, title, status: 'warn',
      detail: `POST answered HTTP ${meta.status}${fromApp ? ' with an application response' : ''}, and this probe is unsigned.`,
      fix: 'This is probably correct: Meta signs real deliveries with X-Hub-Signature-256, and a handler that fails closed will reject an unsigned probe like this one. Nothing here can tell the difference between that and a blanket auth wall, so confirm it by sending yourself a WhatsApp message and checking your own logs for the delivery. If nothing arrives, make sure the route is public and verifies the signature itself rather than sitting behind auth or an IP allowlist.',
      data: { status: meta.status, unsignedProbe: true },
    }
  }

  if (meta.status >= 500) {
    return {
      id, title, status: 'fail',
      detail: `Endpoint returned HTTP ${meta.status} to a POST.`,
      fix: 'Meta retries a failing endpoint for a while and then stops sending altogether. Fix the error, then send yourself a message to confirm delivery resumes.',
      data: { status: meta.status },
    }
  }

  if (meta.status !== 200) {
    return {
      id, title, status: 'warn',
      detail: `Endpoint answered HTTP ${meta.status} rather than 200.`,
      fix: 'Return 200 quickly for every delivery. Anything else is treated as a failed delivery and retried.',
      data: { status: meta.status },
    }
  }

  // Meta gives you a few seconds and then counts the delivery as failed.
  if (meta.ms > 5000) {
    return {
      id, title, status: 'warn',
      detail: `Endpoint returned 200 but took ${meta.ms}ms.`,
      fix: 'Acknowledge with 200 first and do the work afterwards. Slow responses are recorded as failed deliveries and eventually disable the subscription.',
      data: { ms: meta.ms },
    }
  }

  return {
    id, title, status: 'pass',
    detail: `Accepts POST with 200 in ${meta.ms}ms, no redirect${cdn.length ? `, behind ${cdn.join('/')}` : ''}.`,
    data: { ms: meta.ms, cdn },
  }
}
