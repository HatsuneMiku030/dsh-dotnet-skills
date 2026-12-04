/**
 * Point the repository at your own npm scope and GitHub account.
 *
 * Usage:
 *   node scripts/configure.mjs --scope @acme --github acme
 *
 * It updates the three places that must agree on the package name
 * (package.json, cordis.patch.yml, client.js) plus repository/homepage/bugs
 * and the README placeholders.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
function option(name) {
  const index = args.indexOf('--' + name)
  return index >= 0 ? args[index + 1] : undefined
}

let scope = option('scope')
let github = option('github')
const repoName = option('repo') ?? path.basename(root)
if (scope !== undefined) scope = scope.trim().toLowerCase()
if (github !== undefined) github = github.trim()
if (scope !== undefined && !/^@[a-z0-9][a-z0-9._-]*$/.test(scope)) {
  console.error('--scope must look like @your-name')
  process.exit(1)
}
if (github !== undefined && !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(github)) {
  console.error('--github must be a GitHub user or organization name')
  process.exit(1)
}

const bundle = path.join(root, 'bundle')
const manifestPath = path.join(bundle, 'package.json')
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
const base = manifest.name.includes('/') ? manifest.name.split('/').pop() : manifest.name
const nextName = scope === undefined ? base : scope + '/' + base
manifest.name = nextName
if (github !== undefined) {
  manifest.author = github
  manifest.repository = { type: 'git', url: 'https://github.com/' + github + '/' + repoName + '.git', directory: 'bundle' }
  manifest.homepage = 'https://github.com/' + github + '/' + repoName + '#readme'
  manifest.bugs = { url: 'https://github.com/' + github + '/' + repoName + '/issues' }
  manifest.publishConfig = { access: 'public' }
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

const patchPath = path.join(bundle, 'cordis.patch.yml')
let patch = fs.readFileSync(patchPath, 'utf8')
patch = patch.replace(/^(\s*name:\s*).*$/m, (_match, prefix) => prefix + "'" + nextName + "'")
fs.writeFileSync(patchPath, patch)

const clientPath = path.join(bundle, 'client.js')
let client = fs.readFileSync(clientPath, 'utf8')
client = client.replace(/(window\.__ModuleLoader__\.load\(\{\s*\n\s*id:\s*')[^']*(')/, (_match, head, tail) => head + nextName + tail)
fs.writeFileSync(clientPath, client)

// Both READMEs: the repository one and the one npm renders for the bundle.
function rewriteReadme(readmePath) {
  let readme = fs.readFileSync(readmePath, 'utf8')
  readme = readme.replaceAll('@your-scope/' + base, nextName)
  if (github !== undefined) readme = readme.replaceAll('your-name/' + repoName, github + '/' + repoName)
  fs.writeFileSync(readmePath, readme)
}
rewriteReadme(path.join(root, 'README.md'))
rewriteReadme(path.join(bundle, 'README.md'))

console.log('package name:', nextName)
console.log('release row name:', nextName)
console.log('client factory id:', nextName)
if (github !== undefined) console.log('repository: https://github.com/' + github + '/' + repoName)
