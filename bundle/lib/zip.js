/**
 * Minimal store-only zip writer, no dependencies.
 *
 * The exported bundle is Markdown, JSON and JavaScript, so storing entries
 * uncompressed keeps the writer tiny and every normal unzip tool can open it.
 *
 * @module dsh-dotnet-skills/zip
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function dosTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, day }
}

function localHeader(fields) {
  const buffer = Buffer.alloc(30)
  buffer.writeUInt32LE(0x04034b50, 0)
  buffer.writeUInt16LE(fields.version, 4)
  buffer.writeUInt16LE(fields.flags ?? 0, 6)
  buffer.writeUInt16LE(fields.method ?? 0, 8)
  buffer.writeUInt16LE(fields.time, 10)
  buffer.writeUInt16LE(fields.day, 12)
  buffer.writeUInt32LE(fields.crc, 14)
  buffer.writeUInt32LE(fields.size, 18)
  buffer.writeUInt32LE(fields.size, 22)
  buffer.writeUInt16LE(fields.nameLength, 26)
  buffer.writeUInt16LE(0, 28)
  return buffer
}

function centralHeader(fields) {
  const buffer = Buffer.alloc(46)
  buffer.writeUInt32LE(0x02014b50, 0)
  buffer.writeUInt16LE(20, 4)
  buffer.writeUInt16LE(fields.version, 6)
  buffer.writeUInt16LE(fields.flags ?? 0, 8)
  buffer.writeUInt16LE(fields.method ?? 0, 10)
  buffer.writeUInt16LE(fields.time, 12)
  buffer.writeUInt16LE(fields.day, 14)
  buffer.writeUInt32LE(fields.crc, 16)
  buffer.writeUInt32LE(fields.size, 20)
  buffer.writeUInt32LE(fields.size, 24)
  buffer.writeUInt16LE(fields.nameLength, 28)
  buffer.writeUInt16LE(0, 30)
  buffer.writeUInt16LE(0, 32)
  buffer.writeUInt16LE(0, 34)
  buffer.writeUInt16LE(0, 36)
  buffer.writeUInt32LE(0, 38)
  buffer.writeUInt32LE(fields.offset, 42)
  return buffer
}

/**
 * Build one store-only zip.
 * @param entries - `{ path, data }` with forward-slash archive paths.
 * @param at - modification time for every entry.
 */
export function buildZip(entries, at = new Date()) {
  const stamp = dosTime(at)
  const local = []
  const central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path, 'utf8')
    const data = entry.data
    const crc = crc32(data)
    local.push(localHeader({ version: 20, time: stamp.time, day: stamp.day, crc, size: data.length, nameLength: name.length }), name, data)
    central.push(centralHeader({ version: 20, method: 0, time: stamp.time, day: stamp.day, crc, size: data.length, nameLength: name.length, offset }), name)
    offset += 30 + name.length + data.length
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...local, ...central, end])
}
