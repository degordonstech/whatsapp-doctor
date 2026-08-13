#!/usr/bin/env node
import { loadConfig, HELP } from '../src/config.mjs'
import { runChecks } from '../src/index.mjs'
import { renderReport, exitCodeFor } from '../src/report.mjs'
import { redact } from '../src/graph.mjs'

const config = loadConfig(process.argv.slice(2))

if (config.help) {
  console.log(HELP)
  process.exit(0)
}

const nothingToDo = !config.token && !config.callbackUrl
if (nothingToDo) {
  console.log(HELP)
  console.error('  Nothing to check. Supply at least --token or --callback-url.\n')
  process.exit(2)
}

try {
  const results = await runChecks(config)

  if (config.json) {
    console.log(JSON.stringify({
      checkedAt: new Date().toISOString(),
      version: config.version,
      results: results.map(r => ({
        id: r.id,
        title: r.title,
        status: r.status,
        detail: r.detail ? redact(r.detail) : undefined,
        fix: r.fix ? redact(r.fix) : undefined,
      })),
      summary: {
        passed: results.filter(r => r.status === 'pass').length,
        warned: results.filter(r => r.status === 'warn').length,
        failed: results.filter(r => r.status === 'fail').length,
        skipped: results.filter(r => r.status === 'skip').length,
      },
    }, null, 2))
  } else {
    console.log(renderReport(results, { verbose: config.verbose }))
  }

  // Set the code and let the event loop drain rather than calling
  // process.exit(). Exiting while a socket from the last probe is still closing
  // trips a libuv assertion on Windows and prints a crash after a perfectly
  // good report.
  process.exitCode = exitCodeFor(results)
} catch (err) {
  // An unexpected failure is a bug in this tool, not a diagnosis. Say so
  // plainly rather than dressing it up as a finding.
  console.error(`\n  whatsapp-doctor could not finish: ${redact(err?.message || String(err))}\n`)
  if (process.env.DEBUG) console.error(err)
  process.exitCode = 2
}
