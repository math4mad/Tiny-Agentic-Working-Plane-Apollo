/**
 * 极简 ZIP 打包器（仅 store 存储、不压缩），用于导出项目附件。
 *
 * 不引入额外依赖：附件本身多为已压缩格式（图片 / PDF / 文档 / 压缩包），
 * store 模式足够且实现可控。文件名使用 UTF-8（通用标志位 bit 11）。
 */

/** 一个待写入 ZIP 的文件条目。 */
export interface ZipEntry {
  name: string
  data: Uint8Array
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { time: number; date: number } {
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | (Math.floor(date.getSeconds() / 2) & 0x1f)
  const day =
    ((Math.max(1980, date.getFullYear()) - 1980) << 9) |
    ((date.getMonth() + 1) << 5) |
    date.getDate()
  return { time, date: day }
}

/** 把若干条目打包成 ZIP Buffer。 */
export function createZipBuffer(entries: readonly ZipEntry[], now = new Date()): Buffer {
  const { time, date } = dosDateTime(now)
  const encoder = new TextEncoder()
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const data = entry.data
    const crc = crc32(data)
    const flags = 0x0800

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(0, 8)
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.byteLength, 18)
    local.writeUInt32LE(data.byteLength, 22)
    local.writeUInt16LE(name.byteLength, 26)
    local.writeUInt16LE(0, 28)
    chunks.push(local, Buffer.from(name), Buffer.from(data))

    const descriptor = Buffer.alloc(46)
    descriptor.writeUInt32LE(0x02014b50, 0)
    descriptor.writeUInt16LE(20, 4)
    descriptor.writeUInt16LE(20, 6)
    descriptor.writeUInt16LE(flags, 8)
    descriptor.writeUInt16LE(0, 10)
    descriptor.writeUInt16LE(time, 12)
    descriptor.writeUInt16LE(date, 14)
    descriptor.writeUInt32LE(crc, 16)
    descriptor.writeUInt32LE(data.byteLength, 20)
    descriptor.writeUInt32LE(data.byteLength, 24)
    descriptor.writeUInt16LE(name.byteLength, 28)
    descriptor.writeUInt16LE(0, 30)
    descriptor.writeUInt16LE(0, 32)
    descriptor.writeUInt16LE(0, 34)
    descriptor.writeUInt16LE(0, 36)
    descriptor.writeUInt32LE(0, 38)
    descriptor.writeUInt32LE(offset, 42)
    central.push(descriptor, Buffer.from(name))

    offset += local.byteLength + name.byteLength + data.byteLength
  }

  const centralSize = central.reduce((sum, chunk) => sum + chunk.byteLength, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...chunks, ...central, end])
}
