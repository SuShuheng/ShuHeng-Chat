// Only explicitly public Responses summaries enter this UI-only buffer.
// Track fence state independently: an opening fence may be many deltas
// outside the rolling window. Never promote its contents back to prose.
export class ResponseSummaryStream {
  private prose = ''
  private marker = ''
  private run = 0
  private fence = ''
  private fenceLength = 0
  private tag = ''
  private space = false

  append(input: string): string | undefined {
    for (const ch of input) {
      if (ch === '\x60' || ch === '~') {
        if (ch !== this.marker) {
          this.flushMarker()
          this.marker = ch
        }
        this.run++
        continue
      }
      this.flushMarker()
      if (this.fence) { continue }
      if (this.tag) {
        if (ch === '>') {
          this.tag = ''
          this.space = true
          continue
        }
        const invalid = this.tag === '<' ? !/[a-z!/?]/iu.test(ch) :
          /^<[a-z][a-z0-9:-]*$/iu.test(this.tag) && !/[a-z0-9:\s/-]/iu.test(ch)
        // A compact comparison (x<y, x<y and z) is not a markup opener.
        const comparison = /^<[a-z]$/iu.test(this.tag) && /\s/u.test(ch) &&
          !this.space && /[\p{L}\d]$/u.test(this.prose)
        if (invalid || comparison || ch === '\r' || ch === '\n' || this.tag.length >= 128) {
          this.add(this.tag.replace(/[\s\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu,' '))
          this.tag = ''
        } else {
          this.tag += ch
          continue
        }
      }
      if (ch === '<') {
        this.tag = '<'
      } else if (/[\s\p{Cc}\u202A-\u202E\u2066-\u2069]/u.test(ch)) {
        this.space = true
      } else {
        this.add(ch)
      }
    }
    if (this.prose.length > 4096) {
      const chars = Array.from(this.prose)
      if (chars.length > 4096) { this.prose = '…' + chars.slice(-4095).join('') }
    }
    return this.prose || undefined
  }

  private flushMarker() {
    if (!this.run) { return }
    if (this.fence) {
      if (this.marker === this.fence && this.run >= this.fenceLength) { this.fence = '' }
    } else if (this.run >= 3) {
      this.fence = this.marker
      this.fenceLength = this.run
      this.space = true
    } else if (!this.tag) {
      this.add(this.marker.repeat(this.run))
    }
    this.run = 0
    this.marker = ''
  }

  private add(text: string) {
    this.prose += (this.space && this.prose ? ' ' : '') + text
    this.space = false
    // Bound transient memory even on very large terminal snapshots.
    if (this.prose.length > 16384) {
      const offset = this.prose.length - 8192
      const lowSurrogate = /[\uDC00-\uDFFF]/.test(this.prose[offset])
      this.prose = '…' + this.prose.slice(offset + Number(lowSurrogate))
    }
  }
}

export function cleanResponseSummary(input:unknown): string | undefined {
  return typeof input === 'string' ? new ResponseSummaryStream().append(input) : undefined
}
