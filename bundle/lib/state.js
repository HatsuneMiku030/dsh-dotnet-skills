/**
 * On-disk locations and the two JSON documents this plugin owns: the derived
 * upstream catalog and the record of what is installed.
 *
 * Nothing here touches DeepSeek Harness profile configuration. Installed skills
 * are ordinary directories under the user skills root, so the shipped
 * `skill-filesystem` provider discovers them like any other skill.
 *
 * @module dsh-dotnet-skills/state
 */

import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Directory name this plugin uses under the DeepSeek Harness home. */
const DATA_DIRECTORY = 'dotnet-skills'

/** Resolve the DeepSeek Harness home the same way the runtime does. */
function dshHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured !== '') return configured
  return join(homedir(), '.dsh')
}

/**
 * Every path this plugin reads or writes.
 * @returns Absolute paths, computed once per call so a changed environment is honored.
 */
export function paths() {
  const home = dshHome()
  const dataDir = join(home, DATA_DIRECTORY)
  return {
    home,
    dataDir,
    // Installed skills live under the plugin's own data directory, NOT the user
    // skills root: the shipped filesystem provider would otherwise publish them
    // to every conversation, and this plugin decides per conversation instead.
    skillsDir: join(dataDir, 'skills'),
    // Where earlier versions put them, migrated on first activation.
    legacySkillsDir: join(home, 'skills'),
    statePath: join(dataDir, 'state.json'),
    catalogPath: join(dataDir, 'catalog.json'),
    historyPath: join(dataDir, 'history.jsonl'),
    sessionsPath: join(dataDir, 'sessions.json'),
    cacheDir: join(dataDir, 'cache'),
  }
}

/**
 * Read the set of Session ids whose conversation switched the skills on.
 * @returns Enabled Session ids.
 */
export async function readEnabledSessions() {
  const document = await readJson(paths().sessionsPath, undefined)
  const ids = Array.isArray(document?.enabled) ? document.enabled : []
  return new Set(ids.filter((id) => typeof id === 'string' && id !== ''))
}

/**
 * Replace the enabled Session set.
 * @param sessions - enabled Session ids.
 */
export async function writeEnabledSessions(sessions) {
  await writeJson(paths().sessionsPath, { version: 1, enabled: [...sessions].sort() })
}

/**
 * Append one mutation to the audit trail.
 *
 * Installs and removals change what every session sees, and a remove deletes
 * directories. Without a record, attributing a surprise deletion to a click, a
 * tool call, or a bug is guesswork, so every mutation lands here.
 * @param entry - what changed and what it touched.
 */
export async function appendHistory(entry) {
  const file = paths().historyPath
  await mkdir(dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`, 'utf8')
}

/**
 * Read one JSON document.
 * @param file - absolute path.
 * @param fallback - value returned when the file is missing or unreadable.
 * @returns The parsed document, or the fallback.
 */
export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * Replace one JSON document atomically.
 * @param file - absolute path.
 * @param value - JSON-serializable value.
 */
export async function writeJson(file, value) {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
}

/**
 * Read the install record.
 * @returns Plugin records keyed by upstream plugin id.
 */
export async function readState() {
  const document = await readJson(paths().statePath, undefined)
  const plugins = document?.plugins
  if (plugins === null || typeof plugins !== 'object' || Array.isArray(plugins)) {
    return { version: 1, plugins: {} }
  }
  const entries = {}
  for (const [id, record] of Object.entries(plugins)) {
    if (record === null || typeof record !== 'object') continue
    const skills = Array.isArray(record.skills) ? record.skills.filter((name) => typeof name === 'string') : []
    entries[id] = {
      version: typeof record.version === 'string' ? record.version : null,
      digest: typeof record.digest === 'string' ? record.digest : null,
      commit: typeof record.commit === 'string' ? record.commit : null,
      installedAt: typeof record.installedAt === 'string' ? record.installedAt : null,
      localized: record.localized === true,
      skills,
    }
  }
  return { version: 1, plugins: entries }
}

/**
 * Replace the install record.
 * @param state - the document returned by {@link readState}.
 */
export async function writeState(state) {
  await writeJson(paths().statePath, { version: 1, plugins: state.plugins })
}

/**
 * Read the derived upstream catalog.
 * @returns The cached catalog, or an empty one before the first successful refresh.
 */
export async function readCatalog() {
  const document = await readJson(paths().catalogPath, undefined)
  if (document === null || typeof document !== 'object' || !Array.isArray(document.plugins)) {
    return { version: 1, commit: null, committedAt: null, checkedAt: null, plugins: [] }
  }
  return {
    version: 1,
    commit: typeof document.commit === 'string' ? document.commit : null,
    committedAt: typeof document.committedAt === 'string' ? document.committedAt : null,
    checkedAt: typeof document.checkedAt === 'string' ? document.checkedAt : null,
    plugins: document.plugins.filter((plugin) => plugin !== null && typeof plugin === 'object' && typeof plugin.id === 'string'),
  }
}

/**
 * Replace the derived upstream catalog.
 * @param catalog - the document returned by {@link readCatalog}.
 */
export async function writeCatalog(catalog) {
  await writeJson(paths().catalogPath, { version: 1, ...catalog, plugins: catalog.plugins })
}
