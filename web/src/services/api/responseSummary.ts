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
  private lineBreak = false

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
      } else if (ch === '\r' || ch === '\n') {
        this.lineBreak = true
        this.space = true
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
    // Expose a pending inline delimiter without consuming it. A subsequent
    // delta can still grow it into a fence; the contents never enter prose.
    if (!this.fence && !this.tag && this.run > 0 && this.run < 3) {
      const separator=this.space && this.prose ? this.lineBreak ? '\n' : ' ' : ''
      return this.prose + separator + this.marker.repeat(this.run)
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
    this.prose += (this.space && this.prose ? this.lineBreak ? '\n' : ' ' : '') + text
    this.space = false
    this.lineBreak = false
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


export const isPublicGPTReasoningModel = (model:string) =>
  /(?:^|[/:])(?:gpt[-_](?:5|6)(?:[._:@-]|$)|o3(?:[-.:@]|$)|o4-mini(?:[-.:@]|$))/i.test(model)

/** Magpie Chat Completions can relay adjacent bold status items without
 * inserting a separator between the closing and opening delimiters. */
export function latestRelaySummary(input:string):string|undefined {
  const clean=cleanResponseSummary(input)
  if(!clean) return
  const parts=clean.startsWith('**')||clean.startsWith('…') ? clean.split(/\*{4}(?!\*)/g) : [clean]
  if(parts.length===1) return clean
  for(let i=parts.length-1;i>=0;i--){
    const item=parts[i]?.trim().replace(/^\*{1,2}|\*{1,2}$/g,'').trim()
    if(item) return '**'+item+'**'
  }
  return undefined
}
