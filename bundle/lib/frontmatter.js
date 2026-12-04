/**
 * YAML frontmatter parsing for `SKILL.md` documents published by dotnet/skills.
 *
 * The upstream corpus uses a small frontmatter vocabulary: `name`,
 * `description` (plain, quoted, or folded/literal block scalars), `license`, an
 * optional `metadata` mapping, and the two invocation switches. Parsing
 * prefers the `yaml` package the running DeepSeek Harness installation already
 * ships, and falls back to a small mapping-only reader when that package
 * cannot be resolved, so the layer keeps working after an upgrade moves it.
 *
 * @module dsh-dotnet-skills/frontmatter
 */

import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Public skill-name grammar. */
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Frontmatter keys upstream uses for invocation policy. */
const DISABLE_MODEL_INVOCATION = 'disable-model-invocation'
const USER_INVOCABLE = 'user-invocable'

let yamlModule
let yamlLoaded = false

/**
 * Resolve the `yaml` package from this package, then from the harness installation.
 * @returns The resolved module, or undefined when it cannot be found.
 */
function loadYaml() {
  if (yamlLoaded) return yamlModule
  yamlLoaded = true
  const anchors = [new URL('../index.js', import.meta.url)]
  if (typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR !== '') {
    anchors.push(pathToFileURL(join(process.env.DSH_INSTALL_DIR, 'index.js')))
  }
  if (typeof process.resourcesPath === 'string' && process.resourcesPath !== '') {
    anchors.push(pathToFileURL(join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', 'index.js')))
  }
  for (const anchor of anchors) {
    try {
      const loaded = createRequire(anchor)('yaml')
      if (loaded !== null && typeof loaded.parse === 'function') {
        yamlModule = loaded
        return yamlModule
      }
    } catch {
      // Try the next anchor; the fallback reader covers a fully missing package.
    }
  }
  return undefined
}

/**
 * Report whether the `yaml` package backs frontmatter parsing.
 * @returns True when the shipped YAML package resolved.
 */
export function usesYamlPackage() {
  return loadYaml() !== undefined
}

/**
 * Split a document into its YAML frontmatter and body.
 * @param raw - complete `SKILL.md` text.
 * @returns The frontmatter text and body, or undefined when the document does not start with a fence.
 */
export function extractFrontmatter(raw) {
  if (typeof raw !== 'string') return undefined
  const lines = raw.split('\n')
  if (lines[0] === undefined || lines[0].replace(/\r$/, '') !== '---') return undefined
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].replace(/\r$/, '') !== '---') continue
    return {
      yaml: lines.slice(1, index).join('\n'),
      body: lines.slice(index + 1).join('\n'),
    }
  }
  return undefined
}

/**
 * Parse one `SKILL.md` document into the fields this provider publishes.
 * @param raw - complete `SKILL.md` text.
 * @returns The parsed fields, or an `error` describing why the document is unusable.
 */
export function parseSkillDocument(raw) {
  const split = extractFrontmatter(raw)
  if (split === undefined) return { error: 'missing YAML frontmatter' }
  const yaml = loadYaml()
  let data
  try {
    data = yaml === undefined ? parseSimpleYaml(split.yaml) : yaml.parse(split.yaml)
  } catch (error) {
    return { error: `invalid YAML frontmatter: ${errorMessage(error)}` }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { error: 'frontmatter is not a YAML mapping' }
  }
  const name = stringField(data, 'name')
  const description = stringField(data, 'description')
  if (name === undefined) return { error: 'frontmatter requires a non-empty "name"' }
  if (!SKILL_NAME.test(name)) return { error: `invalid skill name "${name}"` }
  if (description === undefined) return { error: 'frontmatter requires a non-empty "description"' }
  return {
    name,
    description,
    invocation: {
      modelInvocable: booleanField(data, DISABLE_MODEL_INVOCATION) !== true,
      userInvocable: booleanField(data, USER_INVOCABLE) !== false,
    },
    license: stringField(data, 'license'),
    body: split.body.trim(),
  }
}

function stringField(data, key) {
  const value = data[key]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function booleanField(data, key) {
  if (!Object.hasOwn(data, key)) return undefined
  const value = data[key]
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  if (value === 0 || value === '0') return false
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === 'yes' || normalized === 'on') return true
    if (normalized === 'false' || normalized === 'no' || normalized === 'off') return false
  }
  return undefined
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read a mapping-only YAML subset: top-level scalars, quoted scalars, folded and
 * literal block scalars, and one level of nested mapping. Used only when the
 * `yaml` package is unavailable.
 * @param text - frontmatter text without its fences.
 * @returns The parsed mapping.
 */
export function parseSimpleYaml(text) {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''))
  const result = {}
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    index += 1
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(line)
    if (match === null) continue
    const key = match[1]
    const rest = match[2].trim()
    if (rest === '') {
      const nested = collectIndented(lines, index)
      index = nested.next
      result[key] = nested.lines.length === 0 ? null : parseNestedMapping(nested.lines)
      continue
    }
    if (rest.startsWith('>') || rest.startsWith('|')) {
      const block = collectBlockScalar(lines, index, rest)
      index = block.next
      result[key] = block.value
      continue
    }
    result[key] = parseScalar(rest)
  }
  return result
}

/** Lines that belong to the following block, and the index after them. */
function collectIndented(lines, start) {
  const collected = []
  let index = start
  while (index < lines.length) {
    const line = lines[index]
    if (line.trim() === '') {
      collected.push('')
      index += 1
      continue
    }
    if (!/^\s/.test(line)) break
    collected.push(line)
    index += 1
  }
  while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop()
  return { lines: collected, next: index }
}

function collectBlockScalar(lines, start, header) {
  const style = header[0]
  const chomp = header.includes('-') ? 'strip' : header.includes('+') ? 'keep' : 'clip'
  const collected = []
  let index = start
  let indent
  while (index < lines.length) {
    const line = lines[index]
    if (line.trim() === '') {
      collected.push('')
      index += 1
      continue
    }
    const width = line.length - line.trimStart().length
    if (width === 0) break
    indent ??= width
    if (width < indent) break
    collected.push(line.slice(indent))
    index += 1
  }
  const trailingBlanks = []
  while (collected.length > 0 && collected[collected.length - 1] === '') {
    collected.pop()
    trailingBlanks.push('')
  }
  let value = style === '|' ? collected.join('\n') : foldLines(collected)
  if (chomp === 'clip') value = value === '' ? '' : `${value}\n`
  if (chomp === 'keep') value = `${value}\n${trailingBlanks.join('\n')}`
  return { value, next: index }
}

/** Fold block-scalar lines: single breaks become spaces, blank lines become newlines. */
function foldLines(lines) {
  const parts = []
  let paragraph = []
  const flush = () => {
    if (paragraph.length > 0) parts.push(paragraph.join(' '))
    paragraph = []
  }
  for (const line of lines) {
    if (line === '') {
      flush()
      continue
    }
    if (/^\s/.test(line)) {
      flush()
      parts.push(line)
      continue
    }
    paragraph.push(line)
  }
  flush()
  return parts.join('\n')
}

function parseNestedMapping(lines) {
  const result = {}
  for (const line of lines) {
    const match = /^\s+([A-Za-z0-9_-]+):(.*)$/.exec(line)
    if (match === null) continue
    const rest = match[2].trim()
    result[match[1]] = rest === '' ? null : parseScalar(rest)
  }
  return result
}

function parseScalar(text) {
  const trimmed = text.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replaceAll('\\"', '"').replaceAll('\\n', '\n').replaceAll('\\\\', '\\')
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'")
  }
  // Plain scalars keep YAML's resolution of its own three core types, so the
  // invocation switches compare as booleans with or without the yaml package.
  if (trimmed === '' || trimmed === '~' || trimmed.toLowerCase() === 'null') return null
  if (trimmed === 'true' || trimmed === 'True' || trimmed === 'TRUE') return true
  if (trimmed === 'false' || trimmed === 'False' || trimmed === 'FALSE') return false
  if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?$/.test(trimmed)) {
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric)) return numeric
  }
  return trimmed
}
