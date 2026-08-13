import { GraphError } from '../graph.mjs'

// Meta's own answer to "can this number send right now".
//
// This is the most direct check in the tool. health_status walks every entity
// in the chain (business, WhatsApp Business Account, phone number, and the
// template if you name one) and reports whether each one is blocking. Most
// people never find this endpoint and debug by sending test messages instead.
export async function checkHealth({ graph, phoneNumberId }) {
  const id = 'health'
  const title = 'Send readiness'

  if (!phoneNumberId) {
    return { id, title, status: 'skip', detail: 'No phone number id supplied.' }
  }

  let res
  try {
    res = await graph.get(phoneNumberId, { fields: 'health_status' })
  } catch (err) {
    if (err instanceof GraphError) {
      // Older API versions do not expose health_status. That is not a failure
      // of the setup, so it is reported as a skip rather than a fault.
      if (err.code === 100) {
        return {
          id, title, status: 'skip',
          detail: 'This API version does not expose health_status.',
          fix: 'Re-run with --version v23.0 or newer to get Meta\'s own send-readiness verdict.',
        }
      }
      return { id, title, status: 'fail', detail: `Could not read health status: ${err.summary}` }
    }
    throw err
  }

  const health = res?.health_status
  if (!health) {
    return { id, title, status: 'skip', detail: 'Meta returned no health status for this number.' }
  }

  const overall = health.can_send_message // AVAILABLE | LIMITED | BLOCKED
  const entities = Array.isArray(health.entities) ? health.entities : []
  const blocking = entities.filter(e => e.can_send_message && e.can_send_message !== 'AVAILABLE')

  const describe = (e) => {
    const who = `${e.entity_type || 'entity'}${e.id ? ` ${e.id}` : ''}`
    const why = (e.errors || []).map(x => x.error_description || x.error_code).filter(Boolean).join('; ')
    return why ? `${who}: ${why}` : `${who}: ${e.can_send_message}`
  }

  if (overall === 'BLOCKED') {
    return {
      id, title, status: 'fail',
      detail: `Meta says this number cannot send. ${blocking.map(describe).join(' | ') || 'No reason given.'}`,
      fix: 'Fix the blocking entity above before anything else. Nothing you change in your own code will make a BLOCKED number send.',
      data: health,
    }
  }
  if (overall === 'LIMITED') {
    return {
      id, title, status: 'warn',
      detail: `Sending is limited. ${blocking.map(describe).join(' | ') || 'No reason given.'}`,
      fix: 'Usually a messaging limit tier or an unverified business. Sends still work but will be capped.',
      data: health,
    }
  }

  return { id, title, status: 'pass', detail: 'Meta reports this number as available to send.', data: health }
}
