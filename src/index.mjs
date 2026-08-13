import { createGraph, DEFAULT_VERSION } from './graph.mjs'
import { checkToken } from './checks/token.mjs'
import { checkPhoneNumber } from './checks/phone.mjs'
import { checkHealth } from './checks/health.mjs'
import { checkSubscription } from './checks/subscription.mjs'
import { checkTemplates } from './checks/templates.mjs'
import { checkCallbackVerify, checkCallbackDelivery } from './checks/callback.mjs'

export { createGraph, DEFAULT_VERSION } from './graph.mjs'
export { renderReport, exitCodeFor } from './report.mjs'

// Run every check that the supplied configuration allows.
//
// Order is deliberate. The token is first because a bad token makes every other
// Graph call fail in a way that hides the real problem, so when it fails the
// Graph-dependent checks are skipped rather than adding noise. The callback
// checks still run: they never touch Graph, and a broken callback is worth
// knowing about even when your credentials are wrong.
export async function runChecks(config) {
  const {
    token, phoneNumberId, wabaId, appId, callbackUrl, verifyToken,
    version = DEFAULT_VERSION, fetchImpl = globalThis.fetch,
  } = config

  const results = []

  if (token) {
    const graph = createGraph({ token, version, fetchImpl })
    const tokenResult = await checkToken({ graph, token })
    results.push(tokenResult)

    if (tokenResult.status === 'fail') {
      const reason = 'Skipped because the access token is not usable.'
      results.push(
        { id: 'phone', title: 'Phone number', status: 'skip', detail: reason },
        { id: 'health', title: 'Send readiness', status: 'skip', detail: reason },
        { id: 'subscription', title: 'Webhook subscription', status: 'skip', detail: reason },
        { id: 'templates', title: 'Message templates', status: 'skip', detail: reason },
      )
    } else {
      results.push(await checkPhoneNumber({ graph, phoneNumberId }))
      results.push(await checkHealth({ graph, phoneNumberId }))
      results.push(await checkSubscription({ graph, wabaId, appId }))
      results.push(await checkTemplates({ graph, wabaId }))
    }
  } else {
    const reason = 'No access token supplied.'
    results.push(
      { id: 'token', title: 'Access token', status: 'skip', detail: reason, fix: 'Pass --token or set WHATSAPP_ACCESS_TOKEN.' },
      { id: 'phone', title: 'Phone number', status: 'skip', detail: reason },
      { id: 'health', title: 'Send readiness', status: 'skip', detail: reason },
      { id: 'subscription', title: 'Webhook subscription', status: 'skip', detail: reason },
      { id: 'templates', title: 'Message templates', status: 'skip', detail: reason },
    )
  }

  results.push(await checkCallbackVerify({ callbackUrl, verifyToken, fetchImpl }))
  results.push(await checkCallbackDelivery({ callbackUrl, fetchImpl }))

  return results
}
