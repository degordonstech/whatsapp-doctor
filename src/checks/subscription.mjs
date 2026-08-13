import { GraphError } from '../graph.mjs'

// Is your app actually subscribed to this WhatsApp Business Account?
//
// This is the single most common cause of "my webhook works but no events
// arrive". Setting a callback URL in the App Dashboard only tells Meta where to
// deliver. It does not subscribe anything. Until you POST to
// /{waba-id}/subscribed_apps, no message event will ever be sent, and there is
// no error anywhere to tell you so.
export async function checkSubscription({ graph, wabaId, appId }) {
  const id = 'subscription'
  const title = 'Webhook subscription'

  if (!wabaId) {
    return {
      id, title, status: 'skip',
      detail: 'No WhatsApp Business Account id supplied.',
      fix: 'Pass --waba-id to check whether your app is subscribed. This is the check that catches a silent webhook.',
    }
  }

  let res
  try {
    res = await graph.get(`${wabaId}/subscribed_apps`)
  } catch (err) {
    if (err instanceof GraphError) {
      return {
        id, title, status: 'fail',
        detail: `Could not read subscribed apps: ${err.summary}`,
        fix: 'Confirm the WABA id is right and that the token has whatsapp_business_management for it.',
      }
    }
    throw err
  }

  const apps = Array.isArray(res?.data) ? res.data : []
  if (apps.length === 0) {
    return {
      id, title, status: 'fail',
      detail: 'No app is subscribed to this WhatsApp Business Account, so Meta will never deliver a webhook event for it.',
      fix: `Subscribe the app: POST https://graph.facebook.com/${graph.version}/${wabaId}/subscribed_apps with your access token. Setting the callback URL in the dashboard is not enough on its own.`,
      data: { apps },
    }
  }

  const names = apps.map(a => a.whatsapp_business_api_data?.name || a.whatsapp_business_api_data?.id || a.id).filter(Boolean)

  // When the caller knows its own app id, confirm THIS app is the subscriber.
  // Someone else's app being subscribed looks identical to success otherwise.
  if (appId) {
    const ids = apps.map(a => String(a.whatsapp_business_api_data?.id || a.id))
    if (!ids.includes(String(appId))) {
      return {
        id, title, status: 'fail',
        detail: `This WABA is subscribed to ${apps.length} app(s) (${names.join(', ') || ids.join(', ')}) but not to app ${appId}.`,
        fix: `Subscribe your own app: POST /${wabaId}/subscribed_apps using a token issued for app ${appId}. Events are currently going somewhere else.`,
        data: { apps },
      }
    }
  }

  return {
    id, title, status: 'pass',
    detail: `Subscribed: ${names.join(', ') || `${apps.length} app(s)`}.`,
    data: { apps },
  }
}
