/**
 * Unit checks for the frontmatter description rewrite, on synthetic documents.
 * The corpus-wide property check lives in `test/source.mjs`, which localizes all
 * 108 real documents and compares their bodies to upstream.
 *
 * Usage: node test/localize.mjs
 */

import { localizeSkillDocument } from '../bundle/lib/localize.js'
import { parseSkillDocument } from '../bundle/lib/frontmatter.js'

let failures = 0
function check(condition, message) {
  if (condition) return
  failures += 1
  console.error(`FAIL ${message}`)
}

const GLOSS = '把 C# 请求路由到最合适的专项技能：重构、迁移、构建与诊断。'

/** Build a document from a frontmatter block and a fixed body. */
function document(frontmatter) {
  return `---\n${frontmatter}\n---\n\n# Title\n\nBody line one.\n\n\`\`\`bash\ndotnet build\n\`\`\`\n`
}

const fixtures = {
  folded: 'name: sample-skill\ndescription: >-\n  A long English description that\n  wraps across lines.\nlicense: MIT',
  literal: 'name: sample-skill\ndescription: |\n  First line.\n  Second line.\nlicense: MIT',
  quoted: 'name: sample-skill\ndescription: "Quoted: with a colon and a #hash."\nlicense: MIT',
  plain: 'name: sample-skill\ndescription: One short line.\nlicense: MIT',
  last: 'name: sample-skill\nlicense: MIT\ndescription: Last key in the block.',
  first: 'description: First key in the block.\nname: sample-skill\nlicense: MIT',
}

for (const [label, frontmatter] of Object.entries(fixtures)) {
  const raw = document(frontmatter)
  const rewritten = localizeSkillDocument(raw, { name: 'sample-skill', description: GLOSS })
  check(typeof rewritten === 'string', `${label}: rewritten`)
  if (typeof rewritten !== 'string') continue
  const before = parseSkillDocument(raw)
  const after = parseSkillDocument(rewritten)
  check(!('error' in after), `${label}: result parses`)
  if ('error' in after) continue
  check(after.name === before.name, `${label}: name preserved`)
  check(after.description === GLOSS, `${label}: description replaced (${JSON.stringify(after.description)})`)
  check(after.license === 'MIT', `${label}: other frontmatter keys preserved`)
  check(after.body === before.body, `${label}: body byte-identical`)
  check(rewritten.includes('\n---\n'), `${label}: closing fence preserved`)
  check(!rewritten.includes('\r\n'), `${label}: line endings normalized to LF`)
}

// A description needing quoting must not break the document.
const tricky = 'name: sample-skill\ndescription: Old.\nlicense: MIT'
const trickyGloss = '含冒号: 与引号 " 以及 #井号 和反斜杠 \\ 的说明。'
const trickyOut = localizeSkillDocument(document(tricky), { name: 'sample-skill', description: trickyGloss })
check(typeof trickyOut === 'string', 'tricky: rewritten')
if (typeof trickyOut === 'string') {
  const parsed = parseSkillDocument(trickyOut)
  check(!('error' in parsed) && parsed.description === trickyGloss, 'tricky: awkward characters survive the round trip')
}

// CRLF input must still be handled.
const crlf = localizeSkillDocument(document(fixtures.quoted).replaceAll('\n', '\r\n'), { name: 'sample-skill', description: GLOSS })
check(typeof crlf === 'string', 'crlf: rewritten')
if (typeof crlf === 'string') {
  const parsed = parseSkillDocument(crlf)
  check(!('error' in parsed) && parsed.description === GLOSS, 'crlf: description replaced')
}

// Unsafe or pointless inputs come back undefined so the caller keeps the original.
check(localizeSkillDocument('no frontmatter here', { name: 'x', description: GLOSS }) === undefined, 'no frontmatter is refused')
check(localizeSkillDocument(document(fixtures.plain), { name: 'other-name', description: GLOSS }) === undefined, 'a name mismatch is refused')
check(localizeSkillDocument(document(fixtures.plain), { name: 'sample-skill', description: '   ' }) === undefined, 'an empty gloss is refused')
check(localizeSkillDocument(document('name: sample-skill\nlicense: MIT'), { name: 'sample-skill', description: GLOSS }) === undefined, 'a document without a description is refused')

// Idempotent: localizing an already localized document is a no-op.
const once = localizeSkillDocument(document(fixtures.folded), { name: 'sample-skill', description: GLOSS })
const twice = localizeSkillDocument(once, { name: 'sample-skill', description: GLOSS })
check(twice === once, 'localizing twice produces the same document')

console.log(failures === 0 ? 'OK: frontmatter description rewrite is safe' : `FAILED: ${failures} check(s)`)
process.exit(failures === 0 ? 0 : 1)
