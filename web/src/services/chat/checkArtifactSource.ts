// Offline artifact diagnostics; intentionally separate from privileged preview rendering.
import { parse, type Node as AcornNode } from 'acorn'

type Kind = 'html' | 'svg'
type Diagnostic = { line?: number; column?: number; message: string }
type SyntaxStatus = 'passed' | 'error' | 'unsupported'
type LaunchStatus = 'passed' | 'runtime-error' | 'dependency-unavailable' | 'unsupported' | 'disabled'
type Result<S> = { status: S; diagnostics: Diagnostic[] }
type Launch = Result<LaunchStatus> & { scope: 'detached-markup' | 'restricted-startup' | 'not-run' }
export type ArtifactSourceCheckResult = {
  kind: Kind
  syntax: Result<SyntaxStatus>
  launch: Launch
}

const SOURCE_LIMIT = 192 * 1024
const SCRIPT_LIMIT = 32 * 1024
const STEP_LIMIT = 250
const ELEMENT_LIMIT = 4_000
const SELECTOR = /^(?:[#.][a-z_][a-z0-9_-]{0,79}|[a-z][a-z0-9-]{0,39})$/i
const EXTERNAL_CSS = /(?:@import\b|url\(\s*['"]?\s*(?![#'")\s]|data:))/i
const SCRIPT_MARKUP = /<script(?=\s|>)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi
const JS_TYPE = /^(?:application|text)\/(?:x-)?(?:javascript(?:1\.[0-5])?|ecmascript)$|^text\/(?:jscript|livescript)$/i

const noLaunch = (status: Exclude<LaunchStatus, 'passed' | 'runtime-error'>, message: string, loc?: Omit<Diagnostic,'message'>): Launch =>
  ({ status, scope: 'not-run', diagnostics: [{ ...loc, message }] })
const location = (source: string, offset: number): Omit<Diagnostic,'message'> => {
  const rows = source.slice(0, offset).split('\n')
  return { line: rows.length, column: rows.at(-1)!.length + 1 }
}
const relativeLocation = (source: string, start: number | undefined, offset: number | undefined) =>
  start === undefined || offset === undefined ? undefined : location(source, start + offset)
const hasDependency = (value: string | null) => !!value?.trim() && !/^(?:#|data:)/i.test(value.trim())
const firstLine = (message: string) => message.split(/[\r\n]/, 1)[0]!.slice(0, 220)

type DomRoot = ParentNode & Node
function inertMarkup(kind: Kind, source: string): DomRoot {
  if (kind === 'svg') return new DOMParser().parseFromString(source, 'image/svg+xml')
  // A detached template has no browsing context. In particular, do not use
  // DOMParser('text/html'), an iframe, live innerHTML, or a native WebView here.
  const template = document.createElement('template')
  template.innerHTML = source
  return template.content
}

function sourceLocationOfElement(source: string, element: Element): Omit<Diagnostic,'message'> | undefined {
  const name = element.localName.toLowerCase()
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return
  const regex = new RegExp('<' + name + '(?=\\s|/?>)', 'gi')
  const first = regex.exec(source)
  // Never guess which occurrence produced an error.
  return first && !regex.exec(source) ? location(source, first.index) : undefined
}

function hasResource(element: Element): boolean {
  const tag = element.localName.toLowerCase()
  if (element.hasAttribute('srcset') || element.hasAttribute('imagesrcset')) return true
  if (hasDependency(element.getAttribute('src')) || hasDependency(element.getAttribute('poster'))) return true
  if (tag === 'script' && (element.hasAttribute('src') || element.hasAttribute('href') || element.hasAttribute('xlink:href'))) return true
  if (tag === 'link' || tag === 'image' || tag === 'use' || tag === 'script' || tag === 'feimage') {
    if (hasDependency(element.getAttribute('href') || element.getAttribute('xlink:href'))) return true
  }
  if (tag === 'object' && hasDependency(element.getAttribute('data'))) return true
  if (EXTERNAL_CSS.test(element.getAttribute('style') ?? '') || (tag === 'style' && EXTERNAL_CSS.test(element.textContent ?? ''))) return true
  return Array.from(element.attributes).some(attr => /url\(/i.test(attr.value) && EXTERNAL_CSS.test(attr.value))
}

type Ast = AcornNode & Record<string, unknown>
type Script = { source: string; ordinal: number; tagStart?: number; start?: number; module: boolean; program?: Ast }
const ast = (value: unknown): Ast | undefined => value && typeof value === 'object' && 'type' in value ? value as Ast : undefined
const nodes = (value: unknown): readonly Ast[] => Array.isArray(value) ? value as Ast[] : []

function sourceOffset(source: string, code: string, ordinal: number, after: number): { tagStart: number; start: number } | undefined {
  SCRIPT_MARKUP.lastIndex = after
  let candidates = 0
  for (let tag = SCRIPT_MARKUP.exec(source); tag; tag = SCRIPT_MARKUP.exec(source)) {
    const start = SCRIPT_MARKUP.lastIndex
    if (!source.startsWith(code, start)) continue
    const closing = /^<\/script\s*>/i.exec(source.slice(start + code.length))
    if (closing) {
      if (++candidates > 8) return
      // Confirm the browser actually parsed this tag and that it corresponds
      // to the correct script, not text in a comment, textarea, or attribute.
      const known = inertMarkup('html', source.slice(0, start + code.length + closing[0].length)).querySelectorAll('script')
      if (known.length !== ordinal || known.item(ordinal - 1)?.textContent !== code) continue
      return { tagStart: tag.index, start }
    }
  }
  return undefined
}

function staticScriptDependency(program: Ast): Ast | undefined {
  const work: Ast[] = [program]
  while (work.length) {
    const current = work.pop()!
    if (current.type === 'ImportExpression' || ((current.type === 'ImportDeclaration' ||
      current.type === 'ExportNamedDeclaration' || current.type === 'ExportAllDeclaration') && ast(current.source))) return current
    if (current.type === 'CallExpression' && ['fetch','importScripts','WebSocket','EventSource','XMLHttpRequest'].includes(String(ast(current.callee)?.name ?? ''))) return current
    if (current.type === 'NewExpression' && ['WebSocket','EventSource','XMLHttpRequest','Worker','SharedWorker'].includes(String(ast(current.callee)?.name ?? ''))) return current
    for (const value of Object.values(current)) {
      if (Array.isArray(value)) for (const item of value) { const child = ast(item); if (child) work.push(child) }
      else { const child = ast(value); if (child) work.push(child) }
    }
  }
  return undefined
}

type Value = string | number | boolean | null | undefined | DomRoot | Element
class ProbeStop extends Error {
  readonly status: 'unsupported' | 'runtime-error'
  readonly offset: number
  constructor(status: 'unsupported' | 'runtime-error', offset: number, message: string) {
    super(message)
    this.status = status
    this.offset = offset
  }
}

// Interpret a deliberately small startup subset on a detached, app-created
// document. Author code never runs in any JS realm; no dynamic dispatch to
// DOM methods, no access to window/storage, no host networking, no eval.
function runStartup(program: Ast, root: DomRoot): void {
  let steps = STEP_LIMIT
  type Scope = Map<string, { value: Value; constant: boolean }>[]
  const fail = (at: Ast, message: string): never => { throw new ProbeStop('runtime-error', at.start, message) }
  const unsupported = (at: Ast): never => {
    throw new ProbeStop('unsupported', at.start, 'This JavaScript is outside the bounded startup subset; full web preview was not run.')
  }
  const guard = (node: Ast, depth: number) => {
    if (--steps < 0 || depth > 25) unsupported(node)
  }
  const isDom = (value: Value): value is DomRoot | Element => !!value && typeof value === 'object'
  function property(node: Ast) {
    const key = ast(node.property)
    if (!node.optional && !node.computed && key?.type === 'Identifier' && typeof key.name === 'string') return key.name
    return unsupported(node)
  }
  function argument(args: readonly Ast[], index: number, scope: Scope, depth: number, at: Ast): string {
    if (!args[index]) return unsupported(at)
    const value = expr(args[index]!, scope, depth + 1)
    return typeof value === 'string' && value.length <= 2048 ? value : unsupported(at)
  }
  function expr(node: Ast, scope: Scope, depth: number): Value {
    guard(node, depth)
    const read = (value: unknown): Value => {
      const child = ast(value)
      return child ? expr(child, scope, depth + 1) : unsupported(node)
    }
    switch (node.type) {
      case 'Literal':
        if (node.value === null || typeof node.value === 'string' || typeof node.value === 'number' || typeof node.value === 'boolean') return node.value
        return unsupported(node)
      case 'Identifier': {
        if (node.name === 'document') return root
        if (node.name === 'undefined') return undefined
        const binding = scope.findLast(s => s.has(String(node.name)))?.get(String(node.name))
        return binding ? binding.value : unsupported(node)
      }
      case 'UnaryExpression':
        return node.operator === '!' ? !read(node.argument) : unsupported(node)
      case 'BinaryExpression': {
        if (node.operator === '===') return read(node.left) === read(node.right)
        if (node.operator === '!==') return read(node.left) !== read(node.right)
        return unsupported(node)
      }
      case 'LogicalExpression': {
        if (node.operator === '&&') return read(node.left) && read(node.right)
        if (node.operator === '||') return read(node.left) || read(node.right)
        if (node.operator === '??') return read(node.left) ?? read(node.right)
        return unsupported(node)
      }
      case 'MemberExpression': {
        const key = property(node)
        const target = read(node.object)
        if (target === null || target === undefined) return fail(node, 'Cannot read a property on a missing element.')
        if (target === root && key === 'body') return root
        if (isDom(target) && target !== root && key === 'textContent') return target.textContent
        return unsupported(node)
      }
      case 'CallExpression': {
        const callee = ast(node.callee)
        if (callee?.type !== 'MemberExpression' || node.optional) return unsupported(node)
        const method = property(callee)
        const target = read(callee.object)
        if (target === null || target === undefined) return fail(node, 'Cannot call a method on a missing element.')
        const args = nodes(node.arguments)
        if (isDom(target) && args.length === 1 && (method === 'querySelector' || (method === 'getElementById' && target === root))) {
          const raw = argument(args, 0, scope, depth, node)
          if (method === 'getElementById' && !/^[a-z_][a-z0-9_-]{0,79}$/i.test(raw)) return unsupported(node)
          const selector = method === 'getElementById' ? '#' + raw : raw
          return SELECTOR.test(selector) ? target.querySelector(selector) : unsupported(node)
        }
        return unsupported(node)
      }
      case 'AssignmentExpression': {
        if (node.operator !== '=') return unsupported(node)
        const left = ast(node.left)
        if (left?.type === 'MemberExpression') {
          const key = property(left)
          const target = read(left.object)
          const value = read(node.right)
          if (target === null || target === undefined) return fail(left, 'Cannot set a property on a missing element.')
          if (key === 'textContent' && isDom(target) && target !== root &&
              (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null)) {
            target.textContent = value === null ? '' : String(value)
            return value
          }
          return unsupported(node)
        }
        if (left?.type === 'Identifier') {
          const variable = scope.findLast(s => s.has(String(left.name)))?.get(String(left.name))
          if (!variable) return unsupported(node)
          const value = read(node.right)
          if (variable.constant) return fail(left, 'Cannot assign to a constant.')
          variable.value = value
          return value
        }
        return unsupported(node)
      }
      default: return unsupported(node)
    }
  }
  function statement(node: Ast, scope: Scope, depth: number): void {
    guard(node, depth)
    const child = ast(node.expression ?? node.test ?? node.argument)
    if (node.type === 'EmptyStatement') return
    if (node.type === 'ExpressionStatement' && child) {
      expr(child, scope, depth + 1)
      return
    }
    if (node.type === 'BlockStatement') {
      const nested = [...scope, new Map()]
      for (const item of nodes(node.body)) statement(item, nested, depth + 1)
      return
    }
    if (node.type === 'VariableDeclaration' && (node.kind === 'const' || node.kind === 'let')) {
      for (const row of nodes(node.declarations)) {
        const id = ast(row.id)
        const init = ast(row.init)
        if (id?.type !== 'Identifier' || typeof id.name !== 'string' || ['document','undefined','Error'].includes(id.name)) return unsupported(row)
        const current = scope.at(-1)!
        current.set(id.name, { value: init ? expr(init, scope, depth + 1) : undefined, constant: node.kind === 'const' })
      }
      return
    }
    if (node.type === 'IfStatement' && child) {
      const branch = ast(expr(child, scope, depth + 1) ? node.consequent : node.alternate)
      if (branch) statement(branch, scope, depth + 1)
      return
    }
    if (node.type === 'ThrowStatement' && child && (child.type === 'NewExpression' || child.type === 'CallExpression') && ast(child.callee)?.name === 'Error') {
      const args = nodes(child.arguments)
      if (args.length > 1) return unsupported(node)
      return fail(node, args.length ? 'Startup threw: ' + firstLine(argument(args, 0, scope, depth, node)) : 'Startup threw an Error.')
    }
    return unsupported(node)
  }
  const scope: Scope = [new Map()]
  for (const item of nodes(program.body)) statement(item, scope, 0)
}

export async function checkArtifactSource(kind: Kind, input: string): Promise<ArtifactSourceCheckResult> {
  let syntax: Result<SyntaxStatus> = { status: 'passed', diagnostics: [] }
  const done = (launch: Launch): ArtifactSourceCheckResult => ({ kind, syntax, launch })
  const syntaxFailure = (message: string, loc?: Omit<Diagnostic,'message'>) => {
    syntax = { status: 'error', diagnostics: [{ ...loc, message }] }
    return done(noLaunch('disabled', 'Startup was not run because source parsing failed.'))
  }
  if (!input.trim()) return syntaxFailure('The source is empty.', { line: 1, column: 1 })
  if (input.length > SOURCE_LIMIT || new TextEncoder().encode(input).byteLength > SOURCE_LIMIT) {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'Source exceeds the offline check size limit.' }] }
    return done(noLaunch('unsupported', 'Startup was not run because the source is too large.'))
  }
  if (typeof document === 'undefined' || (kind === 'svg' && typeof DOMParser === 'undefined')) {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'No local markup parser is available.' }] }
    return done(noLaunch('disabled', 'The offline checker is not available in this environment.'))
  }
  const source = input.replace(/\r\n?/g, '\n')
  // SVG XML parsing must not even receive user-defined entities or DTDs.
  if (kind === 'svg' && /<!\s*(?:doctype|entity)\b|<\?\s*xml-stylesheet\b/i.test(source)) {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'SVG XML declarations for entities, DTDs or stylesheets are not accepted by this offline checker.' }] }
    return done(noLaunch('unsupported', 'Startup was not run for SVG with external XML features.'))
  }
  if ((source.match(/</g)?.length ?? 0) > ELEMENT_LIMIT * 2) {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'Source exceeds the offline check markup budget.' }] }
    return done(noLaunch('unsupported', 'Startup was not run because the markup is too complex.'))
  }
  let root: DomRoot
  try { root = inertMarkup(kind, source) } catch {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'The offline markup parser could not read this source.' }] }
    return done(noLaunch('disabled', 'Startup was not run because the parser is unavailable.'))
  }
  if (kind === 'svg') {
    const xml = root as Document
    const docRoot = xml.documentElement
    const parserError = xml.getElementsByTagNameNS('http://www.mozilla.org/newlayout/xml/parsererror.xml', 'parsererror').item(0) ??
      (docRoot?.localName !== 'svg' ? xml.getElementsByTagNameNS('http://www.w3.org/1999/xhtml', 'parsererror').item(0) : null)
    if (parserError) {
      // Browsers vary in the markup and text of parser errors; report only
      // coordinates and never include source fragments from their error page.
      const line = /line\s+(\d+)/i.exec(parserError.textContent ?? '')?.[1]
      const column = /column\s+(\d+)/i.exec(parserError.textContent ?? '')?.[1]
      return syntaxFailure('SVG XML is malformed.', { ...(line && { line: Number(line) }), ...(column && { column: Number(column) }) })
    }
    if (docRoot?.localName !== 'svg' || (docRoot.namespaceURI && docRoot.namespaceURI !== 'http://www.w3.org/2000/svg')) {
      return syntaxFailure('Expected an SVG root element.', { line: 1, column: 1 })
    }
  } else if (!root.children.length && !root.textContent?.trim()) {
    return syntaxFailure('The HTML has no previewable markup.')
  }
  const elements = root.querySelectorAll('*')
  if (elements.length > ELEMENT_LIMIT) {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'Source exceeds the offline check element budget.' }] }
    return done(noLaunch('unsupported', 'Startup was not run because there are too many elements.'))
  }
  let dependency: Launch | undefined
  let browserOnly: Launch | undefined
  const scripts: Script[] = []
  let scriptOrdinal = 0
  let totalCode = 0
  for (const element of elements) {
    const tag = element.localName.toLowerCase()
    if (!dependency && hasResource(element)) dependency = noLaunch('dependency-unavailable', 'A resource needs external loading, which this offline check does not perform.', sourceLocationOfElement(source, element))
    if (!browserOnly && (['iframe','object','embed','base','video','audio','canvas','noscript'].includes(tag) ||
        (tag === 'meta' && element.getAttribute('http-equiv')?.toLowerCase() === 'refresh') ||
        Array.from(element.attributes).some(attr => /^on/i.test(attr.name)))) {
      browserOnly = noLaunch('unsupported', 'This document uses browser-only features. The offline checker did not run a full preview.', sourceLocationOfElement(source, element))
    }
    if (tag !== 'script') continue
    scriptOrdinal++
    const type = element.getAttribute('type')?.trim().toLowerCase() ?? ''
    if (type === 'importmap' || type === 'speculationrules') {
      browserOnly ??= noLaunch('unsupported', 'Browser import maps or speculation rules were not activated.', sourceLocationOfElement(source, element))
      continue
    }
    if (type && type !== 'module' && !JS_TYPE.test(type)) continue
    if (element.hasAttribute('nomodule')) browserOnly ??= noLaunch('unsupported', 'A nomodule-only script was not activated.', sourceLocationOfElement(source, element))
    const code = element.textContent ?? ''
    if (!code.trim()) continue
    totalCode += code.length
    scripts.push({ ordinal: scriptOrdinal, source: code, module: type === 'module' })
  }
  if (totalCode > SCRIPT_LIMIT || scripts.length > 8) {
    syntax = { status: 'unsupported', diagnostics: [{ message: 'Inline scripts exceed the offline parser budget.' }] }
    return done(dependency ?? noLaunch('unsupported', 'Startup was not run because the scripts exceed the check limit.'))
  }
  let offset = 0
  for (const script of scripts) {
    const match = sourceOffset(source, script.source, script.ordinal, offset)
    if (match) {
      Object.assign(script, match)
      offset = match.start + script.source.length
    }
    try {
      script.program = parse(script.source, {
        ecmaVersion: 'latest', sourceType: script.module ? 'module' : 'script',
      }) as unknown as Ast
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        syntax = { status: 'unsupported', diagnostics: [{ message: 'Inline JavaScript exceeded the static parser limits.' }] }
        return done(noLaunch('unsupported', 'Startup was not run because JavaScript could not be parsed safely.'))
      }
      const bad = error as SyntaxError & { pos?: number }
      return syntaxFailure('Invalid JavaScript: ' + firstLine(bad.message.replace(/\s+\(\d+:\d+\)$/, '')),
        relativeLocation(source, script.start, bad.pos))
    }
    const use = staticScriptDependency(script.program)
    if (use) dependency ??= noLaunch('dependency-unavailable', 'A JavaScript dependency or network API is unavailable in this offline check.', relativeLocation(source, script.start, use.start))
  }
  if (kind === 'html') syntax.diagnostics.push({ message: 'HTML parsed in a browser template; HTML recovery and CSS are not strict syntax validation.' })
  if (dependency) return done(dependency)
  if (browserOnly) return done(browserOnly)
  if (!scripts.length) return done({ status: 'passed', scope: 'detached-markup', diagnostics: [{ message: 'Offline markup parsed; visuals, animation timing, and browser rendering were not verified.' }] })
  if (kind !== 'html' || scripts.length !== 1 || scripts[0]?.module || scripts[0]?.tagStart === undefined) {
    return done(noLaunch('unsupported', 'Startup was not run: only one position-mapped classic HTML script can be interpreted offline.'))
  }
  const script = scripts[0]!
  try {
    // A normal inline classic script only sees the fragment already parsed
    // up to its start, not DOM elements later in the page.
    runStartup(script.program!, inertMarkup('html', source.slice(0, script.tagStart)))
    return done({ status: 'passed', scope: 'restricted-startup', diagnostics: [{ message: 'The supported synchronous startup subset passed; the full webpage and browser events were not run.' }] })
  } catch (error) {
    if (!(error instanceof ProbeStop)) return done(noLaunch('unsupported', 'The offline checker could not complete this startup probe.'))
    const loc = relativeLocation(source, script.start, error.offset)
    return done(error.status === 'runtime-error'
      ? { status: 'runtime-error', scope: 'restricted-startup', diagnostics: [{ ...loc, message: error.message }] }
      : noLaunch('unsupported', error.message, loc))
  }
}
