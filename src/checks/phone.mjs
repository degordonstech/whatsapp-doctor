import { GraphError } from '../graph.mjs'

const FIELDS = [
  'id', 'display_phone_number', 'verified_name', 'code_verification_status',
  'quality_rating', 'platform_type', 'throughput', 'status',
].join(',')

// What Meta thinks of the number you are sending from.
//
// platform_type is the one people miss. A number registered on the old
// On-Premise API, or never migrated to Cloud, answers configuration reads
// perfectly and then refuses every send. The error you get back does not
// mention the platform at all.
export async function checkPhoneNumber({ graph, phoneNumberId }) {
  const id = 'phone'
  const title = 'Phone number'

  if (!phoneNumberId) {
    return { id, title, status: 'skip', detail: 'No phone number id supplied.' }
  }

  let n
  try {
    n = await graph.get(phoneNumberId, { fields: FIELDS })
  } catch (err) {
    if (err instanceof GraphError) {
      const notFound = err.code === 100 || err.status === 404
      return {
        id, title, status: 'fail',
        detail: `Could not read the phone number: ${err.summary}`,
        fix: notFound
          ? 'Check the phone number id. It is the "Phone number ID" on the API Setup page, not the phone number itself and not the WhatsApp Business Account id.'
          : 'Confirm the token has access to this number through the System User.',
      }
    }
    throw err
  }

  const label = [n.display_phone_number, n.verified_name].filter(Boolean).join(' ') || phoneNumberId
  const problems = []
  const fixes = []

  if (n.platform_type && n.platform_type !== 'CLOUD_API') {
    problems.push(`platform_type is ${n.platform_type}, not CLOUD_API`)
    fixes.push('This number is not on the Cloud API. Register it on Cloud API, or you will keep getting send failures that read like unrelated permission errors.')
  }
  if (n.code_verification_status && n.code_verification_status !== 'VERIFIED') {
    problems.push(`code_verification_status is ${n.code_verification_status}`)
    fixes.push('Complete the phone number verification in WhatsApp Manager.')
  }
  if (n.status && !['CONNECTED', 'VERIFIED'].includes(n.status)) {
    problems.push(`status is ${n.status}`)
    if (n.status === 'PENDING') {
      fixes.push('A PENDING status here is usually the display-name review, which does not block messaging. Check WhatsApp Manager if sends are also failing.')
    } else {
      fixes.push('Open WhatsApp Manager and resolve the number status before debugging anything else.')
    }
  }
  if (n.quality_rating === 'RED') {
    problems.push('quality rating is RED')
    fixes.push('A RED rating means Meta has throttled this number. Sending volume will be capped until it recovers, so slow down and improve message relevance.')
  }

  const detailBase = `${label} (${n.platform_type || 'platform unknown'}, quality ${n.quality_rating || 'unknown'})`
  if (problems.length) {
    const fatal = problems.some(p => p.includes('platform_type') || p.includes('code_verification_status'))
    return {
      id, title, status: fatal ? 'fail' : 'warn',
      detail: `${detailBase}: ${problems.join('; ')}.`,
      fix: fixes.join(' '),
      data: n,
    }
  }

  return { id, title, status: 'pass', detail: `${detailBase} is verified and connected.`, data: n }
}
