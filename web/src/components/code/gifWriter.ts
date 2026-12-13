// GIF89a, full-frame disposal to transparent background. Each local palette
// keeps flat artwork exact. Gradients use a stable 6x7x6 colour cube.
const MAX_BYTES = 8 * 1024 * 1024

function indexed(rgba: Uint8ClampedArray) {
  const palette = new Uint8Array(256 * 3),
    pixels = new Uint8Array(rgba.length / 4)
  const colors = new Map<number, number>()
  for (let p = 0; p < pixels.length; p++) {
    const i = p * 4
    if (rgba[i + 3] < 128) {
      continue
    }
    const color = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2]
    let value = colors.get(color)
    if (!value) {
      if (colors.size === 255) {
        for (let k = 0; k < 252; k++) {
          palette[3 * k + 3] = Math.round((Math.floor(k / 42) * 255) / 5)
          palette[3 * k + 4] = Math.round(((Math.floor(k / 6) % 7) * 255) / 6)
          palette[3 * k + 5] = (k % 6) * 51
        }
        for (let j = 0; j < rgba.length; j += 4) {
          pixels[j / 4] =
            rgba[j + 3] < 128
              ? 0
              : 1 +
                42 * Math.round(rgba[j] / 51) +
                6 * Math.round((rgba[j + 1] * 6) / 255) +
                Math.round(rgba[j + 2] / 51)
        }
        break
      }
      value = colors.size + 1
      colors.set(color, value)
      palette.set(rgba.subarray(i, i + 3), value * 3)
    }
    pixels[p] = value
  }
  return { palette, pixels }
}

// Write GIF LZW directly into ≤255-byte GIF subblocks. Reset the table at
// 4096 entries. Grow the code size *after* the decoder can add the entry.
function compressed(pixels: Uint8Array, write: (byte: number) => void) {
  const table = new Map<number, number>()
  let bits = 0,
    shift = 0,
    width = 9,
    next = 258
  const block = new Uint8Array(255)
  let size = 0
  const flush = () => {
    if (size) {
      write(size)
      for (let i = 0; i < size; i++) {
        write(block[i])
      }
      size = 0
    }
  }
  const octet = (n: number) => {
    block[size++] = n
    if (size === 255) {
      flush()
    }
  }
  const emit = (value: number) => {
    bits |= value << shift
    shift += width
    while (shift >= 8) {
      octet(bits)
      bits >>>= 8
      shift -= 8
    }
    if (next === 1 << width && width < 12) {
      width++
    }
  }
  write(8)
  emit(256)
  let prefix = pixels[0]
  for (let i = 1; i < pixels.length; i++) {
    const key = prefix * 256 + pixels[i]
    const value = table.get(key)
    if (value !== undefined) {
      prefix = value
      continue
    }
    emit(prefix)
    if (next < 4096) {
      table.set(key, next++)
    } else {
      emit(256)
      table.clear()
      width = 9
      next = 258
    }
    prefix = pixels[i]
  }
  emit(prefix)
  emit(257)
  if (shift) {
    octet(bits)
  }
  flush()
  write(0)
}

export function gifWriter(width: number, height: number, loop: boolean) {
  const data = new Uint8Array(MAX_BYTES)
  let used = 0
  const write = (v: number) => {
    if (used >= MAX_BYTES) {
      throw Error('too-large')
    }
    data[used++] = v
  }
  const short = (n: number) => {
    write(n)
    write(n >> 8)
  }
  const string = (s: string) => {
    for (const ch of s) {
      write(ch.charCodeAt(0))
    }
  }
  string('GIF89a')
  short(width)
  short(height)
  ;[0xf0, 0, 0, 0, 0, 0, 255, 255, 255].forEach(write)
  if (loop) {
    ;[0x21, 0xff, 11].forEach(write)
    string('NETSCAPE2.0')
    ;[3, 1, 0, 0, 0].forEach(write)
  }
  let first: Uint8Array | undefined,
    changed = false
  return {
    add(rgba: Uint8ClampedArray, delay: number) {
      const { pixels, palette } = indexed(rgba)
      const begin = used
      ;[0x21, 0xf9, 4, 9].forEach(write)
      short(delay)
      write(0)
      write(0)
      write(0x2c)
      short(0)
      short(0)
      short(width)
      short(height)
      write(0x87)
      palette.forEach(write)
      compressed(pixels, write)
      const frame = data.subarray(begin + 8, used)
      if (!first) {
        first = frame
      } else if (!changed) {
        changed = frame.length !== first.length || frame.some((v, i) => first?.[i] !== v)
      }
    },
    finish() {
      // Never claim an unsupported animation exported as a still GIF.
      if (!changed) {
        throw Error('still')
      }
      write(0x3b)
      return new Blob([data.subarray(0, used)], { type: 'image/gif' })
    },
  }
}
