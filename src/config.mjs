import fs from 'node:fs'
import path from 'node:path'
import { DEFAULT_VERSION } from './graph.mjs'

// Configuration comes from flags, then the environment, then a .env file in the
// working directory. Flags win, so you can override one value without editing
// anything.
//
// The .env names match what a WhatsApp project usually already has, so in most
// repositories this runs with no arguments at all.

const ENV_KEYS = {
  token: ['WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_TOKEN', 'META_ACCESS_TOKEN'],
  phoneNumberId: ['WHATSAPP_PHONE_NUMBER_ID', 'PHONE_NUMBER_ID'],
  wabaId: ['WHATSAPP_BUSINESS_ACCOUNT_ID', 'WABA_ID'],
  appId: ['META_APP_ID', 'NEXT_PUBLIC_META_APP_ID', 'FB_APP_ID'],
  callbackUrl: ['WHATSAPP_CALLBACK_URL', 'CALLBACK_URL', 'WEBHOOK_URL'],
  verifyToken: ['WHATSAPP_VERIFY_TOKEN', 'VERIFY_TOKEN'],
}

// A deliberately small .env reader: KEY=value, ignores blanks and comments,
// strips one layer of surrounding quotes. No dependency, no surprises.
export function parseEnvFile(text) {
  const out = {}
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    if (key) out[key] = value
  }
  return out
}

export function parseArgs(argv) {
  const flags = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { rest.push(a); continue }
    const eq = a.indexOf('=')
    if (eq !== -1) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue }
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) flags[key] = true
    else { flags[key] = next; i++ }
  }
  return { flags, rest }
}

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase())

export function loadConfig(argv = [], { env = process.env, cwd = process.cwd(), readFile = fs.readFileSync } = {}) {
  const { flags } = parseArgs(argv)

  let fileEnv = {}
  const envPath = typeof flags.env === 'string' ? flags.env : path.join(cwd, '.env.local')
  const fallback = path.join(cwd, '.env')
  for (const candidate of [envPath, fallback]) {
    try {
      fileEnv = { ...parseEnvFile(readFile(candidate, 'utf8')), ...fileEnv }
    } catch { /* absent is fine */ }
  }

  const pick = (name) => {
    const flagValue = flags[name] ?? flags[camel(name)]
    if (typeof flagValue === 'string' && flagValue) return flagValue
    for (const key of ENV_KEYS[camel(name)] || []) {
      if (env[key]) return env[key]
      if (fileEnv[key]) return fileEnv[key]
    }
    return undefined
  }

  return {
    token: pick('token'),
    phoneNumberId: pick('phone-number-id'),
    wabaId: pick('waba-id'),
    appId: pick('app-id'),
    callbackUrl: pick('callback-url'),
    verifyToken: pick('verify-token'),
    version: (typeof flags.version === 'string' && flags.version) || DEFAULT_VERSION,
    json: Boolean(flags.json),
    verbose: Boolean(flags.verbose),
    help: Boolean(flags.help || flags.h),
  }
}

export const HELP = `
  whatsapp-doctor

  Checks a WhatsApp Cloud API setup and tells you what is actually wrong.

  Usage
    npx whatsapp-doctor [options]

  Options
    --token <token>             Access token. Falls back to WHATSAPP_ACCESS_TOKEN.
    --phone-number-id <id>      The Phone number ID from the API Setup page.
    --waba-id <id>              WhatsApp Business Account id. Needed for the
                                subscription check, which is the one that finds
                                a silent webhook.
    --app-id <id>               Your Meta app id, to confirm the subscription
                                belongs to your app and not someone else's.
    --callback-url <url>        Webhook URL, probed the way Meta would call it.
    --verify-token <token>      Verify token, to test the GET handshake.
    --version <v>               Graph API version. Default ${DEFAULT_VERSION}.
    --env <path>                Read values from this env file.
    --json                      Machine readable output.
    --verbose                   Include the raw data behind each check.
    --help                      This text.

  With no options it reads .env.local then .env from the current directory, so
  inside most WhatsApp projects it runs on its own.

  Exit code is 1 if any check fails, so it works in CI.
`
