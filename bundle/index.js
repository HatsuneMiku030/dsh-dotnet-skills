/**
 * DeepSeek Harness bundle that installs the .NET team's agent skills
 * (github.com/dotnet/skills) as ordinary DeepSeek Harness skills.
 *
 * Upstream ships each group as a "plugin" — a manifest, an LSP declaration, and
 * a `skills/` directory. DeepSeek Harness has no such layer, so this bundle
 * strips that shell: it reads the upstream archive over HTTPS, keeps the skills,
 * and writes them into the user skills root where the shipped filesystem
 * provider already looks. The same package serves the manager page reachable
 * from the sidebar.
 *
 * @module dsh-dotnet-skills
 */

import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildView, installPlugins, migrateLegacyLayout, removePlugins } from './lib/install.js'
import { loadTranslations } from './lib/i18n.js'
import { SessionSkillProvider } from './lib/provider.js'
import { buildCatalog, readArchive, readRepository, resolveHead } from './lib/source.js'
import { appendHistory, paths, readCatalog, readEnabledSessions, readState, writeCatalog, writeEnabledSessions } from './lib/state.js'
import { bundleVersion, exportPluginZip } from './lib/export.js'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const BASE = '/dotnet-skills'
const STATIC = join(ROOT, 'ui')
const DEFAULT_BRANCH = 'main'
const DEFAULT_AUTO_CHECK_HOURS = 24

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
}

/** Plugin and Loader row name. */
export const name = 'dotnet-skills'

/** Services this plugin registers into. */
export const inject = ['skills', 'webServer', 'tools']

/**
 * Mount the manager page, the per-conversation switch, and the installer.
 * @param ctx - the plugin's Cordis context.
 * @param config - optional `branch` and `autoCheckHours`.
 */
export function apply(ctx, config) {
  const options = resolveOptions(config)
  const runtime = { busy: null, lastError: null, sourceError: null }

  // Publishing moved to the "Skills 管理" plugin (dsh-skills-manager), which
  // reads this installer's skill directory and decides per conversation what
  // reaches the model. This plugin only installs, updates, and localizes; it
  // registers no skill provider, because two publishers of the same names would
  // race for the same catalog entries.
  const enabledSessions = new Set()
  const refreshSkills = () => {}

  // Earlier builds installed into the user skills root, where the shipped
  // filesystem provider published them everywhere. Move them once.
  void (async () => {
    try {
      const { moved, failed } = await migrateLegacyLayout()
      if (moved > 0) refreshSkills()
      if (moved > 0 || failed.length > 0) {
        ctx.logger.info(`dotnet-skills: moved ${moved} skills out of the user skills root`)
      }
      if (failed.length > 0) {
        ctx.logger.warn(`dotnet-skills: ${failed.length} skills stay in the user skills root and remain globally visible: ${failed.slice(0, 3).join('; ')}`)
      }
    } catch (error) {
      ctx.logger.warn(`dotnet-skills: moving the earlier install failed: ${errorMessage(error)}`)
    }
  })()

  const currentView = async (extra = {}) => {
    const [catalog, state, translations] = await Promise.all([readCatalog(), readState(), loadTranslations()])
    return buildView({
      catalog,
      state,
      translations,
      busy: runtime.busy,
      lastError: runtime.lastError,
      sourceError: runtime.sourceError,
      ...extra,
    })
  }

  let refreshInFlight = null

  /**
   * Refresh the catalog when the tracked commit moved.
   *
   * An explicit refresh costs one API call when nothing changed: the archive is
   * only downloaded for a commit the catalog does not already describe.
   * Concurrent callers share one run.
   * @param signal - cancellation for this caller.
   * @param options - `force` re-reads the archive even when the commit matches.
   * @returns The catalog.
   */
  const refreshCatalog = async (signal, settings = {}) => {
    if (refreshInFlight !== null) return await refreshInFlight
    refreshInFlight = (async () => {
      const head = await resolveHead({ branch: options.branch, signal })
      const cached = await readCatalog()
      if (cached.commit === head.commit && cached.plugins.length > 0) {
        const touched = { ...cached, checkedAt: new Date().toISOString() }
        await writeCatalog(touched)
        runtime.sourceError = null
        return touched
      }
      const archive = await readArchive({ commit: head.commit, force: settings.force === true, signal })
      const entries = readRepository(archive)
      const catalog = buildCatalog({
        entries,
        commit: head.commit,
        committedAt: head.committedAt,
        branch: options.branch,
      })
      await writeCatalog(catalog)
      runtime.sourceError = null
      return catalog
    })()
    try {
      return await refreshInFlight
    } catch (error) {
      runtime.sourceError = errorMessage(error)
      throw error
    } finally {
      refreshInFlight = null
    }
  }

  /** Read a catalog usable for installation, refreshing a missing one first. */
  const usableCatalog = async (signal) => {
    const cached = await readCatalog()
    if (cached.commit !== null && cached.plugins.length > 0) return cached
    return await refreshCatalog(signal)
  }

  /** Run one mutating operation, serialized against every other one. */
  const runExclusive = async (meta, work) => {
    if (runtime.busy !== null) {
      throw httpError(409, 'another operation is already running')
    }
    runtime.busy = { ...meta, step: 'running', startedAt: new Date().toISOString() }
    try {
      const value = await work()
      runtime.lastError = null
      return value
    } catch (error) {
      runtime.lastError = errorMessage(error)
      throw error
    } finally {
      runtime.busy = null
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: BASE,
    async handler(req, res) {
      const url = new URL(req.url ?? '/', 'http://local')
      // The prefix route may receive a path the URL parser normalized out of the
      // prefix (`/dotnet-skills/../x`); serve nothing for those.
      if (url.pathname !== BASE && !url.pathname.startsWith(`${BASE}/`)) return notFound(res)
      const rest = decodeURIComponent(url.pathname.slice(BASE.length)) || '/'
      try {
        if (rest === '/api/state') return sendJson(res, 200, await currentView())

        // One-click export: a zip the recipient can unzip and add as a local plugin.
        if (rest === '/api/export') {
          const version = await bundleVersion(ROOT)
          const archive = await exportPluginZip(ROOT, version)
          await appendHistory({ action: 'export', version, bytes: archive.length })
          res.writeHead(200, {
            'content-type': 'application/zip',
            'content-length': archive.length,
            'cache-control': 'no-store',
            'content-disposition': `attachment; filename="dsh-dotnet-skills-${version}.zip"`,
          })
          if (req.method === 'HEAD') return res.end()
          return res.end(archive)
        }

        // The composer switch: does THIS conversation see the installed skills?
        if (rest === '/api/session') {
          const asked = url.searchParams.get('sessionId') ?? ''
          if (!isPost(req)) {
            return sendJson(res, 200, { ok: true, sessionId: asked, enabled: enabledSessions.has(asked) })
          }
          const body = await readJson(req)
          const id = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
          if (id === '' || id.length > 200) throw httpError(400, 'a valid sessionId is required')
          const enable = body.enabled === true
          if (enable) enabledSessions.add(id)
          else enabledSessions.delete(id)
          await writeEnabledSessions(enabledSessions)
          refreshSkills()
          await appendHistory({ action: 'activate', source: 'switch', ids: [id], enabled: enable })
          return sendJson(res, 200, { ok: true, sessionId: id, enabled: enable })
        }

        if (rest === '/api/refresh' && isPost(req)) {
          await readJson(req)
          await runExclusive({ action: 'refresh', ids: [] }, async () => {
            await refreshCatalog(undefined, { force: true })
          })
          return sendJson(res, 200, { ok: true, state: await currentView() })
        }

        if (rest === '/api/install' && isPost(req)) {
          const body = await readJson(req)
          const ids = readIds(body)
          const results = await runExclusive({ action: 'install', ids }, async () => {
            const catalog = await usableCatalog()
            const archive = await readArchive({ commit: catalog.commit })
            const entries = readRepository(archive)
            return await installPlugins(ids, {
              catalog,
              entries,
              source: 'page',
              translations: await loadTranslations(),
              translateDescriptions: options.translateDescriptions,
              warn: (entry) => ctx.logger.debug?.(`dotnet-skills: installed ${entry.skill} (${entry.bytes} bytes)`),
            })
          })
          refreshSkills()
          return sendJson(res, 200, { ok: true, results, state: await currentView() })
        }

        if (rest === '/api/remove' && isPost(req)) {
          const body = await readJson(req)
          const ids = readIds(body)
          const results = await runExclusive({ action: 'remove', ids }, async () => await removePlugins(ids, { source: 'page' }))
          refreshSkills()
          return sendJson(res, 200, { ok: true, results, state: await currentView() })
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(res)
        if (rest === '/api/state') return notFound(res)
        const file = staticFile(rest === '/' ? 'index.html' : rest.slice(1))
        if (file === undefined) return notFound(res)
        return await sendFile(req, res, file)
      } catch (error) {
        const status = typeof error === 'object' && error !== null && Number.isInteger(error.status) ? error.status : 500
        ctx.logger.warn(`dotnet-skills: ${req.method} ${rest} failed: ${errorMessage(error)}`)
        return sendJson(res, status, { ok: false, error: errorMessage(error), state: await currentView().catch(() => undefined) })
      }
    },
  }))

  ctx.effect(() => ctx.tools.register(createTool({ options, currentView, refreshCatalog, usableCatalog, runExclusive, refreshSkills })))

  // A first page load should not wait for a network round trip the user did not
  // ask for, but an app start with a stale catalog should refresh itself.
  void (async () => {
    const catalog = await readCatalog()
    if (catalog.commit !== null && !isStale(catalog.checkedAt, options.autoCheckHours)) return
    try {
      await refreshCatalog()
      ctx.logger.info('dotnet-skills: refreshed the upstream catalog')
    } catch (error) {
      runtime.sourceError = errorMessage(error)
      ctx.logger.warn(`dotnet-skills: the background catalog refresh failed: ${errorMessage(error)}`)
    }
  })()
}

/**
 * Build the model-facing management tool.
 * @returns A tool definition covering list, install, remove, and refresh.
 */
function createTool({ options, currentView, refreshCatalog, usableCatalog, runExclusive, refreshSkills }) {
  return {
    name: 'dotnet_skills',
    description: 'Install, update, or remove the .NET agent skills from github.com/dotnet/skills. This tool only manages the installed files; whether they reach a conversation is decided by the "Skills 管理" plugin, where the dotnet group can be enabled and scoped, and picked per conversation. Use action "list" for what is installed and whether upstream changed, "refresh" to re-read upstream, "install" to add or update named plugin groups, and "remove" to uninstall them.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: 'One of "list", "refresh", "install", or "remove".',
      },
      plugins: {
        type: 'array',
        items: { type: 'string' },
        description: 'Upstream plugin group ids, such as "dotnet", "dotnet-test", or "dotnet-msbuild". Required for "install" and "remove": never interpreted as "all", so a group the user removed is not re-added by accident.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'action'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          message: { type: 'string' },
          commit: { type: 'string' },
          shortCommit: { type: 'string' },
          committedAt: { type: 'string' },
          installedPlugins: { type: 'number' },
          totalPlugins: { type: 'number' },
          installedSkills: { type: 'number' },
          updateablePlugins: { type: 'number' },
          skillsDir: { type: 'string' },
          plugins: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                version: { type: 'string' },
                installed: { type: 'boolean' },
                updateAvailable: { type: 'boolean' },
                skills: { type: 'number' },
              },
            },
          },
          results: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'ok'],
              properties: {
                id: { type: 'string' },
                ok: { type: 'boolean' },
                error: { type: 'string' },
                skills: { type: 'number' },
                removed: { type: 'number' },
                warnings: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      },
      render: (_args, value) => [{ type: 'text', text: renderToolResult(value) }],
    },
    presentCall(args) {
      return { card: 'generic', title: `dotnet skills: ${typeof args.action === 'string' ? args.action : 'list'}` }
    },
    async execute(args, exec) {
      const action = typeof args.action === 'string' ? args.action : 'list'
      const requested = Array.isArray(args.plugins) ? args.plugins.filter((id) => typeof id === 'string') : []
      try {
        if (action === 'refresh') {
          await runExclusive({ action: 'refresh', ids: [] }, async () => await refreshCatalog(exec.signal, { force: true }))
        } else if (action === 'install' || action === 'remove') {
          // Never widen an unqualified install into "every group": a group the
          // user removed on purpose must not come back because an agent ran a
          // catch-all.
          if (requested.length === 0) {
            throw new Error(action === 'install'
              ? 'name the plugin groups to install, for example ["dotnet", "dotnet-test"]; this tool never assumes "everything"'
              : 'name the plugin groups to remove, for example ["dotnet-maui"]')
          }
          const ids = requested
          const results = await runExclusive({ action, ids }, async () => {
            if (action === 'remove') return await removePlugins(ids, { source: 'tool' })
            const catalog = await usableCatalog(exec.signal)
            const archive = await readArchive({ commit: catalog.commit, signal: exec.signal })
            return await installPlugins(ids, {
              catalog,
              entries: readRepository(archive),
              signal: exec.signal,
              source: 'tool',
              translations: await loadTranslations(),
              translateDescriptions: options.translateDescriptions,
            })
          })
          refreshSkills()
          const after = await currentView()
          return compact({ ok: results.every((entry) => entry.ok), action, ...toolSummary(after), results: results.map(compact) })
        }
        if (action !== 'list') throw new Error(`unknown action "${action}"; use list, refresh, install, or remove`)
        if (requested.length > 0) throw new Error('action "list" takes no plugin ids')
        return compact({ ok: true, action, ...toolSummary(await currentView()) })
      } catch (error) {
        return compact({ ok: false, action, message: errorMessage(error), ...toolSummary(await currentView().catch(() => undefined)) })
      }
    },
  }
}

function toolSummary(view) {
  if (view === undefined) return {}
  return {
    commit: view.source.commit ?? undefined,
    shortCommit: view.source.shortCommit ?? undefined,
    committedAt: view.source.committedAt ?? undefined,
    installedPlugins: view.summary.installedPlugins,
    totalPlugins: view.summary.totalPlugins,
    installedSkills: view.summary.installedSkills,
    updateablePlugins: view.summary.updateablePlugins,
    skillsDir: view.storage.skillsDir,
    plugins: view.plugins.map((plugin) => compact({
      id: plugin.id,
      version: plugin.version ?? undefined,
      installed: plugin.installed !== null,
      updateAvailable: plugin.installed?.updateAvailable === true,
      skills: plugin.skillCount,
    })),
  }
}

function renderToolResult(value) {
  const lines = []
  if (value.ok === true) lines.push(`dotnet skills: ${value.action} succeeded.`)
  else lines.push(`dotnet skills: ${value.action} failed — ${value.message ?? 'unknown error'}`)
  if (value.shortCommit !== undefined) {
    const when = value.committedAt === undefined ? '' : ` (${value.committedAt})`
    lines.push(`Upstream: dotnet/skills ${value.shortCommit}${when}.`)
  }
  if (value.totalPlugins !== undefined) {
    lines.push(`Installed ${value.installedPlugins ?? 0}/${value.totalPlugins} plugin groups, ${value.installedSkills ?? 0} skills, ${value.updateablePlugins ?? 0} with updates.`)
  }
  if (value.skillsDir !== undefined) lines.push(`Skills live in ${value.skillsDir}.`)
  const results = Array.isArray(value.results) ? value.results : []
  for (const result of results) {
    const detail = result.ok === false
      ? `failed: ${result.error ?? 'unknown error'}`
      : result.skills !== undefined ? `${result.skills} skills` : `${result.removed ?? 0} removed`
    lines.push(`- ${result.id}: ${detail}`)
    for (const warning of result.warnings ?? []) lines.push(`  warning: ${warning}`)
  }
  const installed = (value.plugins ?? []).filter((plugin) => plugin.installed === true)
  if (value.action === 'list' && installed.length > 0) {
    lines.push('Installed groups:')
    for (const plugin of installed) {
      lines.push(`- ${plugin.id}${plugin.version === undefined ? '' : ` v${plugin.version}`}${plugin.updateAvailable === true ? ' (update available)' : ''}, ${plugin.skills} skills`)
    }
  }
  return lines.join('\n')
}

/** Remove undefined members so results satisfy their declared schema. */
function compact(value) {
  const result = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) result[key] = entry
  }
  return result
}

function resolveOptions(config) {
  const input = config === null || typeof config !== 'object' || Array.isArray(config) ? {} : config
  const branch = typeof input.branch === 'string' && input.branch.trim() !== '' ? input.branch.trim() : DEFAULT_BRANCH
  const autoCheckHours = typeof input.autoCheckHours === 'number' && Number.isFinite(input.autoCheckHours) && input.autoCheckHours >= 0
    ? input.autoCheckHours
    : DEFAULT_AUTO_CHECK_HOURS
  return { branch, autoCheckHours, translateDescriptions: input.translateDescriptions !== false }
}

function isStale(checkedAt, hours) {
  if (hours <= 0) return false
  if (typeof checkedAt !== 'string') return true
  const stamped = Date.parse(checkedAt)
  if (!Number.isFinite(stamped)) return true
  return Date.now() - stamped > hours * 3_600_000
}

function readIds(body) {
  const ids = Array.isArray(body?.ids) ? body.ids : []
  const cleaned = [...new Set(ids.filter((id) => typeof id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(id)))]
  if (cleaned.length === 0) throw httpError(400, 'name at least one upstream plugin id in "ids"')
  return cleaned
}

function isPost(req) {
  return req.method === 'POST'
}

function staticFile(relative) {
  if (relative.split('/').some((part) => part === '' || part.startsWith('.') || part.includes('\\'))) return undefined
  const target = normalize(join(STATIC, relative))
  if (!target.startsWith(`${normalize(STATIC)}${sep}`)) return undefined
  if (MIME[extname(target).toLowerCase()] === undefined) return undefined
  return target
}

async function sendFile(req, res, file) {
  let body
  try {
    body = await readFile(file)
  } catch {
    return notFound(res)
  }
  res.writeHead(200, {
    'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-cache',
  })
  if (req.method === 'HEAD') return res.end()
  res.end(body)
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(text)
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
  res.end('not found')
}

function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.method !== 'POST') return reject(httpError(405, 'method not allowed'))
    const origin = req.headers.origin
    if (origin !== undefined && origin.replace(/^https?:\/\//, '') !== req.headers.host) {
      return reject(httpError(403, 'cross-origin request rejected'))
    }
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) req.destroy()
      else chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(httpError(400, 'request body is not valid JSON'))
      }
    })
    req.on('error', reject)
  })
}

function httpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Report the paths this plugin writes, for the page and for diagnostics. */
export function storage() {
  return paths()
}
