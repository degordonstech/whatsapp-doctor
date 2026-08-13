// whatsapp-doctor tests: npm test
//
// Everything runs offline against a fake fetch, so there are no credentials and
// no network. Plain node:assert, no framework.

import assert from 'node:assert/strict'
import { fakeFetch, graphPath, validTokenHandler, callback } from './fake-fetch.mjs'
import { createGraph, redact } from '../src/graph.mjs'
import { checkToken } from '../src/checks/token.mjs'
import { checkPhoneNumber } from '../src/checks/phone.mjs'
import { checkHealth } from '../src/checks/health.mjs'
import { checkSubscription } from '../src/checks/subscription.mjs'
import { checkTemplates } from '../src/checks/templates.mjs'
import { checkCallbackVerify, checkCallbackDelivery } from '../src/checks/callback.mjs'
import { runChecks } from '../src/index.mjs'
import { renderReport, exitCodeFor } from '../src/report.mjs'
import { loadConfig, parseEnvFile, parseArgs } from '../src/config.mjs'

let passed = 0, failed = 0
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok - ' + name) }
  catch (e) { failed++; process.exitCode = 1; console.error('  FAIL - ' + name + '\n    ' + (e?.message || e)) }
}

const graphWith = (...handlers) => createGraph({ token: 'EAAtest', fetchImpl: fakeFetch(handlers) })
const URL_OK = 'https://example.com/webhook'

console.log('\ntoken\n')

await test('permanent token with both scopes passes', async () => {
  const r = await checkToken({ graph: graphWith(validTokenHandler()), token: 'EAAtest' })
  assert.equal(r.status, 'pass')
})

await test('a temporary token is caught before it expires in production', async () => {
  const soon = Math.floor(Date.now() / 1000) + 3600
  const r = await checkToken({ graph: graphWith(validTokenHandler({ expires_at: soon, type: 'USER' })), token: 'EAAtest' })
  assert.equal(r.status, 'fail')
  assert.match(r.fix, /System User/)
})

await test('a missing scope is named rather than implied', async () => {
  const r = await checkToken({
    graph: graphWith(validTokenHandler({ scopes: ['whatsapp_business_management'] })),
    token: 'EAAtest',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /whatsapp_business_messaging/)
})

await test('an expired token reports Meta code 190 with the right fix', async () => {
  const r = await checkToken({
    graph: graphWith(graphPath('debug_token', { error: { message: 'Session expired', code: 190 } }, 400)),
    token: 'EAAtest',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.fix, /System User token/)
})

console.log('\nphone number\n')

const phoneOk = {
  id: '123', display_phone_number: '+234 800 000 0000', verified_name: 'Test Co',
  code_verification_status: 'VERIFIED', quality_rating: 'GREEN', platform_type: 'CLOUD_API', status: 'CONNECTED',
}

await test('a healthy Cloud API number passes', async () => {
  const r = await checkPhoneNumber({ graph: graphWith(graphPath('123', phoneOk)), phoneNumberId: '123' })
  assert.equal(r.status, 'pass')
})

await test('a number not on Cloud API fails, since sends would break with an unrelated error', async () => {
  const r = await checkPhoneNumber({
    graph: graphWith(graphPath('123', { ...phoneOk, platform_type: 'ON_PREMISE' })),
    phoneNumberId: '123',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /ON_PREMISE/)
})

await test('a red quality rating warns but does not fail', async () => {
  const r = await checkPhoneNumber({
    graph: graphWith(graphPath('123', { ...phoneOk, quality_rating: 'RED' })),
    phoneNumberId: '123',
  })
  assert.equal(r.status, 'warn')
  assert.match(r.fix, /throttled/)
})

await test('a wrong id is explained as the wrong id, not as a permission problem', async () => {
  const r = await checkPhoneNumber({
    graph: graphWith(graphPath('123', { error: { message: 'Unsupported get request.', code: 100 } }, 400)),
    phoneNumberId: '123',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.fix, /Phone number ID/)
})

console.log('\nsend readiness\n')

await test('BLOCKED reports which entity is blocking', async () => {
  const r = await checkHealth({
    graph: graphWith(graphPath('123', {
      health_status: {
        can_send_message: 'BLOCKED',
        entities: [{ entity_type: 'business', id: '9', can_send_message: 'BLOCKED', errors: [{ error_description: 'Business is not verified' }] }],
      },
    })),
    phoneNumberId: '123',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /not verified/)
})

await test('AVAILABLE passes', async () => {
  const r = await checkHealth({
    graph: graphWith(graphPath('123', { health_status: { can_send_message: 'AVAILABLE', entities: [] } })),
    phoneNumberId: '123',
  })
  assert.equal(r.status, 'pass')
})

console.log('\nwebhook subscription\n')

await test('no subscribed app fails, which is the silent-webhook cause', async () => {
  const r = await checkSubscription({ graph: graphWith(graphPath('subscribed_apps', { data: [] })), wabaId: 'W1' })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /never deliver/)
  assert.match(r.fix, /subscribed_apps/)
})

await test('subscribed to someone else\'s app is caught when the app id is known', async () => {
  const r = await checkSubscription({
    graph: graphWith(graphPath('subscribed_apps', { data: [{ whatsapp_business_api_data: { id: '999', name: 'Other App' } }] })),
    wabaId: 'W1', appId: '111',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /not to app 111/)
})

await test('the right app subscribed passes', async () => {
  const r = await checkSubscription({
    graph: graphWith(graphPath('subscribed_apps', { data: [{ whatsapp_business_api_data: { id: '111', name: 'My App' } }] })),
    wabaId: 'W1', appId: '111',
  })
  assert.equal(r.status, 'pass')
})

console.log('\ntemplates\n')

await test('a paused template fails, because it is rejected at send time', async () => {
  const r = await checkTemplates({
    graph: graphWith(graphPath('message_templates', { data: [{ name: 'order_update', status: 'PAUSED' }] })),
    wabaId: 'W1',
  })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /order_update/)
})

await test('approved templates pass', async () => {
  const r = await checkTemplates({
    graph: graphWith(graphPath('message_templates', { data: [{ name: 'hello', status: 'APPROVED' }] })),
    wabaId: 'W1',
  })
  assert.equal(r.status, 'pass')
})

console.log('\ncallback, the part browsers hide from you\n')

await test('a redirect on POST fails, since webhook senders do not follow them', async () => {
  const r = await checkCallbackDelivery({
    callbackUrl: 'https://example.com/webhook',
    fetchImpl: fakeFetch([callback(() => ({ status: 307, headers: { location: 'https://www.example.com/webhook' } }))]),
  })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /redirected/)
  assert.match(r.fix, /apex-to-www/)
})

await test('bot protection is named as bot protection, not as a Meta problem', async () => {
  const r = await checkCallbackDelivery({
    callbackUrl: URL_OK,
    fetchImpl: fakeFetch([callback(() => ({ status: 403, headers: { server: 'cloudflare', 'cf-ray': 'abc123' } }))]),
  })
  assert.equal(r.status, 'fail')
  assert.match(r.fix, /bot protection/i)
  assert.match(r.detail, /Cloudflare/)
})

await test('a 401 with no proxy is left unresolved, not called broken', async () => {
  // Meta signs real deliveries and this probe cannot. A handler that fails
  // closed SHOULD reject it, so calling that a failure would punish the apps
  // that get security right.
  const r = await checkCallbackDelivery({
    callbackUrl: URL_OK,
    fetchImpl: fakeFetch([callback(() => ({ status: 401, headers: { 'content-type': 'application/json' } }))]),
  })
  assert.equal(r.status, 'warn')
  assert.match(r.fix, /X-Hub-Signature-256/)
  assert.match(r.fix, /probably correct/)
  assert.ok(!/bot protection/i.test(r.fix), 'must not blame bot protection with no evidence of a proxy')
})

await test('a hosting platform header alone is not treated as bot protection', async () => {
  // Vercel stamps x-vercel-id on every response. Reading that as a WAF would
  // accuse every healthy Vercel webhook of blocking Meta.
  const r = await checkCallbackDelivery({
    callbackUrl: URL_OK,
    fetchImpl: fakeFetch([callback(() => ({ status: 401, headers: { 'x-vercel-id': 'fra1::abc', 'content-type': 'application/json' } }))]),
  })
  assert.equal(r.status, 'warn')
  assert.ok(!/bot protection/i.test(r.fix), 'a host is not a filter')
})

await test('User-Agent filtering is only claimed when changing it changes the answer', async () => {
  const r = await checkCallbackDelivery({
    callbackUrl: URL_OK,
    fetchImpl: fakeFetch([callback(({ init }) => (
      String(init.headers['User-Agent']).includes('facebookplatform') ? { status: 403 } : { status: 200 }
    ))]),
  })
  assert.equal(r.status, 'fail')
  assert.match(r.fix, /User-Agent/)
})

await test('plain http is rejected before anything else is tried', async () => {
  const r = await checkCallbackDelivery({ callbackUrl: 'http://example.com/hook', fetchImpl: fakeFetch([]) })
  assert.equal(r.status, 'fail')
  assert.match(r.detail, /HTTPS/)
})

await test('a slow but successful endpoint warns about retries', async () => {
  const slow = fakeFetch([callback(async () => ({ status: 200 }))])
  const wrapped = async (u, i) => { await new Promise(r => setTimeout(r, 5100)); return slow(u, i) }
  const r = await checkCallbackDelivery({ callbackUrl: URL_OK, fetchImpl: wrapped })
  assert.equal(r.status, 'warn')
  assert.match(r.fix, /200 first/)
})

await test('a healthy endpoint passes', async () => {
  const r = await checkCallbackDelivery({
    callbackUrl: URL_OK,
    fetchImpl: fakeFetch([callback(() => ({ status: 200 }))]),
  })
  assert.equal(r.status, 'pass')
})

await test('the verify handshake must echo the challenge exactly', async () => {
  const impl = fakeFetch([callback(({ url }) => {
    const challenge = new URL(url).searchParams.get('hub.challenge')
    return { status: 200, body: JSON.stringify({ challenge }) } // wrapped in JSON, a real mistake
  })])
  const r = await checkCallbackVerify({ callbackUrl: URL_OK, verifyToken: 'v', fetchImpl: impl })
  assert.equal(r.status, 'fail')
  assert.match(r.fix, /verbatim/)
})

await test('echoing the challenge as plain text passes', async () => {
  const impl = fakeFetch([callback(({ url }) => ({ status: 200, body: new URL(url).searchParams.get('hub.challenge') }))])
  const r = await checkCallbackVerify({ callbackUrl: URL_OK, verifyToken: 'v', fetchImpl: impl })
  assert.equal(r.status, 'pass')
})

console.log('\nrunner and reporting\n')

await test('a bad token skips Graph checks but still probes the callback', async () => {
  const results = await runChecks({
    token: 'EAAbad',
    phoneNumberId: '123',
    wabaId: 'W1',
    callbackUrl: URL_OK,
    fetchImpl: fakeFetch([
      graphPath('debug_token', { error: { message: 'Invalid', code: 190 } }, 400),
      callback(() => ({ status: 200 })),
    ]),
  })
  const by = Object.fromEntries(results.map(r => [r.id, r]))
  assert.equal(by.token.status, 'fail')
  assert.equal(by.phone.status, 'skip', 'Graph checks must not add noise when the token is dead')
  assert.equal(by['callback-delivery'].status, 'pass', 'the callback probe does not need a token')
})

await test('exit code is 1 when anything failed and 0 otherwise', () => {
  assert.equal(exitCodeFor([{ status: 'pass' }, { status: 'warn' }, { status: 'skip' }]), 0)
  assert.equal(exitCodeFor([{ status: 'pass' }, { status: 'fail' }]), 1)
})

await test('the report never prints a token', () => {
  const text = renderReport([
    { id: 'x', title: 'Thing', status: 'fail', detail: 'token EAAZZZZZZZZZZZZZZZZZZZZZZZZ leaked', fix: 'Authorization: Bearer EAAZZZZZZZZZZZZZZZZZZZZZZZZ' },
  ])
  assert.ok(!text.includes('EAAZZZZZZZZZZZZZZZZZZZZZZZZ'), 'a token reached the report')
  assert.match(text, /redacted/)
})

await test('redact covers bearer headers and query tokens', () => {
  assert.match(redact('access_token=EAAsecretvalue&x=1'), /access_token=\[redacted\]/)
  assert.match(redact('Bearer EAAsecretvalue'), /Bearer \[redacted\]/)
})

console.log('\nconfiguration\n')

await test('.env is parsed, including quotes and comments', () => {
  const env = parseEnvFile('# comment\nA=1\nB="two"\nC=\'three\'\n\nBAD\n')
  assert.deepEqual(env, { A: '1', B: 'two', C: 'three' })
})

await test('flags beat the environment', () => {
  const cfg = loadConfig(['--token', 'fromflag'], {
    env: { WHATSAPP_ACCESS_TOKEN: 'fromenv' },
    readFile: () => { throw new Error('no file') },
  })
  assert.equal(cfg.token, 'fromflag')
})

await test('environment is used when no flag is given', () => {
  const cfg = loadConfig([], {
    env: { WHATSAPP_ACCESS_TOKEN: 'fromenv', WHATSAPP_PHONE_NUMBER_ID: '999' },
    readFile: () => { throw new Error('no file') },
  })
  assert.equal(cfg.token, 'fromenv')
  assert.equal(cfg.phoneNumberId, '999')
})

await test('both --flag value and --flag=value parse', () => {
  const { flags } = parseArgs(['--a', 'one', '--b=two', '--c'])
  assert.equal(flags.a, 'one')
  assert.equal(flags.b, 'two')
  assert.equal(flags.c, true)
})

console.log(`\n${passed} passed, ${failed} failed\n`)
