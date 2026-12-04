/**
 * One-click export for the plugin: the CLI counterpart of the page button.
 *
 * Usage: node scripts/export.mjs [outputDirectory]
 * Default output: <plugin>/dist
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleVersion, exportPluginZip } from '../bundle/lib/export.js'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = resolve(here, '..')
const bundleRoot = join(pluginRoot, 'bundle')
const outputDir = process.argv[2] === undefined ? join(pluginRoot, 'dist') : resolve(process.argv[2])

const version = await bundleVersion(bundleRoot)
const archive = await exportPluginZip(bundleRoot, version)
const file = join(outputDir, `dsh-dotnet-skills-${version}.zip`)
await mkdir(outputDir, { recursive: true })
await writeFile(file, archive)
console.log(`已导出：${file}`)
console.log(`大小：${(archive.length / 1024).toFixed(0)} KB`)
console.log('')
console.log('把 zip 发给对方，对方解压后在 DSH「插件 → 添加插件」里选择 dsh-dotnet-skills 文件夹即可。')
