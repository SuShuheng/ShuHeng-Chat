// Public Responses summaries are UI-only plain text, not content blocks,
// markup, assistant text, or history to replay to a model.
export function cleanResponseSummary(input:unknown): string | undefined {
  if(typeof input!=='string')return
  const prose=input.slice(0,16_384)
    .replace(/(?:[^\S\r\n]*)(?:\x60{3,}|~{3,})[\s\S]*?(?:\x60{3,}|~{3,}|$)/gu,' ')
    .replace(/<[^<>\r\n]*>/gu,' ')
    .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/gu,' ')
    .replace(/\s+/gu,' ').trim()
  if(!prose)return
  const chars=Array.from(prose)
  return chars.length>4096?chars.slice(0,4095).join('')+'…':prose
}
