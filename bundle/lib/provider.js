/**
 * Session-scoped skill provider for the installed .NET skills.
 *
 * The skills live in this plugin's own directory rather than the user skills
 * root, precisely so that the shipped filesystem provider does not publish them
 * unconditionally. This provider publishes them to one conversation at a time:
 * a read carries the viewing agent as `scope`, and the provider returns nothing
 * unless that agent's Session was switched on.
 *
 * @module dsh-dotnet-skills/provider
 */

import { readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseSkillDocument } from './frontmatter.js'
import { paths } from './state.js'

/** Origin bucket reported for these skills. */
export const SKILL_SOURCE = 'custom'
/** Precedence: below project roots (100/200), above user and bundled roots (400+). */
export const SKILL_RANK = 300

/**
 * Read the Session id an agent scope belongs to.
 * @param scope - the viewing agent object the registry passes as `scope`.
 * @returns The id, or undefined when the value is not an agent.
 */
export function sessionIdOf(scope) {
  if (scope === null || typeof scope !== 'object') return undefined
  const direct = scope.id
  if (typeof direct === 'string' && direct !== '') return direct
  const nested = scope.session?.id
  return typeof nested === 'string' && nested !== '' ? nested : undefined
}

/** Publishes installed skills only to conversations that switched them on. */
export class SessionSkillProvider {
  /**
   * @param ctx - plugin context, used for logging.
   * @param control - registration lifecycle and catalog invalidation.
   * @param options - `enabled` returns the live set of enabled Session ids.
   */
  constructor(ctx, control, options) {
    this.name = options.providerName
    this.ctx = ctx
    this.options = options
    this.cache = undefined
    this.warned = new Set()
    control.signal.addEventListener('abort', () => {
      this.cache = undefined
      this.warned.clear()
    }, { once: true })
  }

  /** Drop the parsed catalog so the next read rescans the skill directory. */
  invalidate() {
    this.cache = undefined
  }

  /**
   * Report whether one viewer may see these skills.
   * @param scope - the viewing agent.
   * @returns Whether that conversation has the switch on.
   */
  enabledFor(scope) {
    const id = sessionIdOf(scope)
    return id !== undefined && this.options.enabled().has(id)
  }

  /**
   * List candidates for one viewer.
   * @param options - read options; `scope` is the viewing agent.
   * @returns Candidates when the switch is on, otherwise an empty catalog.
   */
  async list(options = {}) {
    if (!this.enabledFor(options.scope)) return []
    const scanned = await this.scan(options.signal)
    return scanned.map((skill) => ({
      name: skill.name,
      description: skill.description,
      invocation: skill.invocation,
      provider: this.name,
      source: SKILL_SOURCE,
      rank: SKILL_RANK,
      locator: skill.directory,
      resourceBase: { kind: 'directory', path: skill.directory },
      path: skill.path,
    }))
  }

  /**
   * Load one skill body for one viewer.
   * @param candidate - a candidate previously returned by this provider.
   * @param options - read options; `scope` is the viewing agent.
   * @returns The full skill, or undefined when it is not visible or vanished.
   */
  async get(candidate, options = {}) {
    if (!this.enabledFor(options.scope)) return undefined
    const directory = candidate.locator
    if (typeof directory !== 'string') return undefined
    const path = join(directory, 'SKILL.md')
    let raw
    try {
      raw = await readFile(path, 'utf8')
    } catch (error) {
      if (isAbsent(error)) return undefined
      throw error
    }
    const skill = parseSkillDocument(raw)
    if ('error' in skill) {
      this.warnOnce(path, `skill file ${path} ignored: ${skill.error}`)
      return undefined
    }
    return {
      name: skill.name,
      description: skill.description,
      invocation: skill.invocation,
      provider: this.name,
      source: SKILL_SOURCE,
      resourceBase: { kind: 'directory', path: directory },
      path,
      content: skill.body,
    }
  }

  /** Scan the installed skill directory, reusing the parse while it is unchanged. */
  async scan(signal) {
    signal?.throwIfAborted()
    const root = paths().skillsDir
    let stamp
    try {
      const info = await stat(root)
      stamp = `${info.mtimeMs}:${(await readdir(root)).length}`
    } catch {
      return []
    }
    if (this.cache !== undefined && this.cache.stamp === stamp) return this.cache.skills
    const skills = []
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const directory = join(root, entry.name)
      const path = join(directory, 'SKILL.md')
      let raw
      try {
        raw = await readFile(path, 'utf8')
      } catch (error) {
        if (isAbsent(error)) continue
        throw error
      }
      const skill = parseSkillDocument(raw)
      if ('error' in skill) {
        this.warnOnce(path, `skill file ${path} ignored: ${skill.error}`)
        continue
      }
      skills.push({ name: skill.name, description: skill.description, invocation: skill.invocation, directory, path })
    }
    skills.sort((left, right) => left.name.localeCompare(right.name))
    this.cache = { stamp, skills }
    return skills
  }

  warnOnce(key, message) {
    if (this.warned.has(key)) return
    this.warned.add(key)
    this.ctx.logger.warn(`dotnet-skills: ${message}`)
  }
}

function isAbsent(error) {
  return typeof error === 'object' && error !== null && 'code' in error
    && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}
