import { GraphError } from '../graph.mjs'

// Template state, because outside the 24-hour customer service window a
// template is the only thing you are allowed to send.
//
// A rejected or paused template fails at send time with an error that talks
// about the message, not the template, so people go looking in the wrong place.
export async function checkTemplates({ graph, wabaId }) {
  const id = 'templates'
  const title = 'Message templates'

  if (!wabaId) {
    return { id, title, status: 'skip', detail: 'No WhatsApp Business Account id supplied.' }
  }

  let res
  try {
    res = await graph.get(`${wabaId}/message_templates`, { fields: 'name,status,category,language', limit: 200 })
  } catch (err) {
    if (err instanceof GraphError) {
      return { id, title, status: 'warn', detail: `Could not read templates: ${err.summary}` }
    }
    throw err
  }

  const all = Array.isArray(res?.data) ? res.data : []
  if (all.length === 0) {
    return {
      id, title, status: 'warn',
      detail: 'No message templates exist on this account.',
      fix: 'You can still reply inside the 24-hour window, but you cannot start a conversation or send a notification without an approved template.',
      data: { total: 0 },
    }
  }

  const by = (s) => all.filter(t => String(t.status).toUpperCase() === s)
  const approved = by('APPROVED')
  const rejected = by('REJECTED')
  const pending = by('PENDING')
  const paused = [...by('PAUSED'), ...by('DISABLED')]

  const counts = `${all.length} total, ${approved.length} approved`
  const named = (list) => list.slice(0, 5).map(t => t.name).join(', ') + (list.length > 5 ? `, +${list.length - 5} more` : '')

  if (paused.length) {
    return {
      id, title, status: 'fail',
      detail: `${counts}, but ${paused.length} paused or disabled: ${named(paused)}.`,
      fix: 'A paused template is rejected at send time. Meta pauses templates whose recipients repeatedly block or report them, so fix the content rather than resubmitting the same thing.',
      data: { total: all.length, approved: approved.length, rejected: rejected.length, pending: pending.length, paused: paused.length },
    }
  }
  if (rejected.length) {
    return {
      id, title, status: 'warn',
      detail: `${counts}, ${rejected.length} rejected: ${named(rejected)}.`,
      fix: 'Rejected templates stay in the list and look real in your code. Check the rejection reason in WhatsApp Manager before you rely on one.',
      data: { total: all.length, approved: approved.length, rejected: rejected.length, pending: pending.length },
    }
  }
  if (approved.length === 0) {
    return {
      id, title, status: 'warn',
      detail: `${counts}. ${pending.length} still in review.`,
      fix: 'Nothing is approved yet, so you cannot message anyone outside the 24-hour window.',
      data: { total: all.length, approved: 0, pending: pending.length },
    }
  }

  return {
    id, title, status: 'pass',
    detail: `${counts}${pending.length ? `, ${pending.length} in review` : ''}.`,
    data: { total: all.length, approved: approved.length, pending: pending.length },
  }
}
