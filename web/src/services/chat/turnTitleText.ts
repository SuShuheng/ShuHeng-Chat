const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export const titleText = (text: string): string => {
  const first = text.trim().split(/[\r\n]+/, 1)[0] ?? ''
  const clean = first.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/^[\s#>"'“”\u2018\u2019「」『』`*_-]+/u, '')
    .replace(/^(?:(?:标题|標題|title)\s*[:：]\s*)/iu, '')
    .replace(/^[\s"'“”\u2018\u2019「」『』`*]+|[\s"'“”\u2018\u2019「」『』`*。！？.!?]+$/gu, '')
    .replace(/\s+/g, ' ')
  if (!/[\p{L}\p{N}\p{S}]/u.test(clean)) return ''
  let result = ''
  let count = 0
  for (const part of graphemes.segment(clean)) {
    if (count++ === 10) break
    result += part.segment
  }
  return result.trim()
}

