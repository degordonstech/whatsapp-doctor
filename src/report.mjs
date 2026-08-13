import { redact } from './graph.mjs'

// Plain text, aligned, no decoration that breaks when piped. Colour is used
// only when the output is a real terminal and NO_COLOR is not set.

const useColour = () => process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code, s) => (useColour() ? `\u001b[${code}m${s}\u001b[0m` : s)

const STATUS = {
  pass: { label: 'PASS', colour: '32', weight: 0 },
  warn: { label: 'WARN', colour: '33', weight: 1 },
  fail: { label: 'FAIL', colour: '31', weight: 2 },
  skip: { label: 'SKIP', colour: '90', weight: 0 },
}

// Wrap at a sensible width so long fixes stay readable in a narrow terminal.
function wrap(text, width, indent) {
  const words = String(text).split(/\s+/)
  const lines = []
  let line = ''
  for (const w of words) {
    if (line && (line.length + 1 + w.length) > width) { lines.push(line); line = w }
    else line = line ? `${line} ${w}` : w
  }
  if (line) lines.push(line)
  return lines.map((l, i) => (i === 0 ? l : indent + l)).join('\n')
}

export function renderReport(results, { verbose = false } = {}) {
  const width = Math.min(Math.max(process.stdout.columns || 90, 60), 110)
  const out = []
  out.push('')
  out.push('  whatsapp-doctor')
  out.push('')

  for (const r of results) {
    const s = STATUS[r.status] || STATUS.skip
    const head = `  ${paint(s.colour, s.label.padEnd(4))}  ${r.title}`
    out.push(head)
    if (r.detail) out.push(`        ${wrap(redact(r.detail), width - 10, '        ')}`)
    if (r.fix && r.status !== 'pass') {
      out.push(`        ${paint('36', 'fix')}  ${wrap(redact(r.fix), width - 14, '             ')}`)
    }
    if (verbose && r.data) {
      out.push(`        ${paint('90', redact(JSON.stringify(r.data)).slice(0, 600))}`)
    }
    out.push('')
  }

  const failed = results.filter(r => r.status === 'fail')
  const warned = results.filter(r => r.status === 'warn')
  const passed = results.filter(r => r.status === 'pass')
  const skipped = results.filter(r => r.status === 'skip')

  const parts = [`${passed.length} passed`]
  if (warned.length) parts.push(`${warned.length} warning${warned.length === 1 ? '' : 's'}`)
  if (failed.length) parts.push(`${failed.length} failed`)
  if (skipped.length) parts.push(`${skipped.length} skipped`)
  out.push(`  ${parts.join(', ')}`)

  if (failed.length) {
    out.push('')
    out.push(`  Start with: ${failed[0].title}`)
  } else if (!warned.length && !skipped.length) {
    out.push('')
    out.push('  Nothing wrong on this side. If messages still are not arriving, send')
    out.push('  yourself one from a phone that has never messaged this number before,')
    out.push('  then check your own logs for the delivery.')
  }
  out.push('')
  return out.join('\n')
}

export function exitCodeFor(results) {
  return results.some(r => r.status === 'fail') ? 1 : 0
}
