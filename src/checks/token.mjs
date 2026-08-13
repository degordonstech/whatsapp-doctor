import { GraphError } from '../graph.mjs'

const REQUIRED_SCOPES = ['whatsapp_business_messaging', 'whatsapp_business_management']

// Is the token real, does it expire, and does it hold the two scopes every
// Cloud API call needs?
//
// The expiry line matters more than it looks. The token the App Dashboard shows
// you on day one is a temporary user token that dies in about 24 hours, and
// when it does, sends start failing with an auth error that reads like the
// number was disconnected. A permanent System User token has no expiry.
export async function checkToken({ graph, token }) {
  const id = 'token'
  const title = 'Access token'

  let data
  try {
    const res = await graph.get('debug_token', { input_token: token })
    data = res?.data
  } catch (err) {
    if (err instanceof GraphError) {
      return {
        id, title, status: 'fail',
        detail: `Could not inspect the token: ${err.summary}`,
        fix: err.code === 190
          ? 'The token is invalid or already expired. Generate a new one, and use a System User token rather than the temporary one on the app dashboard.'
          : 'Check that the token belongs to the same app you are calling with.',
      }
    }
    throw err
  }

  if (!data) {
    return { id, title, status: 'fail', detail: 'Meta returned no token data.', fix: 'Regenerate the token and try again.' }
  }
  if (data.is_valid === false) {
    return {
      id, title, status: 'fail',
      detail: 'Meta reports this token as not valid.',
      fix: 'Generate a new System User token with whatsapp_business_messaging and whatsapp_business_management.',
    }
  }

  const scopes = Array.isArray(data.scopes) ? data.scopes : []
  const missing = REQUIRED_SCOPES.filter(s => !scopes.includes(s))
  const expiresAt = Number(data.expires_at || 0)
  const facts = [`type ${data.type || 'unknown'}`, `app ${data.app_id || 'unknown'}`]

  if (missing.length) {
    return {
      id, title, status: 'fail',
      detail: `Token is valid (${facts.join(', ')}) but is missing ${missing.join(' and ')}.`,
      fix: 'Add the missing scopes to the System User and reissue the token. Without whatsapp_business_messaging you can read configuration but never send a message.',
      data: { scopes, expiresAt },
    }
  }

  // expires_at of 0 means it never expires, which is what a System User token
  // looks like and what production should be using.
  if (expiresAt > 0) {
    const when = new Date(expiresAt * 1000)
    const hoursLeft = Math.round((when.getTime() - Date.now()) / 3600000)
    return {
      id, title, status: hoursLeft <= 48 ? 'fail' : 'warn',
      detail: hoursLeft <= 0
        ? `Token expired on ${when.toISOString()}.`
        : `Token expires in about ${hoursLeft} hour${hoursLeft === 1 ? '' : 's'} (${when.toISOString()}).`,
      fix: 'This is a temporary token. Create a System User in Business Settings, give it access to the WhatsApp account, and generate a permanent token with no expiry.',
      data: { scopes, expiresAt },
    }
  }

  return {
    id, title, status: 'pass',
    detail: `Valid and permanent (${facts.join(', ')}), with both required scopes.`,
    data: { scopes, expiresAt },
  }
}
