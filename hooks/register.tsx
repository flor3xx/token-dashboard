import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { ModelRow, Stats, UseRow } from '../types'

const PANE = 'token-dashboard'
// Global counts: one store key that every session adds to.
const STORE_KEY = 'stats-1'

const empty = (since: number): Stats => ({
  since,
  models: {},
  skills: {},
  mcp: {},
  plugins: {},
  agents: {},
  tools: {},
})

type Scope = 'session' | 'global'

// This session's counts: fresh each session. Change the shape tag when Stats' fields change.
const sessionStats = atom({ plugin: 'token-dashboard', key: 'session' } as const, empty(0), {
  shape: 'stats-1',
})
const scope = atom({ plugin: 'token-dashboard', key: 'scope' } as const, 'session' as Scope)
const lastSession = atom({ plugin: 'token-dashboard', key: 'lastSession' } as const, null)
const lastGlobal = atom({ plugin: 'token-dashboard', key: 'lastGlobal' } as const, null)

type Section = 'skills' | 'mcp' | 'plugins' | 'agents' | 'tools'

// Where a tool call's tokens go: Skill -> skill (+ plugin if namespaced), mcp__ -> server (+ plugin), Agent -> agent type.
export function classify(tool: string, input: unknown): [Section, string][] {
  const args = (input ?? {}) as Record<string, unknown>
  const pluginOf = (name: string) => (name.includes(':') ? name.split(':')[0] : null)

  if (tool === 'Skill') {
    const skill = String(args.skill ?? args.name ?? 'sconosciuta')
    const plugin = pluginOf(skill)
    return plugin ? [['skills', skill], ['plugins', plugin]] : [['skills', skill]]
  }
  if (tool.startsWith('mcp__')) {
    const server = tool.split('__')[1] ?? 'mcp'
    if (server.startsWith('plugin_')) {
      const plugin = server.slice('plugin_'.length).split('_')[0] ?? server
      return [['mcp', server], ['plugins', plugin]]
    }
    return [['mcp', server]]
  }
  if (tool === 'Agent' || tool === 'Task') {
    const type = String(args.subagent_type ?? 'general-purpose')
    const plugin = pluginOf(type)
    return plugin ? [['agents', type], ['plugins', plugin]] : [['agents', type]]
  }
  return [['tools', tool]]
}

// shortcut: tool-call tokens are estimated as chars/4 of input + result, not counted by the API.
export const estimate = (value: unknown): number => {
  try {
    return Math.ceil((JSON.stringify(value ?? '') ?? '').length / 4)
  } catch {
    return 0
  }
}

const addUse = (rows: Record<string, UseRow>, key: string, tokens: number) => {
  const row = rows[key] ?? { calls: 0, tokens: 0 }
  return { ...rows, [key]: { calls: row.calls + 1, tokens: row.tokens + tokens } }
}

export const fmt = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n)

const modelTotal = (m: ModelRow) => m.input + m.output + m.cacheRead + m.cacheWrite
const totalOf = (s: Stats) => Object.values(s.models).reduce((n, m) => n + modelTotal(m), 0)

type Verdict = 'ottimale' | 'ottimizzabile' | 'anomalo'
type Finding = { area: string; name: string; verdict: Verdict; why: string }

export function analyze(s: Stats): Finding[] {
  const out: Finding[] = []

  for (const [name, m] of Object.entries(s.models)) {
    const prompt = m.input + m.cacheRead + m.cacheWrite
    const hit = prompt ? m.cacheRead / prompt : 1
    const avgOut = m.requests ? m.output / m.requests : 0
    const isBig = /opus|fable/i.test(name)
    if (prompt > 50_000 && hit < 0.5) {
      out.push({ area: 'Modello', name, verdict: 'anomalo', why: `cache hit ${(hit * 100).toFixed(0)}%: il contesto viene riscritto spesso (system prompt che cambia, MCP/skill caricati a metà sessione, /clear frequenti).` })
    } else if (isBig && m.requests >= 10 && avgOut < 300) {
      out.push({ area: 'Modello', name, verdict: 'ottimizzabile', why: `${m.requests} richieste con in media ${avgOut.toFixed(0)} token di output: lavoro leggero, valuta Sonnet/Haiku o subagenti su un modello più piccolo.` })
    } else {
      out.push({ area: 'Modello', name, verdict: 'ottimale', why: `cache hit ${(hit * 100).toFixed(0)}%, ${avgOut.toFixed(0)} token output/richiesta.` })
    }
  }

  const sections: [Section, string][] = [
    ['skills', 'Skill'],
    ['mcp', 'MCP'],
    ['plugins', 'Plugin'],
    ['agents', 'Agente'],
    ['tools', 'Tool'],
  ]
  // Plugins double-count skills/MCP/agents, so they stay out of the total.
  const all = sections
    .filter(([k]) => k !== 'plugins')
    .flatMap(([k]) => Object.values(s[k]))
    .reduce((n, r) => n + r.tokens, 0)
  for (const [key, area] of sections) {
    for (const [name, r] of Object.entries(s[key])) {
      const avg = r.tokens / r.calls
      const share = all ? r.tokens / all : 0
      if (share > 0.3 && all > 20_000) {
        out.push({ area, name, verdict: 'anomalo', why: `${(share * 100).toFixed(0)}% di tutti i token stimati dei tool: controlla se ogni chiamata serve davvero.` })
      } else if (avg > 8_000) {
        out.push({ area, name, verdict: 'ottimizzabile', why: `media ${fmt(Math.round(avg))} token per chiamata: risultati enormi, restringi query/filtri, usa paginazione o limita l'output.` })
      } else if (key === 'skills' && r.calls >= 5) {
        out.push({ area, name, verdict: 'ottimizzabile', why: `richiamata ${r.calls} volte: il suo testo rientra nel contesto ogni volta, valuta di caricarla una volta sola o accorciarla.` })
      } else if (key === 'mcp' && r.calls >= 30 && avg < 200) {
        out.push({ area, name, verdict: 'ottimizzabile', why: `${r.calls} chiamate piccole: molte andate e ritorno, valuta un batch o un'unica chiamata.` })
      } else {
        out.push({ area, name, verdict: 'ottimale', why: `${r.calls} chiamate, media ${fmt(Math.round(avg))} token.` })
      }
    }
  }
  return out
}

export function report(s: Stats, now: number, title = 'globale'): string {
  const findings = analyze(s)
  const iso = new Date(now).toISOString()
  const table = (heading: string, rows: Record<string, UseRow>) => {
    const list = Object.entries(rows).sort((a, b) => b[1].tokens - a[1].tokens)
    if (!list.length) return `## ${heading}\n\nNessun dato.\n`
    return `## ${heading}\n\n| Nome | Chiamate | Token (stima) |\n|---|---:|---:|\n${list
      .map(([n, r]) => `| ${n} | ${r.calls} | ${fmt(r.tokens)} |`)
      .join('\n')}\n`
  }
  const models = Object.entries(s.models).sort((a, b) => modelTotal(b[1]) - modelTotal(a[1]))
  const icon: Record<Verdict, string> = { anomalo: '🔴', ottimizzabile: '🟡', ottimale: '🟢' }
  const group = (v: Verdict) => {
    const list = findings.filter(f => f.verdict === v)
    return list.length ? list.map(f => `- ${icon[v]} **${f.area} · ${f.name}**: ${f.why}`).join('\n') : '- nessuno'
  }
  const modelTable = models.length
    ? `| Modello | Richieste | Input | Output | Cache read | Cache write |\n|---|---:|---:|---:|---:|---:|\n${models
        .map(([n, m]) => `| ${n} | ${m.requests} | ${fmt(m.input)} | ${fmt(m.output)} | ${fmt(m.cacheRead)} | ${fmt(m.cacheWrite)} |`)
        .join('\n')}\n`
    : 'Nessun dato.\n'

  return `# Report consumi token — ${title} — ${iso.slice(0, 10)}

Dati raccolti dal ${new Date(s.since).toISOString().slice(0, 16).replace('T', ' ')} al ${iso.slice(0, 16).replace('T', ' ')} (UTC).
I token dei modelli sono quelli contati dall'API; quelli di skill/MCP/plugin/agenti/tool sono stime (caratteri di input + risultato / 4).

## Anomali
${group('anomalo')}

## Ottimizzabili
${group('ottimizzabile')}

## Ottimali
${group('ottimale')}

## Modelli

${modelTable}
${table('Skill', s.skills)}
${table('MCP', s.mcp)}
${table('Plugin', s.plugins)}
${table('Agenti', s.agents)}
${table('Altri tool', s.tools)}`
}

// The global counts in the store, empty until a session first writes.
const readGlobal = async ($: EngineInterface): Promise<Stats> =>
  ((await $.store.get(STORE_KEY)) as Stats | undefined) ?? empty(0)

// Read-modify-write with a version check: two sessions writing at once do not drop each other's counts.
const bumpGlobal = async ($: EngineInterface, fn: (s: Stats) => Stats, now: number) => {
  for (let i = 0; i < 5; i++) {
    const held = (await $.store.get(STORE_KEY, { isVersioned: true })) as { value?: Stats; version: number } | undefined
    const base = held?.value ?? empty(now)
    const { isSet } = await $.store.set(STORE_KEY, fn(base), { ifVersion: held?.version ?? 0 })
    if (isSet) return
  }
}

// Tracking must never break a tool call or a model step: a failed save is dropped.
const save = async ($: EngineInterface, fn: (s: Stats) => Stats) => {
  const now = await $.clock.now()
  try {
    await update($, sessionStats, fn)
  } catch {
    // shortcut: a lost sample is fine for a usage dashboard.
  }
  try {
    await bumpGlobal($, fn, now)
  } catch {
    // shortcut: a lost sample is fine for a usage dashboard.
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const now = await $.clock.now()
    await update($, sessionStats, s => (s.since ? s : empty(now)))
    try {
      await bumpGlobal($, s => (s.since ? s : { ...s, since: now }), now)
    } catch {
      // shortcut: the global dashboard starts at its first sample instead.
    }
    await $.command.register({ name: 'token-dashboard', description: 'Apri la dashboard dei token' })
    return next(e)
  })

  on('command.run', { command: 'token-dashboard' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Token' })
    return { text: 'Dashboard token aperta.' }
  })

  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    const u = r?.usage
    if (u) {
      await save($, s => {
        const model = u.model ?? e.model
        const m = s.models[model] ?? { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
        return {
          ...s,
          models: {
            ...s.models,
            [model]: {
              requests: m.requests + 1,
              input: m.input + u.input_tokens,
              output: m.output + u.output_tokens,
              cacheRead: m.cacheRead + u.cache_read_input_tokens,
              cacheWrite: m.cacheWrite + u.cache_creation_input_tokens,
            },
          },
        }
      })
    }
    return r
  })

  on('tool.call', async ($, e, next) => {
    const r = await next(e)
    const { tool, tool_use_id: _id, ...input } = e
    const tokens = estimate(input) + estimate('deny' in r && r.deny ? r.deny : r.content ?? r.result)
    await save($, s => {
      let out = s
      for (const [section, key] of classify(tool, input)) {
        out = { ...out, [section]: addUse(out[section], key, tokens) }
      }
      return out
    })
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const glob = await readGlobal($)
    if (e.props.placement === 'widget') {
      return <Text>🦀 {fmt(totalOf(glob))} token</Text>
    }

    const mode = await read($, scope)
    const isGlobal = mode === 'global'
    const s = isGlobal ? glob : await read($, sessionStats)
    const saved = isGlobal ? await read($, lastGlobal) : await read($, lastSession)
    const cols = Math.max(20, e.props.bodyColumns)
    const models = Object.entries(s.models).sort((a, b) => modelTotal(b[1]) - modelTotal(a[1]))
    const total = totalOf(s)
    const req = models.reduce((n, [, m]) => n + m.requests, 0)
    const out = models.reduce((n, [, m]) => n + m.output, 0)
    const prompt = models.reduce((n, [, m]) => n + m.input + m.cacheRead + m.cacheWrite, 0)
    const hit = prompt ? Math.round((models.reduce((n, [, m]) => n + m.cacheRead, 0) / prompt) * 100) : 0
    const warn = analyze(s).filter(f => f.verdict !== 'ottimale').length

    // One accent for every bar, a dim track behind it: the bar shows the proportion, the text the number.
    const ACCENT = '#D97757'
    const TRACK = '#3a3a38'
    const nameW = Math.min(22, Math.floor(cols * 0.4))
    const barW = Math.max(6, cols - nameW - 14)
    const bar = (part: number, whole: number) => {
      const fill = whole ? Math.max(1, Math.round((part / whole) * barW)) : 0
      return (
        <Box width={barW} height={1}>
          <Box width={fill} height={1} backgroundColor={ACCENT} />
          <Box width={barW - fill} height={1} backgroundColor={TRACK} />
        </Box>
      )
    }
    const row = (name: string, value: number, whole: number, hint: string) => (
      <Box gap={1}>
        <Box width={nameW}>
          <Text wrap="truncate-end">{name}</Text>
        </Box>
        {bar(value, whole)}
        <Text dimColor>
          {fmt(value)} {hint}
        </Text>
      </Box>
    )
    const section = (title: string, rows: Record<string, UseRow>) => {
      const list = Object.entries(rows).sort((a, b) => b[1].tokens - a[1].tokens)
      const sum = list.reduce((n, [, r]) => n + r.tokens, 0)
      const top = list[0]?.[1].tokens ?? 0
      return (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>
            {title} <Text dimColor>{list.length ? `${fmt(sum)} · ${list.length}` : ''}</Text>
          </Text>
          {list.length === 0 && <Text dimColor>Ancora nessuna chiamata.</Text>}
          {list.slice(0, 6).map(([name, r]) => row(name, r.tokens, top, `${r.calls}×`))}
          {list.length > 6 && <Text dimColor>+{list.length - 6} altri nel report</Text>}
        </Box>
      )
    }
    const stat = (label: string, value: string) => (
      <Box flexDirection="column" marginRight={3}>
        <Text dimColor>{label}</Text>
        <Text bold>{value}</Text>
      </Box>
    )

    const setScope = (v: Scope) => update($, scope, () => v)

    const analyzeNow = async () => {
      try {
        const now = await $.clock.now()
        const day = new Date(now).toISOString().slice(0, 10)
        // shortcut: ~/Desktop is fixed (the user's XDG desktop); without HOME it falls back to the session folder.
        const home = await $.env.get('HOME')
        const sid = (await $.session.id()).slice(0, 8)
        const name = isGlobal ? `report_globale_${day}.md` : `report_sessione_${sid}_${day}.md`
        const path = home ? `${home}/Desktop/${name}` : name
        const data = isGlobal ? await readGlobal($) : await read($, sessionStats)
        await $.fs.write(path, report(data, now, isGlobal ? 'globale' : `sessione ${sid}`))
        if (isGlobal) await update($, lastGlobal, () => path)
        else await update($, lastSession, () => path)
        $.ui.toast(`Report scritto: ${path}`)
      } catch (err) {
        $.ui.toast(`Report non scritto: ${(err as Error).message}`)
      }
    }

    return (
      <Box flexDirection="column">
        <Box gap={1}>
          <Button key="tab-session" variant={isGlobal ? 'secondary' : 'primary'} label="Sessione" onPress={() => setScope('session')} />
          <Button key="tab-global" variant={isGlobal ? 'primary' : 'secondary'} label="Globale" onPress={() => setScope('global')} />
        </Box>
        <Box justifyContent="space-between" alignItems="center" marginTop={1}>
          <Box flexDirection="column">
            <Text dimColor>{isGlobal ? 'Token totali, tutte le sessioni' : 'Token di questa sessione'}</Text>
            <Text bold color={ACCENT}>
              {fmt(total)}
            </Text>
          </Box>
          <Button key="analyze" variant="primary" hotkey="a" label="Analizza" onPress={analyzeNow} />
        </Box>
        <Box marginTop={1}>
          {stat('Richieste', fmt(req))}
          {stat('Output', fmt(out))}
          {stat('Cache hit', `${hit}%`)}
          {stat('Da rivedere', String(warn))}
        </Box>
        <Text dimColor>
          dal {new Date(s.since || 0).toISOString().slice(0, 10)}
          {saved ? ` · ultimo report ${saved}` : ''}
        </Text>
        <Box flexDirection="column" marginTop={1}>
          <Text bold>Modelli</Text>
          {models.length === 0 && <Text dimColor>Ancora nessuna richiesta al modello.</Text>}
          {models.map(([name, m]) => row(name.replace(/^claude-/, ''), modelTotal(m), total, `${m.requests} req`))}
        </Box>
        {section('Skill', s.skills)}
        {section('MCP', s.mcp)}
        {section('Plugin', s.plugins)}
        {section('Agenti', s.agents)}
        {section('Tool', s.tools)}
        <Box marginTop={1}>
          <Text dimColor>Modelli: token API. Skill/MCP/plugin/agenti/tool: stime (caratteri ÷ 4).</Text>
        </Box>
      </Box>
    )
  })
}
