const { spawnSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { resolve, join } = require('node:path')

const [distArg = 'web/dist', chromeArg] = process.argv.slice(2)
const root = resolve(__dirname, '..')
const dist = resolve(distArg)
const chrome = chromeArg ? resolve(chromeArg) : require('playwright-core').chromium.executablePath()
if (!existsSync(join(dist, 'index.html')) || !existsSync(chrome)) {
  throw new Error('Build the web app and install a Playwright Chromium matching playwright-core before running the gate.')
}

const cases = [
  ['test-retry-only.cjs'],
  ['test-chat-horizontal-overflow.cjs'],
  ['test-failed-turn-context.cjs'],
  ['test-sidebar.cjs'],
  ['test-history-selective-export.cjs'],
  ['test-branch-header.cjs'],
  ['test-branch-sidebar.cjs'],
  ['test-code-pane-layout.cjs'],
  ['test-code-preview-webgl.cjs'],
  ['test-code-preview-network.cjs'],
  ['test-animated-svg.cjs'],
  ['test-tool-loop.cjs'],
  ['test-render-artifacts-core.cjs'],
  ['test-render-artifact-loop.cjs'],
  ['test-chat-telemetry.cjs'],
  ['test-thinking-pane.cjs'],
  ['test-streaming-thinking.cjs'],
  ['test-gpt-responses-body.cjs'],
  ['test-conversation-image-tools.cjs', {IMAGE_CHAT_ANDROID:'0'}],
  ['test-conversation-image-tools.cjs', {IMAGE_CHAT_ANDROID:'1'}],
  ['test-background-recovery.cjs'],
  ['test-android-durable-reconnect.cjs'],
  ['test-chat-sync-unified.cjs'],
  ['test-billing-settings.cjs', {BILLING_HISTORY_ONLY:'1', BILLING_THEME_ONLY:'0'}],
  ['test-app-update-ui.cjs'],
  ['test-app-update-prompt.cjs'],
  ['test-document-parsing.cjs'],
  ['test-glass-ui.cjs'],
]
for (const [name, env] of cases) {
  const scope = env ? Object.entries(env).map(([k,v]) => k+'='+v).join(' ') : ''
  console.log()
  console.log('==>', name, scope)
  const cleanFixtureEnv = {...process.env, IMAGE_CHAT_VISION:'0', BILLING_HISTORY_ONLY:'0', BILLING_THEME_ONLY:'0'}
  const result = spawnSync(process.execPath, [join(__dirname, name), dist, chrome], {
    cwd:root, env:{...cleanFixtureEnv,...env}, stdio:'inherit', timeout:180_000,
  })
  if (result.error || result.status !== 0) {
    console.error('Regression gate failed:', name, scope, result.error ?? result.signal ?? result.status)
    process.exit(1)
  }
}
console.log('Browser regression gate passed:', cases.length, 'fixtures')
