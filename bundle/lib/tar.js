/**
 * Minimal POSIX tar reader for the repository archive GitHub serves.
 *
 * `codeload.github.com` produces `git archive` output: plain ustar headers with
 * a `prefix` field for long paths, occasionally a GNU long-name record. That is
 * all this reader accepts, which keeps it small and dependency-free.
 *
 * @module dsh-dotnet-skills/tar
 */

const BLOCK = 512

/**
 * Read every regular file from an uncompressed tar buffer.
 * @param buffer - the complete tar archive.
 * @returns Files with their archive path and content.
 */
export function readTar(buffer) {
  const files = []
  const readText = (start, length) => {
    const slice = buffer.subarray(start, start + length)
    const end = slice.indexOf(0)
    return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8')
  }
  const readOctal = (start, length) => {
    const text = readText(start, length).trim()
    if (text === '') return 0
    const value = Number.parseInt(text, 8)
    return Number.isFinite(value) ? value : 0
  }
  let offset = 0
  let pendingName
  while (offset + BLOCK <= buffer.length) {
    const name = readText(offset, 100)
    if (name === '') break
    const mode = readOctal(offset + 100, 8)
    const size = readOctal(offset + 124, 12)
    const type = readText(offset + 156, 1) || '0'
    const prefix = readText(offset + 345, 155)
    const dataStart = offset + BLOCK
    const data = buffer.subarray(dataStart, dataStart + size)
    offset = dataStart + Math.ceil(size / BLOCK) * BLOCK
    if (type === 'L') {
      // GNU long name: the next header's name is empty and this holds the path.
      pendingName = data.toString('utf8').replace(/\0+$/, '')
      continue
    }
    const path = pendingName ?? (prefix === '' ? name : `${prefix}/${name}`)
    pendingName = undefined
    const isFile = type === '0' || type === '\0' || type === '7'
    if (isFile) files.push({ path, mode, data })
  }
  return files
}

/**
 * Drop the archive's single top-level directory from a path.
 * @param path - path as it appears in the archive.
 * @returns The path relative to the repository root.
 */
export function repositoryPath(path) {
  const slash = path.indexOf('/')
  return slash === -1 ? '' : path.slice(slash + 1)
}
