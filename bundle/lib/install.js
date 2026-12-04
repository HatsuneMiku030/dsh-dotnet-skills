/**
 * Turning catalog entries into installed skill directories, and the view model
 * the manager page renders.
 *
 * Installed skills are ordinary directories under the DeepSeek Harness user
 * skills root (`<dsh home>/skills/<skill name>`), which is what the shipped
 * `skill-filesystem` provider already scans. Nothing about the skills layer is
 * bespoke to this plugin: the plugin only decides which directories exist.
 *
 * @module dsh-dotnet-skills/install
 */

import { cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { localizeSkillDocument } from './localize.js'
import { collectPluginSkillFiles } from './source.js'
import { appendHistory, paths, readState, writeState } from './state.js'

/**
 * Move skill directories written by an earlier version out of the user skills
 * root.
 *
 * Earlier builds installed into `<dsh home>/skills`, which the shipped
 * filesystem provider publishes to every conversation. Skills now live under
 * this plugin's data directory and are published per conversation, so those
 * directories are moved once. Only directories this plugin recorded are
 * touched, and each one is moved independently: Windows refuses to rename a
 * directory a watcher still holds open, so a failed entry is copied and retried
 * instead of aborting the whole pass.
 * @returns How many directories moved and which ones failed.
 */
export async function migrateLegacyLayout() {
  const { skillsDir, legacySkillsDir } = paths()
  const state = await readState()
  let moved = 0
  const failed = []
  for (const record of Object.values(state.plugins)) {
    for (const name of record.skills) {
      const from = join(legacySkillsDir, name)
      const to = join(skillsDir, name)
      if (!await exists(from)) continue
      try {
        await mkdir(skillsDir, { recursive: true })
        if (await exists(to)) {
          await rm(from, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
        } else {
          try {
            await rename(from, to)
          } catch {
            // A held-open handle blocks rename on Windows; copy then drop.
            await cp(from, to, { recursive: true, force: true })
            await rm(from, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
          }
        }
        moved += 1
      } catch (error) {
        failed.push(`${name}: ${errorMessage(error)}`)
      }
    }
  }
  if (moved > 0 || failed.length > 0) {
    await appendHistory({ action: 'migrate', source: 'plugin', moved, failed: failed.length })
  }
  return { moved, failed }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Install or update plugin groups.
 * @param ids - upstream plugin ids.
 * @param context - catalog, archive index, cancellation, and a warning sink.
 * @returns One result per requested plugin.
 */
export async function installPlugins(ids, context) {
  const skillsDir = paths().skillsDir
  const state = await readState()
  const results = []
  for (const id of ids) {
    context.signal?.throwIfAborted()
    const plugin = context.catalog.plugins.find((entry) => entry.id === id)
    if (plugin === undefined) {
      results.push({ id, ok: false, error: 'this plugin is not in the upstream catalog' })
      continue
    }
    const filesBySkill = collectPluginSkillFiles(context.entries, id)
    const claimed = new Set()
    for (const [otherId, record] of Object.entries(state.plugins)) {
      if (otherId === id) continue
      for (const name of record.skills) claimed.add(name)
    }
    const mine = new Set(state.plugins[id]?.skills ?? [])
    const written = []
    let localizedCount = 0
    const warnings = []
    for (const skill of plugin.skills) {
      const files = filesBySkill.get(skill.directory)
      if (files === undefined) {
        warnings.push(`${skill.name}: the archive has no files for this skill`)
        continue
      }
      if (claimed.has(skill.name)) {
        warnings.push(`${skill.name}: another installed plugin already provides this name`)
        continue
      }
      const target = join(skillsDir, skill.name)
      if (!mine.has(skill.name) && await exists(target)) {
        warnings.push(`${skill.name}: ${target} already exists and was not installed by this plugin`)
        continue
      }
      await rm(target, { recursive: true, force: true })
      let written_bytes = 0
      let localized = false
      for (const file of files) {
        const destination = safeJoin(target, file.relative)
        if (destination === undefined) {
          warnings.push(`${skill.name}: skipped an unsafe path ${file.relative}`)
          continue
        }
        const payload = presentFile(file, glossFor(context, skill.name), skill.name)
        if (payload !== file.data) localized = true
        await mkdir(dirname(destination), { recursive: true })
        await writeFile(destination, payload, { mode: file.mode !== undefined && (file.mode & 0o111) !== 0 ? 0o755 : 0o644 })
        written_bytes += payload.length
      }
      if (localized) localizedCount += 1
      written.push(skill.name)
      context.warn?.({ skill: skill.name, bytes: written_bytes })
    }
    // A skill this plugin no longer publishes must not linger as an orphan.
    for (const name of mine) {
      if (written.includes(name)) continue
      await rm(join(skillsDir, name), { recursive: true, force: true })
    }
    state.plugins[id] = {
      version: plugin.version,
      digest: plugin.digest ?? null,
      commit: context.catalog.commit,
      installedAt: new Date().toISOString(),
      localized: localizedCount > 0,
      skills: written,
    }
    results.push({ id, ok: true, skills: written.length, warnings })
  }
  await writeState(state)
  await appendHistory({
    action: 'install',
    source: context.source ?? 'unknown',
    ids,
    installed: results.reduce((total, result) => total + (result.skills ?? 0), 0),
    failed: results.filter((result) => result.ok !== true).length,
    warnings: results.reduce((total, result) => total + (result.warnings?.length ?? 0), 0),
  })
  return results
}

/**
 * Remove plugin groups and the skill directories this plugin recorded for them.
 * @param ids - upstream plugin ids.
 * @param meta - who asked, recorded in the audit trail.
 * @returns One result per requested plugin.
 */
export async function removePlugins(ids, meta = {}) {
  const skillsDir = paths().skillsDir
  const state = await readState()
  const results = []
  for (const id of ids) {
    const record = state.plugins[id]
    if (record === undefined) {
      results.push({ id, ok: false, error: 'this plugin is not installed' })
      continue
    }
    const removed = []
    for (const name of record.skills) {
      const target = safeJoin(skillsDir, name)
      if (target === undefined) continue
      await rm(target, { recursive: true, force: true })
      removed.push(name)
    }
    delete state.plugins[id]
    results.push({ id, ok: true, removed: removed.length })
  }
  await writeState(state)
  await appendHistory({
    action: 'remove',
    source: meta.source ?? 'unknown',
    ids,
    removed: results.reduce((total, result) => total + (result.removed ?? 0), 0),
    failed: results.filter((result) => result.ok !== true).length,
  })
  return results
}

/**
 * List the skill directories this plugin currently owns.
 * @returns Every recorded skill name.
 */
export async function installedSkillNames() {
  const state = await readState()
  return [...new Set(Object.values(state.plugins).flatMap((record) => record.skills))]
}

/**
 * Build the payload the manager page renders.
 * @param options - catalog, install record, and current activity.
 * @returns The page's state document.
 */
export function buildView(options) {
  const { catalog, state, busy, lastError, translations } = options
  const groups = translations?.groups ?? {}
  const skillGlosses = translations?.skills ?? {}
  const plugins = catalog.plugins.map((plugin) => {
    const record = state.plugins[plugin.id]
    const installed = record === undefined
      ? null
      : {
          version: record.version,
          commit: record.commit,
          installedAt: record.installedAt,
          skillCount: record.skills.length,
          skills: record.skills,
          stale: record.commit !== null && catalog.commit !== null && record.commit !== catalog.commit,
          updateAvailable: (plugin.digest ?? null) !== (record.digest ?? null) || record.version !== plugin.version,
        }
    const translation = groups[plugin.id]
    return {
      id: plugin.id,
      version: plugin.version,
      description: plugin.description,
      ...translation?.label === undefined ? {} : { labelZh: translation.label },
      ...translation?.description === undefined ? {} : { descriptionZh: translation.description },
      official: plugin.official,
      skillCount: plugin.skills.length,
      invocableCount: plugin.skills.filter((skill) => skill.invocable).length,
      skills: plugin.skills.map((skill) => ({
        name: skill.name,
        description: skill.description,
        ...skillGlosses[skill.name] === undefined ? {} : { descriptionZh: skillGlosses[skill.name] },
        invocable: skill.invocable,
      })),
      installed,
    }
  })
  const updateable = plugins.filter((plugin) => plugin.installed?.updateAvailable === true)
  const installedPlugins = plugins.filter((plugin) => plugin.installed !== null)
  return {
    ok: true,
    source: {
      repository: catalog.repository ?? 'dotnet/skills',
      htmlUrl: `https://github.com/${catalog.repository ?? 'dotnet/skills'}`,
      branch: catalog.branch ?? 'main',
      commit: catalog.commit,
      shortCommit: typeof catalog.commit === 'string' ? catalog.commit.slice(0, 7) : null,
      committedAt: catalog.committedAt,
      checkedAt: catalog.checkedAt,
      fromCache: options.fromCache === true,
      error: options.sourceError ?? null,
    },
    storage: { skillsDir: paths().skillsDir },
    summary: {
      totalPlugins: plugins.length,
      installedPlugins: installedPlugins.length,
      updateablePlugins: updateable.length,
      installedSkills: installedPlugins.reduce((total, plugin) => total + plugin.installed.skillCount, 0),
      availableSkills: catalog.totals?.skills ?? plugins.reduce((total, plugin) => total + plugin.skillCount, 0),
      invocableSkills: catalog.totals?.invocable ?? plugins.reduce((total, plugin) => total + plugin.invocableCount, 0),
    },
    localization: {
      groups: plugins.filter((plugin) => plugin.descriptionZh !== undefined).length,
      skills: plugins.reduce((total, plugin) => total + plugin.skills.filter((skill) => skill.descriptionZh !== undefined).length, 0),
    },
    plugins,
    operation: busy ?? null,
    lastError: lastError ?? null,
  }
}

/**
 * Resolve the Chinese gloss to install for one skill.
 * @param context - install context carrying the translations and the toggle.
 * @param name - upstream skill name.
 * @returns The gloss, or undefined to keep the upstream description.
 */
function glossFor(context, name) {
  if (context.translateDescriptions === false) return undefined
  const gloss = context.translations?.skills?.[name]
  return typeof gloss === 'string' && gloss.trim() !== '' ? gloss : undefined
}

/**
 * Present one archive file for disk, localizing a skill document when asked.
 * Non-document files, missing glosses, and rewrites that would not parse are
 * returned untouched.
 * @param file - one archive entry with `relative`, `data`, and `mode`.
 * @param gloss - the Chinese description, when one applies.
 * @param name - upstream skill name the document must still declare.
 * @returns The bytes to write.
 */
function presentFile(file, gloss, name) {
  if (file.relative !== 'SKILL.md' || typeof gloss !== 'string') return file.data
  const rewritten = localizeSkillDocument(file.data.toString('utf8'), { name, description: gloss })
  return rewritten === undefined ? file.data : Buffer.from(rewritten, 'utf8')
}

/** Whether a path exists. */
async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

/**
 * Resolve an archive-relative path inside a destination directory.
 * @param root - destination skill directory.
 * @param relative - archive path using `/` separators.
 * @returns The absolute path, or undefined when the path would escape the root.
 */
function safeJoin(root, relative) {
  const parts = relative.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) return undefined
  const target = resolve(root, ...parts)
  return target.startsWith(`${resolve(root)}${sep}`) ? target : undefined
}

/** Read a directory listing, tolerating a missing directory. */
export async function listDirectory(path) {
  try {
    return await readdir(path)
  } catch {
    return []
  }
}
