/**
 * One-click export of this bundle as a distributable zip.
 *
 * The archive keeps the plugin half only — code, UI, Chinese description data,
 * icon and README — plus an `INSTALL.zh.md`. Installed skill files are not
 * bundled: this plugin fetches them from github.com/dotnet/skills after
 * installation (the page's 检查更新 / 全部安装), so the zip stays small and the
 * recipient always gets the current upstream content.
 *
 * @module dsh-dotnet-skills/export
 */

import { readFile, readdir, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { buildZip } from './zip.js'

const TOP = 'dsh-dotnet-skills'

const INCLUDE = [
  'package.json',
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'README.md',
  'lib',
  'data',
  'ui',
  'locale',
]

/** Every file under one include entry, as archive-relative paths. */
async function collect(root, entry, out) {
  const full = join(root, entry)
  let info
  try {
    info = await stat(full)
  } catch {
    return
  }
  if (info.isDirectory()) {
    for (const child of await readdir(full)) await collect(root, join(entry, child), out)
    return
  }
  if (!info.isFile()) return
  out.push({ path: `${TOP}/${entry.split(sep).join('/')}`, file: full })
}

/** Installation notes placed inside the archive. */
export function installNote(version, at = new Date()) {
  const date = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
  return `# 安装说明 · .NET 技能（dsh-dotnet-skills ${version}）

这是一个 DeepSeek Harness 插件（bundle），导出于 ${date}。它把
[github.com/dotnet/skills](https://github.com/dotnet/skills) 上 .NET 团队维护的技能
安装成普通技能，并在侧栏提供一个管理页面。

## 装之前

- 需要 DeepSeek Harness **0.2.2-rc.5** 或同系列的桌面版；版本差异较大时插件可能加载失败。
- **技能本体不随包携带**：安装插件后，在页面里点「检查更新」→「全部安装」，会从 GitHub
  读取当前上游内容并写入本机技能目录。所以第一次使用需要能访问 github.com。
- 安装后技能对每个工作区、每个会话都可用；每个对话里可以用输入框下方的「.NET 技能」
  开关决定本对话是否启用。

## 安装（桌面版，推荐）

1. 解压本压缩包，得到一个 \`dsh-dotnet-skills\` 文件夹（**放一个长期不动的目录**，
   本地安装是链接安装，删掉文件夹插件就失效）。
2. 打开 DeepSeek Harness → **插件** → **添加插件** → 选择这个文件夹。
3. 在插件列表里找到「.NET 技能」，打开开关。
4. **刷新一次页面**，左侧栏出现「.NET 技能」入口。
5. 进入页面点「检查更新」，再点「全部安装」（或按分组单独安装）。

如果界面里找不到「添加插件」，可以让 DSH 执行：把本文件夹的绝对路径传给
\`plugin_manager\` 的 \`install_bundle\`。

## 安装（命令行）

\`\`\`sh
dsh plugin --profile desktop add /绝对路径/dsh-dotnet-skills
\`\`\`

## 卸载

插件页里关掉开关或移除即可；已安装的技能文件保留在 \`~/.dsh/dotnet-skills/\` 下。
`
}

/**
 * Build the downloadable archive for the running bundle.
 * @param root - the bundle directory.
 * @param version - package version for the install note.
 * @returns The zip bytes.
 */
export async function exportPluginZip(root, version) {
  const list = []
  for (const entry of INCLUDE) await collect(root, entry, list)
  const entries = []
  for (const item of list) entries.push({ path: item.path, data: await readFile(item.file) })
  entries.push({ path: `${TOP}/INSTALL.zh.md`, data: Buffer.from(installNote(version), 'utf8') })
  return buildZip(entries)
}

/** Read the bundle version for a stable file name. */
export async function bundleVersion(root) {
  try {
    const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
}
