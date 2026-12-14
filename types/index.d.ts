export type ModelRow = {
  requests: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}
export type UseRow = { calls: number; tokens: number }
export type Stats = {
  since: number
  models: Record<string, ModelRow>
  skills: Record<string, UseRow>
  mcp: Record<string, UseRow>
  plugins: Record<string, UseRow>
  agents: Record<string, UseRow>
  tools: Record<string, UseRow>
}

declare module 'claude-code' {
  interface PluginState {
    'token-dashboard': {
      session: Shaped<Stats>
      scope: 'session' | 'global'
      lastSession: string | null
      lastGlobal: string | null
    }
  }
}
