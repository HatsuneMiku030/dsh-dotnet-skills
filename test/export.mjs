/**
 * The exported plugin zip must contain the whole bundle and the install note.
 *
 * Usage: node test/export.mjs
 */

import { fileURLToPath } from 'node:url'
import { bundleVersion, exportPluginZip } from '../bundle/lib/export.js'

let failures = 0
function check(condition, message) {
  if (condition) return
  failures += 1
  console.error('FAIL ' + message)
}

const bundleRoot = fileURLToPath(new URL('../bundle/', import.meta.url))
const version = await bundleVersion(bundleRoot)
const archive = await exportPluginZip(bundleRoot, version)
check(archive.length > 20_000, 'archive contains the plugin code')
check(archive.readUInt32LE(0) === 0x04034b50, 'starts with a local file header')

// Read the central directory for entry names.
const names = []
let endOfCentral = archive.length - 22
while (endOfCentral >= 0 && archive.readUInt32LE(endOfCentral) !== 0x06054b50) endOfCentral -= 1
check(endOfCentral >= 0, 'end of central directory is present')
let cursor = endOfCentral >= 0 ? archive.readUInt32LE(endOfCentral + 16) : 0
while (cursor + 46 <= archive.length && archive.readUInt32LE(cursor) === 0x02014b50) {
  const nameLength = archive.readUInt16LE(cursor + 28)
  const extraLength = archive.readUInt16LE(cursor + 30)
  const commentLength = archive.readUInt16LE(cursor + 32)
  names.push(archive.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8'))
  cursor += 46 + nameLength + extraLength + commentLength
}

check(names.includes('dsh-dotnet-skills/package.json'), 'package manifest is present')
check(names.includes('dsh-dotnet-skills/index.js'), 'host half is present')
check(names.includes('dsh-dotnet-skills/client.js'), 'client half is present')
check(names.includes('dsh-dotnet-skills/lib/install.js'), 'installer module is present')
check(names.includes('dsh-dotnet-skills/lib/export.js'), 'exporter module is present')
check(names.includes('dsh-dotnet-skills/ui/app.js'), 'manager page script is present')
check(names.includes('dsh-dotnet-skills/data/zh.json'), 'Chinese description data is present')
check(names.includes('dsh-dotnet-skills/INSTALL.zh.md'), 'installation notes are present')
check(!names.some((name) => name.includes('/test/')), 'tests are not exported')
check(!names.some((name) => name.includes('/docs/')), 'screenshots are not exported')
check(!names.some((name) => name.includes('/scripts/')), 'local scripts are not exported')
check(!names.some((name) => name.includes('/skills/')), 'installed skill files are not exported')

if (failures > 0) {
  console.error(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('OK: export produces a valid zip with the plugin bundle and an install note')
