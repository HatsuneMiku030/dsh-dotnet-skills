/**
 * Verification of the upstream access, catalog derivation, and install/remove
 * cycle, run against a throwaway DSH home so the real user skills root is never
 * touched.
 *
 * Usage: node test/source.mjs
 */

import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const scratch = await mkdtemp(join(tmpdir(), 'dsh-dotnet-skills-test-'))
process.env.DSH_HOME = scratch

const { buildCatalog, readArchive, readRepository, resolveHead } = await import('../bundle/lib/source.js')
const { buildView, installPlugins, removePlugins } = await import('../bundle/lib/install.js')
const { loadTranslations, translationCoverage } = await import('../bundle/lib/i18n.js')
const { parseSkillDocument } = await import('../bundle/lib/frontmatter.js')
const { paths, readCatalog, readState, writeCatalog } = await import('../bundle/lib/state.js')

let failures = 0
function check(condition, message) {
  if (condition) return
  failures += 1
  console.error(`FAIL ${message}`)
}

console.log(`scratch home ${scratch}`)

// 1. Resolve the tracked branch over the GitHub API.
const head = await resolveHead({ branch: 'main' })
check(/^[0-9a-f]{40}$/.test(head.commit), 'resolveHead returns a commit id')
check(typeof head.committedAt === 'string', 'resolveHead returns a committer date')
console.log(`head        ${head.commit.slice(0, 7)} (${head.committedAt})`)

// 2. Download and index the archive; the second read must come from the cache.
const started = Date.now()
const archive = await readArchive({ commit: head.commit })
const downloadMs = Date.now() - started
const cachedMs = await (async () => { const t = Date.now(); await readArchive({ commit: head.commit }); return Date.now() - t })()
check(archive.length > 100_000, `archive has content (${archive.length} bytes)`)
check(cachedMs < downloadMs, `second archive read is served from the cache (${cachedMs}ms vs ${downloadMs}ms)`)
const entries = readRepository(archive)
check(entries.size > 1000, `repository index holds ${entries.size} files`)
check(entries.has('.agents/plugins/marketplace.json'), 'index exposes the marketplace manifest')
console.log(`archive     ${archive.length} bytes, ${entries.size} files, ${downloadMs}ms download, ${cachedMs}ms cached`)

// 3. Derive the catalog.
const catalog = buildCatalog({ entries, commit: head.commit, committedAt: head.committedAt, branch: 'main' })
check(catalog.plugins.length === 17, `catalog lists 17 plugin groups (${catalog.plugins.length})`)
check(catalog.totals.skills === 108, `catalog lists 108 skills (${catalog.totals.skills})`)
check(catalog.totals.invocable === 104, `104 skills are model-invocable (${catalog.totals.invocable})`)
check(catalog.plugins.filter((plugin) => plugin.official).length === 16, '16 groups are listed in the upstream marketplace')
check(catalog.plugins.every((plugin) => /^[0-9a-f]{64}$/.test(plugin.digest)), 'every plugin carries a content digest')
const names = catalog.plugins.flatMap((plugin) => plugin.skills.map((skill) => skill.name))
check(new Set(names).size === names.length, 'skill names are unique across groups')
check(names.every((name) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)), 'every skill name is kebab-case')
const nonInvocable = catalog.plugins.flatMap((plugin) => plugin.skills).filter((skill) => !skill.invocable).map((skill) => skill.name)
check(nonInvocable.length === 4, `four reference-only skills are marked non-invocable (${nonInvocable.join(', ')})`)
console.log(`catalog     ${catalog.plugins.length} groups, ${catalog.totals.skills} skills, ${catalog.totals.invocable} invocable`)
console.log(`digest      dotnet-test ${catalog.plugins.find((plugin) => plugin.id === 'dotnet-test').digest.slice(0, 12)}…`)

await writeCatalog(catalog)

// 3b. Chinese glosses must cover the whole catalog; a new upstream skill shows
// up here as a failure, which is the reminder to translate it.
const translations = await loadTranslations()
const coverage = translationCoverage(translations)
check(coverage.groups === catalog.plugins.length, `every group has a Chinese description (${coverage.groups}/${catalog.plugins.length})`)
check(coverage.skills === catalog.totals.skills, `every skill has a Chinese description (${coverage.skills}/${catalog.totals.skills})`)
for (const plugin of catalog.plugins) {
  check(typeof translations.groups[plugin.id]?.description === 'string', `${plugin.id}: Chinese group description`)
  check(typeof translations.groups[plugin.id]?.label === 'string', `${plugin.id}: Chinese group label`)
  for (const skill of plugin.skills) {
    check(typeof translations.skills[skill.name] === 'string', `${skill.name}: Chinese skill description`)
  }
}
const lengths = Object.values(translations.skills).map((value) => [...value].length)
check(Math.min(...lengths) >= 20, `shortest Chinese gloss is still a sentence (${Math.min(...lengths)} chars)`)
console.log(`zh          ${coverage.groups} groups, ${coverage.skills} skills, ${Math.min(...lengths)}-${Math.max(...lengths)} chars`)

// 4. Install one small group, then every group.
const context = { catalog, entries, translations }
const single = await installPlugins(['dotnet-ai'], context)
check(single.length === 1 && single[0].ok === true, 'installing dotnet-ai succeeds')
const aiSkill = join(paths().skillsDir, 'technology-selection')
check((await stat(aiSkill)).isDirectory(), 'technology-selection was written to the user skills root')
check((await stat(join(aiSkill, 'SKILL.md'))).isFile(), 'the installed skill keeps its SKILL.md')
const body = await readFile(join(aiSkill, 'SKILL.md'), 'utf8')
check(body.startsWith('---'), 'the installed document still carries its frontmatter')

const everything = await installPlugins(catalog.plugins.map((plugin) => plugin.id), context)
check(everything.every((result) => result.ok), 'installing every group succeeds')
const installedNames = (await readdir(paths().skillsDir)).sort()
check(installedNames.length === 108, `108 skill directories exist (${installedNames.length})`)
const warnings = everything.flatMap((result) => result.warnings ?? [])
check(warnings.length === 0, `no install warnings (${warnings.slice(0, 3).join(' | ')})`)
const state = await readState()
check(Object.keys(state.plugins).length === 17, 'the install record covers 17 groups')
check(state.plugins['dotnet-test'].skills.length === 24, 'dotnet-test records 24 skills')
check(state.plugins['dotnet-test'].digest === catalog.plugins.find((plugin) => plugin.id === 'dotnet-test').digest, 'the install record keeps the digest')
check(Object.values(state.plugins).every((record) => record.localized === true), 'every group records that its descriptions were localized')

// 4b. Every installed skill document carries the Chinese description while its
// instruction body is byte-identical to upstream.
let localizedDocuments = 0
for (const plugin of catalog.plugins) {
  for (const skill of plugin.skills) {
    const upstream = entries.get(`plugins/${plugin.id}/skills/${skill.directory}/SKILL.md`).data.toString('utf8')
    const installed = await readFile(join(paths().skillsDir, skill.name, 'SKILL.md'), 'utf8')
    const before = parseSkillDocument(upstream)
    const after = parseSkillDocument(installed)
    check(!('error' in after), `${skill.name}: installed document still parses`)
    if ('error' in after || 'error' in before) continue
    check(after.name === before.name, `${skill.name}: name preserved`)
    check(after.description === translations.skills[skill.name], `${skill.name}: description replaced with the Chinese gloss`)
    check(after.body === before.body, `${skill.name}: instruction body untouched`)
    localizedDocuments += 1
  }
}
check(localizedDocuments === 108, `108 documents localized (${localizedDocuments})`)

// 4c. Turning it off leaves the upstream English in place.
await installPlugins(['dotnet-winforms'], { catalog, entries, translations, translateDescriptions: false })
const englishOnly = parseSkillDocument(await readFile(join(paths().skillsDir, 'winforms-expert', 'SKILL.md'), 'utf8'))
check(englishOnly.description !== translations.skills['winforms-expert'], 'with the toggle off the upstream description stays')
check((await readState()).plugins['dotnet-winforms'].localized === false, 'the record reflects the toggle')
await installPlugins(['dotnet-winforms'], { catalog, entries, translations })

// 5. The view model the page renders.
const view = buildView({ catalog, state })
check(view.summary.installedPlugins === 17, 'view reports 17 installed groups')
check(view.summary.updateablePlugins === 0, 'view reports nothing to update right after install')
check(view.summary.installedSkills === 108, 'view reports 108 installed skills')
check(view.plugins.every((plugin) => plugin.installed !== null && plugin.installed.updateAvailable === false), 'no group is marked updateable')
check(view.plugins.every((plugin) => Array.isArray(plugin.skills) && plugin.skills.length > 0), 'every group lists its skills')
check(typeof view.source.shortCommit === 'string' && view.source.shortCommit.length === 7, 'view carries a short commit')

// A changed upstream digest must surface as an update for that group only.
const changed = structuredClone(catalog)
changed.plugins.find((plugin) => plugin.id === 'dotnet-maui').digest = 'f'.repeat(64)
const changedView = buildView({ catalog: changed, state })
check(changedView.summary.updateablePlugins === 1, 'a changed digest marks exactly one group updateable')
check(changedView.plugins.find((plugin) => plugin.id === 'dotnet-maui').installed.updateAvailable === true, 'the changed group reports an update')

// 6. Remove a group and confirm only its own directories disappear.
const removed = await removePlugins(['dotnet-maui'])
check(removed[0].ok === true && removed[0].removed === 8, 'removing dotnet-maui deletes its eight skills')
check((await readdir(paths().skillsDir)).length === 100, 'the other 100 skill directories are untouched')
check((await readState()).plugins['dotnet-maui'] === undefined, 'the install record drops the removed group')
const again = await removePlugins(['dotnet-maui'])
check(again[0].ok === false, 'removing a group twice reports a failure instead of throwing')

// 7. Reinstalling restores it.
await installPlugins(['dotnet-maui'], context)
check((await readdir(paths().skillsDir)).length === 108, 'reinstalling restores the group')

await rm(scratch, { recursive: true, force: true })
console.log(`\n${failures === 0 ? 'OK: catalog, install, remove, and the view model all check out' : `FAILED: ${failures} check(s)`}`)
process.exit(failures === 0 ? 0 : 1)
