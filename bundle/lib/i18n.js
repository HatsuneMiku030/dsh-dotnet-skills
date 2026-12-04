/**
 * Curated Chinese glosses for the catalog.
 *
 * The upstream repository ships English descriptions only, so this plugin keeps
 * hand-written Chinese summaries for the groups and their skills. They are
 * keyed by upstream id, which means an upstream update never invalidates them
 * unless a name is actually renamed; anything missing falls back to English.
 *
 * The file is read through its modification time, so editing the shipped data
 * takes effect without restarting the Host.
 *
 * @module dsh-dotnet-skills/i18n
 */

import { readFile, stat } from 'node:fs/promises'

const SOURCE = new URL('../data/zh.json', import.meta.url)
const EMPTY = { groups: {}, skills: {} }

let cached

/**
 * Read the Chinese catalog, reusing the parse while the file is unchanged.
 * @returns Group records keyed by id and skill glosses keyed by skill name.
 */
export async function loadTranslations() {
  let stamp
  try {
    stamp = (await stat(SOURCE)).mtimeMs
  } catch {
    return EMPTY
  }
  if (cached !== undefined && cached.stamp === stamp) return cached.value
  let value = EMPTY
  try {
    value = normalize(JSON.parse(await readFile(SOURCE, 'utf8')))
  } catch {
    // A malformed file is a packaging mistake; degrade to English rather than
    // failing every page load and every install.
    value = EMPTY
  }
  cached = { stamp, value }
  return value
}

function normalize(document) {
  const groups = {}
  for (const [id, value] of Object.entries(document?.groups ?? {})) {
    if (value === null || typeof value !== 'object') continue
    const label = typeof value.label === 'string' ? value.label.trim() : ''
    const description = typeof value.description === 'string' ? value.description.trim() : ''
    if (label === '' && description === '') continue
    groups[id] = { ...label === '' ? {} : { label }, ...description === '' ? {} : { description } }
  }
  const skills = {}
  for (const [name, value] of Object.entries(document?.skills ?? {})) {
    if (typeof value !== 'string') continue
    const description = value.trim()
    if (description !== '') skills[name] = description
  }
  return { groups, skills }
}

/**
 * Report coverage, for diagnostics and for the page's completeness hint.
 * @param translations - the value returned by {@link loadTranslations}.
 * @returns Counts of translated groups and skills.
 */
export function translationCoverage(translations) {
  return {
    groups: Object.keys(translations.groups).length,
    skills: Object.keys(translations.skills).length,
  }
}
