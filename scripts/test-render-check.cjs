// Usage: node scripts/test-render-check.cjs [executable path]
// Requires Node 22.13+ and playwright-core, as other browser regression checks do.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire, stripTypeScriptTypes } = require('node:module')
const { chromium } = require('playwright-core')

const web = path.resolve(__dirname, '../web')
const requireWeb = createRequire(path.join(web, 'package.json'))
let acorn
try {
  const pkg = requireWeb.resolve('acorn/package.json')
  acorn = fs.readFileSync(path.join(path.dirname(pkg), 'dist/acorn.mjs'), 'utf8')
} catch (error) {
  if (process.env.RENDER_TEST_NODE_ACORN !== '1') throw error
  // An explicit offline CI fallback only; releases use the lockfile version.
  acorn = process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'] +
    '\nexport const { parse } = globalThis.acorn;\n'
  console.warn('Using Node-bundled Acorn for this fixture (web dependency unavailable).')
}
const source = stripTypeScriptTypes(fs.readFileSync(path.join(web, 'src/services/chat/checkArtifactSource.ts'), 'utf8'))
  .replace("from 'acorn'", "from '/acorn.mjs'")

const fixtures = [
  ['html', '<section><strong>Hello</strong></section>', 'passed', 'passed', 'detached-markup'],
  ['svg', '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"><animate attributeName="width" from="4" to="8" dur="1s" repeatCount="indefinite"/></rect></svg>',
    'passed', 'passed', 'detached-markup'],
  ['svg', '<svg xmlns="http://www.w3.org/2000/svg">\n<rect>\n</svg>', 'error', 'disabled', 'not-run', 3, 'syntax'],
  ['html', '<div></div>\n<script>\nconst value = ;\n</script>', 'error', 'disabled', 'not-run', 3, 'syntax'],
  ['html', '<!-- <script>this is not HTML code</script> -->\n<textarea><script>const value = ;</script></textarea>\n<script>const value = ;</script>',
    'error', 'disabled', 'not-run', 3, 'syntax'],
  ['html', '<p id="welcome">Loading</p>\n<script>\nconst welcome = document.getElementById("welcome");\nif (!welcome) throw new Error("Missing welcome");\nwelcome.textContent = "Ready";\n</script>',
    'passed', 'passed', 'restricted-startup'],
  ['html', '<script>\nconst welcome = document.getElementById("welcome");\nwelcome.textContent = "Ready";\n</script>\n<p id="welcome">Too late</p>',
    'passed', 'runtime-error', 'restricted-startup', 3],
  ['html', '<script>\nthrow new Error("Cannot mount this widget");\n</script>', 'passed', 'runtime-error', 'restricted-startup', 2],
  ['html', '<script type="module">\nimport "https://example.invalid/fake-module.js";\n</script>',
    'passed', 'dependency-unavailable', 'not-run', 2],
  ['html', '<script src="https://example.invalid/fake.js"></script>', 'passed', 'dependency-unavailable', 'not-run', 1],
  ['html', '<script src="data:text/javascript,console.log(1)"></script>', 'passed', 'dependency-unavailable', 'not-run', 1],
  ['html', '<img src="https://example.invalid/fake.png">', 'passed', 'dependency-unavailable', 'not-run', 1],
  ['html', '<style>.banner { background-image: url("https://example.invalid/cover.png"); }</style>', 'passed', 'dependency-unavailable', 'not-run', 1],
  ['svg', '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.invalid/fake.svg"/></svg>',
    'passed', 'dependency-unavailable', 'not-run', 1],
  ['html', '<script>\nfor (const name of ["a","b"]) { console.log(name) }\n</script>', 'passed', 'unsupported', 'not-run', 2],
  ['html', '<script>fetch("https://example.invalid/fake");</script>', 'passed', 'dependency-unavailable', 'not-run', 1],
  ['html', '<script>localStorage.setItem("render_fixture_key", "unexpected");</script>', 'passed', 'unsupported', 'not-run', 1],
  ['html', '<script type="module">const x = 1;</script>', 'passed', 'unsupported', 'not-run'],
  ['html', '<script>let x = 1;</script><script>x = 2;</script>', 'passed', 'unsupported', 'not-run'],
  ['html', '<body><div>not a live browser</div><script>console.log("uninterpreted");</script></body>',
    'passed', 'unsupported', 'not-run', 1],
  ['svg', '<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"></svg>', 'unsupported', 'unsupported', 'not-run'],
  ['html', '<textarea><script>const hidden = ;</script></textarea>', 'passed', 'passed', 'detached-markup'],
  ['html', '<script>let x = 0;\n' + 'x = 1;\n'.repeat(260) + '</script>', 'passed', 'unsupported', 'not-run'],
  ['html', '<script>\'x\';</script>'.repeat(9), 'unsupported', 'unsupported', 'not-run'],
  ['html', '界'.repeat(70_000), 'unsupported', 'unsupported', 'not-run'],
]

async function main() {
  const browser = await chromium.launch({ executablePath: process.argv[2], args: ['--no-sandbox'] })
  try {
    const local = 'https://offline-checker.invalid'
    const page = await browser.newPage()
    const unexpected = []
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === local) {
        if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Offline startup checker fixture</title>'})
        if (url.pathname === '/acorn.mjs') return route.fulfill({contentType:'text/javascript',body:acorn})
        if (url.pathname === '/probe.mjs') return route.fulfill({contentType:'text/javascript',body:source})
        return route.fulfill({status:404,body:''})
      }
      unexpected.push(route.request().url())
      return route.abort()
    })
    await page.goto(local)
    const actual = await page.evaluate(async cases => {
      const { checkArtifactSource } = await import('/probe.mjs')
      localStorage.setItem('render_fixture_key', 'unchanged')
      const results = []
      for (const [kind, html] of cases) results.push(await checkArtifactSource(kind, html))
      return {
        results,
        sentinel: localStorage.getItem('render_fixture_key'),
        liveScripts: document.querySelectorAll('script').length,
        liveFrames: document.querySelectorAll('iframe').length,
      }
    }, fixtures)
    assert.equal(actual.sentinel, 'unchanged')
    assert.equal(actual.liveScripts, 0)
    assert.equal(actual.liveFrames, 0)
    assert.deepEqual(unexpected, [])
    for (let i = 0; i < fixtures.length; i++) {
      const [kind, input, syntax, launch, scope, line, phase = 'launch'] = fixtures[i]
      const result = actual.results[i]
      const label = 'fixture ' + i + ': ' + input.slice(0, 90)
      assert.equal(result.kind, kind, label)
      assert.equal(result.syntax.status, syntax, label)
      assert.equal(result.launch.status, launch, label)
      assert.equal(result.launch.scope, scope, label)
      if (line !== undefined) assert.equal(result[phase].diagnostics[0].line, line, label)
    }
    console.log('Offline render launch checker: ' + fixtures.length + ' browser cases passed; no external requests or live frames.')
  } finally {
    await browser.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
