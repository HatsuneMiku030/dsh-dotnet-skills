/**
 * Reading the upstream repository the way its README installs it: resolve the
 * tracked branch over the GitHub API, download the archive over HTTPS, and
 * derive a plugin/skill catalog from the archive.
 *
 * No git is involved, and the archive is cached per commit so a refresh costs
 * one API call when nothing changed.
 *
 * @module dsh-dotnet-skills/source
 */

import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { parseSkillDocument } from './frontmatter.js'
import { readTar, repositoryPath } from './tar.js'
import { paths } from './state.js'

/** Repository whose plugins are published. */
export const REPOSITORY = 'dotnet/skills'
/** Browsable repository URL. */
export const HTML_URL = `https://github.com/${REPOSITORY}`
/** Branch tracked when no other is configured. */
export const DEFAULT_BRANCH = 'main'

const API_ROOT = 'https://api.github.com'
const ARCHIVE_ROOT = 'https://codeload.github.com'
const REQUEST_TIMEOUT_MS = 120_000
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024
const PLUGIN_MANIFEST = /^plugins\/([^/]+)\/plugin\.json$/
const SKILL_DOCUMENT = /^plugins\/([^/]+)\/skills\/([^/]+)\/SKILL\.md$/
const SKILL_FILE = /^plugins\/([^/]+)\/skills\/([^/]+)\/(.+)$/

/**
 * Resolve the head commit of the tracked branch.
 * @param options - branch and cancellation.
 * @returns The commit id and its committer date.
 */
export async function resolveHead(options = {}) {
  const branch = options.branch ?? DEFAULT_BRANCH
  const response = await request(`${API_ROOT}/repos/${REPOSITORY}/commits/${branch}`, {
    headers: { accept: 'application/vnd.github+json' },
    signal: options.signal,
  })
  if (!response.ok) {
    throw new Error(describeResponse(response, `GitHub API rejected the commit lookup for ${branch}`))
  }
  const body = await response.json()
  const commit = typeof body?.sha === 'string' ? body.sha : undefined
  if (commit === undefined) throw new Error('GitHub API returned no commit id')
  const committedAt = typeof body?.commit?.committer?.date === 'string' ? body.commit.committer.date : null
  return { commit, committedAt }
}

/**
 * Read the repository archive for one commit, from the cache when possible.
 * @param options - commit, signal, and whether to bypass the cache.
 * @returns The gzip archive bytes.
 */
export async function readArchive(options) {
  const cacheDir = paths().cacheDir
  const cacheFile = join(cacheDir, `${options.commit}.tar.gz`)
  if (options.force !== true) {
    try {
      return await readFile(cacheFile)
    } catch {
      // Not cached yet.
    }
  }
  const response = await request(`${ARCHIVE_ROOT}/${REPOSITORY}/tar.gz/${options.commit}`, {
    signal: options.signal,
  })
  if (!response.ok) {
    throw new Error(describeResponse(response, `the archive download failed for ${options.commit}`))
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > MAX_ARCHIVE_BYTES) {
    throw new Error(`the archive is larger than ${Math.round(MAX_ARCHIVE_BYTES / 1024 / 1024)} MiB`)
  }
  await mkdir(cacheDir, { recursive: true })
  await writeFile(cacheFile, bytes)
  await pruneCache(cacheDir, options.commit)
  return bytes
}

/**
 * Index one archive by repository-relative path.
 * @param archive - gzip archive bytes.
 * @returns Every regular file keyed by its repository-relative path.
 */
export function readRepository(archive) {
  const entries = new Map()
  for (const file of readTar(gunzipSync(archive))) {
    const path = repositoryPath(file.path)
    if (path === '' || path.endsWith('/')) continue
    entries.set(path, file)
  }
  return entries
}

/**
 * Derive the plugin and skill catalog from a repository index.
 * @param options - indexed entries plus the commit they came from.
 * @returns The catalog document persisted by the plugin.
 */
export function buildCatalog(options) {
  const { entries, commit, committedAt } = options
  const marketplace = readMarketplace(entries)
  const listed = new Map(marketplace.plugins.map((plugin) => [plugin.id, plugin]))
  const skills = new Map()
  const digestInput = new Map()
  for (const [path, file] of entries) {
    const match = SKILL_FILE.exec(path)
    if (match === null) continue
    const key = `${match[1]}\u0000${match[2]}`
    const bucket = skills.get(key)
    if (bucket === undefined) skills.set(key, [{ relative: match[3], path }])
    else bucket.push({ relative: match[3], path })
    const digestBucket = digestInput.get(match[1])
    const line = `${match[2]}/${match[3]}\u0000${createHash('sha256').update(file.data).digest('hex')}\n`
    if (digestBucket === undefined) digestInput.set(match[1], [line])
    else digestBucket.push(line)
  }
  const plugins = []
  for (const [path, entry] of entries) {
    const match = PLUGIN_MANIFEST.exec(path)
    if (match === null) continue
    const id = match[1]
    let manifest
    try {
      manifest = JSON.parse(entry.data.toString('utf8'))
    } catch {
      continue
    }
    const own = []
    for (const [key, files] of skills) {
      const [owner, directory] = key.split('\u0000')
      if (owner !== id) continue
      const document = files.find((file) => file.relative === 'SKILL.md')
      if (document === undefined) continue
      const parsed = parseSkillDocument(entries.get(document.path).data.toString('utf8'))
      if ('error' in parsed) continue
      own.push({
        name: parsed.name,
        directory,
        description: parsed.description,
        invocable: parsed.invocation.modelInvocable,
        files: files.length,
        bytes: files.reduce((total, file) => total + entries.get(file.path).data.length, 0),
      })
    }
    own.sort((left, right) => left.name.localeCompare(right.name))
    const described = listed.get(id)
    const lines = digestInput.get(id) ?? []
    plugins.push({
      id,
      version: typeof manifest.version === 'string' ? manifest.version : null,
      description: firstString(described?.description, manifest.description, ''),
      official: described !== undefined,
      digest: createHash('sha256').update([...lines].sort().join('')).digest('hex'),
      skills: own,
    })
  }
  plugins.sort((left, right) => left.id.localeCompare(right.id))
  return {
    version: 1,
    commit,
    committedAt,
    checkedAt: new Date().toISOString(),
    repository: REPOSITORY,
    branch: options.branch ?? DEFAULT_BRANCH,
    marketplace: { name: marketplace.name ?? 'dotnet-agent-skills', displayName: marketplace.displayName ?? '.NET Agent Skills' },
    plugins,
    totals: {
      plugins: plugins.length,
      skills: plugins.reduce((total, plugin) => total + plugin.skills.length, 0),
      invocable: plugins.reduce((total, plugin) => total + plugin.skills.filter((skill) => skill.invocable).length, 0),
    },
  }
}

/** Read the marketplace manifest that names the installable plugins. */
function readMarketplace(entries) {
  const entry = entries.get('.agents/plugins/marketplace.json')
  if (entry === undefined) return { name: undefined, displayName: undefined, plugins: [] }
  try {
    const document = JSON.parse(entry.data.toString('utf8'))
    const plugins = Array.isArray(document?.plugins) ? document.plugins : []
    return {
      name: typeof document?.name === 'string' ? document.name : undefined,
      displayName: typeof document?.interface?.displayName === 'string' ? document.interface.displayName : undefined,
      plugins: plugins
        .filter((plugin) => typeof plugin?.name === 'string')
        .map((plugin) => ({ id: plugin.name, description: typeof plugin.description === 'string' ? plugin.description : undefined })),
    }
  } catch {
    return { name: undefined, displayName: undefined, plugins: [] }
  }
}

/** Every file of one plugin's skill directories, with paths relative to the skill. */
export function collectPluginSkillFiles(entries, pluginId) {
  const bySkill = new Map()
  for (const [path, entry] of entries) {
    const match = SKILL_FILE.exec(path)
    if (match === null || match[1] !== pluginId) continue
    const bucket = bySkill.get(match[2])
    if (bucket === undefined) bySkill.set(match[2], [{ relative: match[3], data: entry.data, mode: entry.mode }])
    else bucket.push({ relative: match[3], data: entry.data, mode: entry.mode })
  }
  return bySkill
}

async function pruneCache(cacheDir, keep) {
  try {
    for (const name of await readdir(cacheDir)) {
      if (name === `${keep}.tar.gz`) continue
      if (!name.endsWith('.tar.gz')) continue
      await unlink(join(cacheDir, name))
    }
  } catch {
    // A missing cache directory needs no pruning.
  }
}

async function request(url, options = {}) {
  const headers = {
    'user-agent': 'dsh-dotnet-skills',
    ...options.headers,
  }
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  if (typeof token === 'string' && token !== '') headers.authorization = `Bearer ${token}`
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  return await fetch(url, {
    headers,
    signal: options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]),
    redirect: 'follow',
  })
}

function describeResponse(response, prefix) {
  const remaining = response.headers.get('x-ratelimit-remaining')
  const hint = response.status === 403 && remaining === '0'
    ? ' (the unauthenticated GitHub API limit is exhausted; set GH_TOKEN to raise it)'
    : ''
  return `${prefix}: HTTP ${response.status} ${response.statusText}${hint}`
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

/** Report whether the cached archive for a commit is still on disk. */
export async function hasCachedArchive(commit) {
  if (typeof commit !== 'string' || commit === '') return false
  try {
    return (await stat(join(paths().cacheDir, `${commit}.tar.gz`))).isFile()
  } catch {
    return false
  }
}
