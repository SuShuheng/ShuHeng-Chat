// Every animation is rebuilt on a new, already approved presentation node.
// No animation href, events, arbitrary attribute names, or syncbase triggers.
const targets = new Set(
  'svg g path rect circle ellipse line polyline polygon text tspan use linearGradient radialGradient stop'.split(
    ' '
  )
)
const numbers = new Set(
  'x x1 x2 y y1 y2 cx cy r rx ry width height dx dy opacity fill-opacity stroke-width stroke-opacity stroke-dashoffset stroke-dasharray font-size offset stop-opacity'.split(
    ' '
  )
)
const colors = new Set(['fill', 'stroke', 'stop-color', 'color'])
const number = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:%|px|em|deg|rad|turn)?$/i
const list = (v: string) =>
  v.length <= 1024 &&
  v
    .trim()
    .split(/[,\s]+/)
    .every((x) => number.test(x))
const path = (v: string) => v.length <= 8192 && /^[Mm][MmLlHhVvCcSsQqTtAaZzEe\d\s,.+-]*$/.test(v)
const color = (v: string) =>
  /^(?:#[a-f\d]{3,8}|[a-z]{1,24}|(?:rgb|hsl)a?\([\d.,% +/-]+\))$/i.test(v)
const clock = (v: string) => {
  const match = /^(-?(?:\d+\.?\d*|\.\d+))(ms|s)?$/.exec(v)
  return match ? Number(match[1]) * (match[2] === 'ms' ? 0.001 : 1) : NaN
}
const duration = (n: number) => n >= 0.05 && n <= 3600
const repeat = (v: string) =>
  v === 'indefinite' ||
  v === 'infinite' ||
  (/^[\d.]+$/.test(v) && Number(v) > 0 && Number(v) <= 10000)
export function motionNode(el: Element, parent: Element) {
  const tag = el.localName
  if (
    !targets.has(parent.localName) ||
    !['animate', 'animateTransform', 'animateMotion'].includes(tag)
  ) {
    return
  }
  const get = (k: string) => el.getAttribute(k)?.trim() ?? ''
  const dur = clock(get('dur')),
    begin = clock(get('begin') || '0')
  const count = get('repeatCount') || '1'
  if (!duration(dur) || !(Math.abs(begin) <= 3600) || !repeat(count) || count === 'infinite') {
    return
  }
  const out = parent.ownerDocument.createElementNS(parent.namespaceURI, tag)
  out.setAttribute('dur', dur + 's')
  out.setAttribute('begin', begin + 's')
  out.setAttribute('repeatCount', count)
  if (get('fill') === 'freeze') {
    out.setAttribute('fill', 'freeze')
  }
  if (get('additive') === 'sum') {
    out.setAttribute('additive', 'sum')
  }
  if (/^(?:linear|paced|discrete|spline)$/.test(get('calcMode'))) {
    out.setAttribute('calcMode', get('calcMode'))
  }
  for (const key of ['keyTimes', 'keySplines', 'keyPoints']) {
    const v = get(key)
    if (v && v.length <= 4096 && /^[\d.,;\s]+$/.test(v)) {
      out.setAttribute(key, v)
    }
  }
  let valid = list
  if (tag === 'animateTransform') {
    const type = get('type')
    if (
      get('attributeName') !== 'transform' ||
      !/^(?:translate|scale|rotate|skewX|skewY)$/.test(type)
    ) {
      return
    }
    out.setAttribute('attributeName', 'transform')
    out.setAttribute('type', type)
  } else if (tag === 'animateMotion') {
    const angle = get('rotate')
    if (angle === 'auto' || angle === 'auto-reverse' || number.test(angle)) {
      out.setAttribute('rotate', angle)
    }
    if (path(get('path'))) {
      out.setAttribute('path', get('path'))
    }
  } else {
    const name = get('attributeName')
    if (parent.localName === 'svg' && (name === 'width' || name === 'height')) {
      return
    }
    if (colors.has(name)) {
      valid = color
    } else if (name === 'd') {
      valid = path
    } else if (name !== 'points' && !numbers.has(name)) {
      return
    }
    out.setAttribute('attributeName', name)
  }
  for (const key of ['from', 'to', 'by', 'values']) {
    const v = get(key)
    if (!v) {
      continue
    }
    const values = key === 'values' ? v.split(';').map((part) => part.trim()) : [v]
    if (v.length > 16384 || values.length > 128 || !values.every(valid)) {
      return
    }
    out.setAttribute(key, values.join(';'))
  }
  if (!['to', 'by', 'values', 'path'].some((key) => out.hasAttribute(key))) {
    return
  }
  return out
}

// A detached CSS declaration parses the shorthand. Only one named,
// self-contained animation per rule is supported; no CSS variables or URLs.
export function animationStyle(input: string) {
  if (!/animation/i.test(input)) {
    return ''
  }
  const style = document.createElement('span').style
  for (const part of input.split(';').slice(0, 128)) {
    const cut = part.indexOf(':')
    const key = part.slice(0, cut).trim().toLowerCase()
    const value = part.slice(cut + 1).trim()
    if (
      !/^animation(?:-(?:name|duration|delay|timing-function|iteration-count|direction|fill-mode))?$/.test(
        key
      ) ||
      value.length > 256 ||
      !/^[a-z\d_.(),\s-]+$/i.test(value) ||
      /(?:url|var|env|attr)\s*\(/i.test(value)
    ) {
      continue
    }
    style.setProperty(key, value)
  }
  const name = style.animationName,
    dur = clock(style.animationDuration)
  const delay = clock(style.animationDelay || '0')
  const count = style.animationIterationCount || '1'
  const timing = style.animationTimingFunction || 'ease'
  const direction = style.animationDirection || 'normal'
  const fill = style.animationFillMode || 'none'
  if (
    !/^[a-z_][\w-]{0,63}$/i.test(name) ||
    name === 'none' ||
    !duration(dur) ||
    !(Math.abs(delay) <= 3600) ||
    !repeat(count) ||
    count === 'indefinite' ||
    !/^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|(?:cubic-bezier|steps)\([a-z\d .,-]+\))$/i.test(
      timing
    ) ||
    !/^(normal|reverse|alternate|alternate-reverse)$/.test(direction) ||
    !/^(none|forwards|backwards|both)$/.test(fill)
  ) {
    return ''
  }
  return (
    'animation-name:' +
    name +
    ';animation-duration:' +
    dur +
    's;animation-delay:' +
    delay +
    's;animation-iteration-count:' +
    count +
    ';animation-direction:' +
    direction +
    ';animation-fill-mode:' +
    fill +
    ';animation-timing-function:' +
    timing
  )
}

export function transformStyle(name: string, value: string) {
  if (name === 'transform-origin') {
    return value.length <= 100 && /^(?:[\d.% +-]|px|em|left|right|top|bottom|center)+$/.test(value)
  }
  if (name === 'transform-box') {
    return /^(fill-box|view-box|stroke-box)$/.test(value)
  }
  return (
    name === 'transform' &&
    value.length <= 512 &&
    /^(?:(?:translate[XY]?|scale[XY]?|rotate|skew[XY]?|matrix)\([\d.% +,\-a-z]+\)\s*)+$/i.test(
      value
    )
  )
}

// Only match canonical output of the sanitizer. Strings in labels and text
// nodes cannot influence the export clock.
const animation =
  /animation-name:([\w-]+);animation-duration:([\d.]+)s;animation-delay:([-\d.]+)s;animation-iteration-count:([\d.]+|infinite);animation-direction:([a-z-]+)/g
export function svgTimeline(svg: string) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  const root = doc.documentElement
  const setTime: ((time: number) => void)[] = []
  let end = 0
  let loop = false
  const keep = (begin: number, dur: number, repeats: string, alternate = false) => {
    const forever = repeats === 'infinite' || repeats === 'indefinite'
    loop ||= forever
    const count = forever ? (alternate ? 2 : 1) : Number(repeats)
    end = Math.max(end, (forever ? Math.max(0, begin) : begin) + dur * count)
  }
  for (const node of doc.querySelectorAll('animate,animateTransform,animateMotion')) {
    const begin = clock(node.getAttribute('begin') || '0')
    keep(begin, clock(node.getAttribute('dur') || ''), node.getAttribute('repeatCount') || '1')
    setTime.push((time) => node.setAttribute('begin', (begin - time).toFixed(6) + 's'))
  }
  for (const node of doc.querySelectorAll('style,[style]')) {
    const sheet = node.localName === 'style'
    const css = (sheet ? node.textContent : node.getAttribute('style')) ?? ''
    for (const [, , dur, delay, count, direction] of css.matchAll(animation)) {
      keep(+delay, +dur, count, direction.startsWith('alternate'))
    }
    if (css.includes('animation-name:')) {
      setTime.push((time) => {
        const frame = css.replace(animation, (whole, _name, _dur, delay) =>
          whole.replace(
            'animation-delay:' + delay + 's',
            'animation-play-state:paused;animation-delay:' + (Number(delay) - time).toFixed(6) + 's'
          )
        )
        if (sheet) {
          node.textContent = frame
        } else {
          node.setAttribute('style', frame)
        }
      })
    }
  }
  return {
    root,
    end,
    loop,
    frame(time: number) {
      for (const set of setTime) {
        set(time)
      }
      return new XMLSerializer().serializeToString(root)
    },
  }
}
