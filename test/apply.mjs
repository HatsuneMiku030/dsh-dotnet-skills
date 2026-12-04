/**
 * Loads the plugin entry against a stand-in Cordis context and drives its HTTP
 * surface, so `apply`, the routes, and the tool declaration are exercised
 * without a running DeepSeek Harness.
 *
 * Usage: node test/apply.mjs
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const scratch = await mkdtemp(join(tmpdir(), 'dsh-dotnet-skills-apply-'))
process.env.DSH_HOME = scratch

const { apply, inject, name: pluginName } = await import('../bundle/index.js')

let failures = 0
function check(condition, message) {
  if (condition) return
  failures += 1
  console.error(`FAIL ${message}`)
}

const logs = []
const disposers = []
let route
let tool
let skillProvider
const ctx = {
  logger: {
    info: (message) => logs.push(`info ${message}`),
    warn: (message) => logs.push(`warn ${message}`),
    debug: () => {},
  },
  skills: {
    registerProvider: (create) => {
      const controller = new AbortController()
      skillProvider = create({ signal: controller.signal, invalidate: () => {} })
      return () => controller.abort(new Error('disposed'))
    },
  },
  webServer: {
    register: (definition) => {
      route = definition
      return () => { route = undefined }
    },
  },
  tools: {
    register: (definition) => {
      tool = definition
      return () => { tool = undefined }
    },
  },
  effect: (setup) => {
    const dispose = setup()
    if (typeof dispose === 'function') disposers.push(dispose)
    return dispose
  },
}

/** One fake HTTP exchange against the registered prefix route. */
function exchange(method, pathname, options = {}) {
  return new Promise((resolve, reject) => {
    const listeners = new Map()
    const headers = { host: '127.0.0.1:58228', ...options.headers }
    const req = {
      method,
      url: pathname,
      headers,
      on(event, handler) {
        const list = listeners.get(event) ?? []
        list.push(handler)
        listeners.set(event, list)
        return req
      },
      destroy() {
        reject(new Error('request destroyed'))
      },
    }
    const chunks = { status: 200, headers: {}, body: '' }
    const res = {
      writeHead(status, responseHeaders) {
        chunks.status = status
        chunks.headers = responseHeaders ?? {}
        return res
      },
      end(body) {
        if (body !== undefined) chunks.body += Buffer.isBuffer(body) ? body.toString('utf8') : String(body)
        resolve(chunks)
      },
    }
    const emit = (event, value) => {
      for (const handler of listeners.get(event) ?? []) handler(value)
    }
    route.handler(req, res).then(
      () => { if (chunks.body === '' && chunks.status === 200) resolve(chunks) },
      reject,
    )
    setTimeout(() => {
      if (options.body !== undefined) emit('data', Buffer.from(options.body))
      emit('end')
    }, 0)
  })
}

check(pluginName === 'dotnet-skills', 'plugin name')
check(inject.includes('webServer') && inject.includes('tools'), 'inject covers webServer and tools')

apply(ctx, {})
check(route !== undefined, 'apply registers an HTTP route')
check(route.kind === 'prefix' && route.path === '/dotnet-skills', 'the route is the /dotnet-skills prefix')
check(tool !== undefined, 'apply registers the dotnet_skills tool')

// --- Tool declaration: must satisfy the enforced JSON Schema subset. ---
check(tool.name === 'dotnet_skills', 'tool name')
check(tool.description.length > 80, 'tool description explains when to use it')
check(Object.hasOwn(tool.parameters, 'action') && tool.parameters.action.required === true, 'action is a required parameter')
check(Array.isArray(tool.parameters.plugins.items) === false && tool.parameters.plugins.items.type === 'string', 'plugins is a string array')
check(tool.output.schema.additionalProperties === false, 'tool output rejects undeclared keys')
check(Array.isArray(tool.output.schema.required), 'tool output declares a required array')
// An optional array field must stay absent rather than undefined, or validation fails.
const listResult = await tool.execute({ action: 'list' }, { signal: new AbortController().signal })
check(listResult.ok === true, 'list succeeds before any catalog exists')
const offendingKeys = Object.entries(listResult).filter(([, value]) => value === undefined).map(([key]) => key)
check(offendingKeys.length === 0, `list result has no undefined members (${offendingKeys.join(', ')})`)
const rendered = tool.output.render({ action: 'list' }, listResult)
check(rendered[0].text.includes('dotnet skills'), 'render produces a report')
check(typeof tool.presentCall === 'function', 'tool declares a call presentation')

// --- HTTP surface. ---
const initial = await exchange('GET', '/dotnet-skills/api/state')
check(initial.status === 200, `GET api/state answers 200 (${initial.status})`)
check(/application\/json/.test(initial.headers['content-type']), 'state is served as JSON')
const before = JSON.parse(initial.body)
check(before.ok === true, 'state is ok')
check(typeof before.storage.skillsDir === 'string' && before.storage.skillsDir.startsWith(scratch), 'state points at the throwaway skills root')
check(before.operation === null && before.lastError === null, 'idle state reports no operation or error')

// An explicit refresh reads upstream, so a fresh profile gets a catalog.
const refreshed = await exchange('POST', '/dotnet-skills/api/refresh', { body: '{}' })
check(refreshed.status === 200, `POST api/refresh answers 200 (${refreshed.status})`)
const envelope = JSON.parse(refreshed.body)
check(envelope.ok === true, 'refresh reports ok')
check(envelope.state !== undefined, 'a successful action wraps its result in a state field')
const parsed = envelope.state
check(/^[0-9a-f]{7}$/.test(parsed.source.shortCommit ?? ''), `refresh records the upstream commit (${parsed.source.shortCommit})`)
check(parsed.summary.totalPlugins === 17, `state lists the 17 upstream groups (${parsed.summary.totalPlugins})`)
check(Array.isArray(parsed.plugins) && parsed.plugins.length === 17, 'state carries the plugin list')
check(parsed.plugins.every((plugin) => plugin.title === undefined), 'state leaks no internal fields')
check(parsed.plugins.some((plugin) => plugin.id === 'dotnet-test' && plugin.skillCount === 24), 'dotnet-test lists its 24 skills')

const index = await exchange('GET', '/dotnet-skills/')
check(index.status === 200, `GET / serves the page (${index.status})`)
check(/text\/html/.test(index.headers['content-type']), 'the page is served as HTML')
check(/dotnet skills/i.test(index.body), 'the page mentions the plugin')

const css = await exchange('GET', '/dotnet-skills/app.css')
check(css.status === 200 && /text\/css/.test(css.headers['content-type']), 'the stylesheet is served')

const js = await exchange('GET', '/dotnet-skills/app.js')
check(js.status === 200 && /javascript/.test(js.headers['content-type']), 'the page script is served')

// Path traversal and unknown paths must not leak files.
for (const probe of ['/dotnet-skills/../package.json', '/dotnet-skills/%2e%2e/package.json', '/dotnet-skills/nope.txt']) {
  const response = await exchange('GET', probe)
  check(response.status === 404, `${probe} is rejected (${response.status})`)
}

// --- The per-conversation switch. ---
const off = await exchange('GET', '/dotnet-skills/api/session?sessionId=session-test')
check(off.status === 200, `GET api/session answers 200 (${off.status})`)
check(JSON.parse(off.body).enabled === false, 'a conversation is switched off by default')
const on = await exchange('POST', '/dotnet-skills/api/session', { body: JSON.stringify({ sessionId: 'session-test', enabled: true }) })
const onBody = JSON.parse(on.body)
check(on.status === 200 && onBody.ok === true && onBody.enabled === true, 'the switch turns on')
const readBack = JSON.parse((await exchange('GET', '/dotnet-skills/api/session?sessionId=session-test')).body)
check(readBack.enabled === true, 'the switch is remembered for that conversation')
const other = JSON.parse((await exchange('GET', '/dotnet-skills/api/session?sessionId=session-other')).body)
check(other.enabled === false, 'another conversation stays off')
const badSwitch = await exchange('POST', '/dotnet-skills/api/session', { body: JSON.stringify({}) })
check(badSwitch.status === 400, `a switch without a session id is a 400 (${badSwitch.status})`)
const offAgain = JSON.parse((await exchange('POST', '/dotnet-skills/api/session', { body: JSON.stringify({ sessionId: 'session-test', enabled: false }) })).body)
check(offAgain.enabled === false, 'the switch turns off again')

// Cross-origin POST is refused before the body is parsed.
const crossOrigin = await exchange('POST', '/dotnet-skills/api/remove', {
  headers: { host: '127.0.0.1:58228', origin: 'https://evil.example' },
  body: JSON.stringify({ ids: ['dotnet-ai'] }),
})
check(crossOrigin.status === 403, `a cross-origin POST is refused (${crossOrigin.status})`)

// A well-formed but pointless removal reports the failure without throwing.
const remove = await exchange('POST', '/dotnet-skills/api/remove', {
  body: JSON.stringify({ ids: ['dotnet-ai'] }),
})
check(remove.status === 200, `POST api/remove answers 200 (${remove.status})`)
const removed = JSON.parse(remove.body)
check(removed.ok === true && removed.results[0].ok === false, 'removing a group that is not installed reports a per-group failure')
check(removed.state !== undefined, 'a failed action still returns the current state')

// An invalid body is a 400, not a crash.
const bad = await exchange('POST', '/dotnet-skills/api/install', { body: JSON.stringify({ ids: [] }) })
check(bad.status === 400, `an empty install request is a 400 (${bad.status})`)

for (const dispose of disposers.reverse()) dispose()
check(route === undefined && tool === undefined, 'cleanup releases the route and the tool')

await rm(scratch, { recursive: true, force: true })
for (const line of logs) console.log(`  log: ${line}`)
console.log(failures === 0 ? '\nOK: plugin entry, HTTP surface, and tool declaration are valid' : `\nFAILED: ${failures} check(s)`)
process.exit(failures === 0 ? 0 : 1)
