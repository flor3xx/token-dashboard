import { expect, test } from 'claude-code/testing'

import { analyze, classify, report } from './register'

const PANE = {
  plugin: 'token-dashboard',
  component: 'Pane',
  requestId: 'token-dashboard',
  props: {
    title: 'Token',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('classify sends each tool to its section', async () => {
  expect(classify('Skill', { skill: 'ecc:plan' })).toEqual([['skills', 'ecc:plan'], ['plugins', 'ecc']])
  expect(classify('mcp__plugin_vercel_vercel__list_projects', {})).toEqual([['mcp', 'plugin_vercel_vercel'], ['plugins', 'vercel']])
  expect(classify('mcp__github__get_commit', {})).toEqual([['mcp', 'github']])
  expect(classify('Agent', { subagent_type: 'Explore' })).toEqual([['agents', 'Explore']])
  expect(classify('Bash', {})).toEqual([['tools', 'Bash']])
})

test('analyze flags low cache, huge results and keeps the rest optimal', async () => {
  const findings = analyze({
    since: 0,
    models: { 'claude-opus-5-5': { requests: 5, input: 90_000, output: 4000, cacheRead: 10_000, cacheWrite: 0 } },
    skills: {},
    mcp: { github: { calls: 2, tokens: 30_000 }, sentry: { calls: 50, tokens: 40_000 } },
    plugins: {},
    agents: {},
    tools: { Bash: { calls: 100, tokens: 40_000 } },
  })
  const by = (name: string) => findings.find(f => f.name === name)?.verdict
  expect(by('claude-opus-5-5')).toBe('anomalo')
  expect(by('github')).toBe('ottimizzabile')
  expect(by('Bash')).toBe('anomalo')
  expect(report({ since: 0, models: {}, skills: {}, mcp: {}, plugins: {}, agents: {}, tools: {} }, 0)).toContain('# Report consumi token — globale — 1970-01-01')
})

test('a tool call shows up in the pane', async ($, on) => {
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'token-dashboard' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: { stdout: 'hello' } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Skill', skill: 'ecc:plan' })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /ecc:plan/ }))?.text).toBe('ecc:plan')
  expect(await ui.find({ type: 'Text', text: /1×/ })).toBeTruthy()
  expect(await ui.find({ type: 'Button', key: 'analyze' })).toBeTruthy()
  await ui.unmount()
})
