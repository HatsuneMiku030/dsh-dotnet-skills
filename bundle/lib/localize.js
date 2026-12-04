/**
 * Localizing an installed skill document.
 *
 * A `SKILL.md` file is two things: a YAML frontmatter block that the skill
 * catalog reads, and an instruction body that the model follows. Only the
 * frontmatter `description` is rewritten here — the body carries commands,
 * flags, file paths, and code, which must stay exactly as upstream wrote them.
 *
 * The rewrite is validated by parsing its own result, so a document whose
 * frontmatter this module cannot handle is left untouched rather than corrupted.
 *
 * @module dsh-dotnet-skills/localize
 */

import { parseSkillDocument } from './frontmatter.js'

const FRONTMATTER_KEY = /^description\s*:/

/**
 * Replace the frontmatter description of one skill document.
 * @param raw - the document as it came from upstream.
 * @param localized - the replacement description, plus the skill name to verify against.
 * @returns The rewritten document, or undefined when the rewrite is unsafe or unnecessary.
 */
export function localizeSkillDocument(raw, localized) {
  const name = localized?.name
  const description = localized?.description
  if (typeof raw !== 'string' || typeof name !== 'string' || typeof description !== 'string') return undefined
  if (description.trim() === '') return undefined

  const text = raw.replaceAll('\r\n', '\n')
  if (!text.startsWith('---\n')) return undefined
  const lines = text.split('\n')
  const closing = lines.indexOf('---', 1)
  if (closing < 1) return undefined

  let start = -1
  for (let index = 1; index < closing; index += 1) {
    if (FRONTMATTER_KEY.test(lines[index])) {
      start = index
      break
    }
  }
  if (start < 0) return undefined

  // The value runs to the next top-level key; continuation lines are indented
  // or blank (block scalars and folded plain scalars).
  let end = start + 1
  while (end < closing) {
    const line = lines[end]
    if (line.trim() === '' || /^[ \t]/.test(line)) {
      end += 1
      continue
    }
    break
  }
  while (end > start + 1 && lines[end - 1].trim() === '') end -= 1

  const next = [
    ...lines.slice(0, start),
    `description: ${yamlScalar(description)}`,
    ...lines.slice(end),
  ].join('\n')

  // Never hand back a document this module cannot parse, or one whose identity
  // moved: a broken SKILL.md silently disappears from the skill catalog.
  const parsed = parseSkillDocument(next)
  if ('error' in parsed) return undefined
  if (parsed.name !== name) return undefined
  if (parsed.description === undefined) return undefined
  return next
}

/**
 * Quote a scalar for the YAML frontmatter.
 *
 * A JSON string is a valid YAML double-quoted scalar for printable text, and it
 * is the one form that stays correct for colons, hashes, and quotes.
 * @param text - the description to quote.
 * @returns The quoted scalar.
 */
function yamlScalar(text) {
  return JSON.stringify(text)
}
