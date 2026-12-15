// dsh-unity-mcp-lazy —— Unity MCP 按需接入 + 技能目录 + 工具可见性管理
//
// 为什么要有它：DSH 启动时就会连上 profile 里的 MCP 服务器，并把工具定义塞进每个请求。
// 本插件启动时只注册两个小工具，agent 真要动 Unity 时调 unity_mcp_open 才连接；
// 连接时把 Unity 侧可见工具收敛到「开关」本身，再按需逐个开启，收工用 unity_mcp_close 收回。
//
// 刻意不 import 任何 @deepseek-ai/* 包：profile 里 link 安装的包解析不到 dsh 运行时模块，
// 无依赖也才能离线安装。工具定义按 defineTool() 的输出形状手写。

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-unity-mcp-lazy'
export const inject = ['tools', 'mcpManager']

const HERE = path.dirname(fileURLToPath(import.meta.url))

const DEFAULTS = {
  serverName: 'Unity',
  url: 'http://localhost:20000',
  headers: {},
  toolLoading: 'eager',
  startupTimeoutMs: 20000,
  toolCallTimeoutMs: 300000,
  settleTimeoutMs: 30000,
  twinNames: ['UnityMCP'],
  managementTool: 'tool-set-enabled-state',
  keepVisibleTools: [],
  minimizeOnOpen: true,
  resyncAfterTools: ['tool-set-visibility', 'tool-set-enabled-state'],
  registerCatalogSkill: true,
  registerHelperSkills: true,
  skillModelInvocable: false,
  helperSkillsModelInvocable: true,
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function text(value) {
  return [{ type: 'text', text: String(value) }]
}

function describeStatus(view) {
  const status = view && view.status
  if (!status) return 'unknown'
  const parts = [String(status.state ?? 'unknown')]
  if (status.reason) parts.push(String(status.reason))
  if (status.lastError) parts.push(String(status.lastError))
  else if (status.result && status.result.lastError) parts.push(String(status.result.lastError))
  return parts.join(' / ')
}

/* ------------------------------------------------------------------ 原始 MCP 调用（绕过 DSH 工具表） */

function parseSseOrJson(contentType, body) {
  if (!body) return null
  if (contentType && contentType.includes('text/event-stream')) {
    let last = null
    for (const line of body.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim()
        if (!data) continue
        try { last = JSON.parse(data) } catch { /* 忽略非 JSON 心跳 */ }
      }
    }
    return last
  }
  try { return JSON.parse(body) } catch { return null }
}

/** 短连接直连 Unity MCP，用来读写「工具可见性」这类可能被隐藏的管理命令。 */
async function rawMcp(url, baseHeaders, fn, { timeoutMs = 15000 } = {}) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...baseHeaders }
  let sessionId
  let nextId = 1
  const send = async (method, params, { notification = false } = {}) => {
    const body = { jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }), ...(notification ? {} : { id: nextId++ }) }
    const res = await fetch(url, {
      method: 'POST',
      headers: sessionId ? { ...headers, 'mcp-session-id': sessionId } : headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const sid = res.headers.get('mcp-session-id')
    if (sid) sessionId = sid
    const rawBody = await res.text()
    if (notification) return null
    const msg = parseSseOrJson(res.headers.get('content-type') || '', rawBody)
    if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${String(msg?.error?.message ?? rawBody).slice(0, 200)}`)
    if (!msg) throw new Error('MCP 返回为空或无法解析')
    if (msg.error) throw new Error(String(msg.error.message ?? JSON.stringify(msg.error)))
    return msg.result
  }
  try {
    await send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'dsh-unity-mcp-lazy', version: '0.2.0' },
    })
    await send('notifications/initialized', undefined, { notification: true })
    return await fn({
      async listTools() {
        const names = []
        let cursor
        do {
          const page = await send('tools/list', cursor ? { cursor } : {})
          for (const tool of page.tools ?? []) names.push(String(tool.name))
          cursor = page.nextCursor
        } while (cursor)
        return names
      },
      async call(toolName, args) {
        const result = await send('tools/call', { name: toolName, arguments: args ?? {} })
        const blocks = Array.isArray(result?.content) ? result.content : []
        const detail = blocks.filter((block) => block?.type === 'text').map((block) => block.text).join(' ')
        if (result?.isError) throw new Error(detail || `MCP tool ${toolName} failed`)
        return detail
      },
    })
  } finally {
    if (sessionId) {
      try {
        await fetch(url, { method: 'DELETE', headers: { ...headers, 'mcp-session-id': sessionId }, signal: AbortSignal.timeout(2000) })
      } catch { /* 服务端可能不支持 DELETE；忽略 */ }
    }
  }
}

async function applyVisibility(raw, items) {
  if (items.length === 0) return ''
  try {
    return await raw.call('tool-set-visibility', { tools: items.map((i) => ({ name: i.name, visible: i.visible })) })
  } catch (first) {
    try {
      return await raw.call('tool-set-enabled-state', { tools: items.map((i) => ({ name: i.name, enabled: i.visible })) })
    } catch (second) {
      throw new Error('无法设置 Unity 工具可见性：' + String(first.message) + ' / ' + String(second.message))
    }
  }
}

/* ------------------------------------------------------------------ 技能注册 */

function parseSkillFile(buffer) {
  let clean = buffer
  if (clean.charCodeAt(0) === 0xfeff) clean = clean.slice(1)
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(clean)
  if (match === null) return { description: '', whenToUse: undefined, content: clean }
  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line)
    if (kv !== null) fields[kv[1]] = kv[2].trim()
  }
  return { description: fields.description ?? '', whenToUse: fields.whenToUse, content: match[2] }
}

const HELPER_SKILLS = [
  { label: 'install', file: 'skills/unity-mcp-install/SKILL.md', name: 'unity-mcp-install' },
  { label: 'delete', file: 'skills/unity-mcp-delete/SKILL.md', name: 'unity-mcp-delete' },
  { label: 'check', file: 'skills/unity-mcp-check/SKILL.md', name: 'unity-mcp-check' },
  { label: 'update', file: 'skills/unity-mcp-update/SKILL.md', name: 'unity-mcp-update' },
  { label: 'update-tools', file: 'skills/unity-mcp-update-tools/SKILL.md', name: 'unity-mcp-update-tools' },
]

function registerOneSkill(sctx, skillPath, skillName, invocation, label) {
  const full = path.join(HERE, skillPath)
  let parsed
  try {
    parsed = parseSkillFile(readFileSync(full, 'utf8'))
  } catch (error) {
    sctx.logger?.warn?.(`unity-mcp-lazy: ${label} skill file unreadable: ${String(error)}`)
    return
  }
  if (!parsed.description) {
    sctx.logger?.warn?.(`unity-mcp-lazy: ${label} SKILL.md has no description, skill not registered`)
    return
  }
  try {
    sctx.effect(() => sctx.skills.register({
      name: skillName,
      description: parsed.description,
      ...(parsed.whenToUse === undefined ? {} : { whenToUse: parsed.whenToUse }),
      content: parsed.content,
      invocation,
      source: 'runtime',
      provider: 'dsh-unity-mcp-lazy',
      resourceBase: { kind: 'directory', path: path.dirname(full) },
    }), `unity-mcp-lazy.${label}-skill`)
    sctx.logger?.info?.(`unity-mcp-lazy: ${label} skill "${skillName}" registered`)
  } catch (error) {
    sctx.logger?.warn?.(`unity-mcp-lazy: ${label} skill registration failed: ${String(error)}`)
  }
}

function registerSkills(ctx, cfg) {
  const register = (sctx) => {
    if (cfg.registerCatalogSkill) {
      registerOneSkill(sctx, 'skills/unity-mcp-tools/SKILL.md', 'unity-mcp-tools',
        { modelInvocable: cfg.skillModelInvocable, userInvocable: true }, 'catalog')
    }
    if (cfg.registerHelperSkills) {
      for (const entry of HELPER_SKILLS) {
        registerOneSkill(sctx, entry.file, entry.name,
          { modelInvocable: cfg.helperSkillsModelInvocable, userInvocable: true }, entry.label)
      }
    }
  }
  try {
    ctx.inject(['skills'], register)
  } catch (error) {
    ctx.logger?.warn?.(`unity-mcp-lazy: skill registry unavailable: ${String(error)}`)
  }
}

/* ------------------------------------------------------------------ 插件主体 */

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config || {}) }
  const prefix = 'mcp__' + cfg.serverName + '__'
  /** @type {{ dispose: () => void } | null} */
  let live = null
  let resyncTimer = null

  const registeredToolNames = () =>
    ctx.tools.getAll().map((definition) => String(definition.name)).filter((toolName) => toolName.startsWith(prefix))

  /** 把 Unity 侧可见工具收敛到「开关」+ keep；开关本身必须可见，否则下次 open 拿不到任何工具。 */
  async function normalizeVisibility(keepExtra = []) {
    return rawMcp(cfg.url, cfg.headers, async (raw) => {
      const visible = await raw.listTools()
      const keep = new Set([cfg.managementTool, ...(cfg.keepVisibleTools || []), ...keepExtra])
      const items = []
      for (const name of visible) if (!keep.has(name)) items.push({ name, visible: false })
      for (const name of keep) if (!visible.includes(name)) items.push({ name, visible: true })
      if (items.length > 0) await applyVisibility(raw, items)
      return {
        visibleBefore: visible,
        hidden: items.filter((item) => !item.visible).map((item) => item.name),
        shown: items.filter((item) => item.visible).map((item) => item.name),
        kept: visible.filter((name) => keep.has(name)),
      }
    }, { timeoutMs: 15000 })
  }

  async function syncRegisteredTools() {
    if (!live) return
    try {
      const expected = await rawMcp(cfg.url, cfg.headers, (raw) => raw.listTools())
      const actual = registeredToolNames().map((n) => n.slice(prefix.length))
      const same = [...expected].sort().join(',') === [...actual].sort().join(',')
      if (!same && live) {
        await ctx.mcpManager.restart(cfg.serverName)
        await ctx.mcpManager.whenSettled(AbortSignal.timeout(cfg.settleTimeoutMs)).catch(() => {})
      }
    } catch { /* 服务器不可达，留给下一次调用报错 */ }
  }

  const openTool = {
    name: 'unity_mcp_open',
    description:
      'Connect to the Unity Editor MCP server (AI Game Developer on ' + cfg.url + ') and register its tools for this session. Call it before any Unity work: the mcp__' +
      cfg.serverName + '__* tools do not exist until it succeeds. On connect it hides Unity tool definitions except the tool-set switch, so enable only the commands a task needs.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
    output: { schema: { type: 'string' }, render: (_args, value) => text(value) },
    async execute() {
      if (live) {
        const names = registeredToolNames()
        return 'Unity MCP 已连接，工具已就绪（' + names.length + ' 个）：' + names.map((n) => n.slice(prefix.length)).join(', ')
      }

      const twins = ctx.mcpManager
        .list()
        .filter((view) => cfg.twinNames.includes(view.name) && view.status && view.status.state !== 'disabled')
      if (twins.length) {
        throw new Error(
          '连接器里的 ' + twins.map((view) => view.name).join('、') + ' 仍处于开启状态（常驻占用工具定义）。' +
            '请先在「插件 → 连接器」页把该行关掉，再调用 unity_mcp_open；否则会出现两套 Unity 工具。',
        )
      }

      let visNote = ''
      if (cfg.minimizeOnOpen) {
        try {
          const r = await normalizeVisibility()
          visNote = '（Unity 侧可见工具已收敛：隐藏 ' + r.hidden.length + ' 个，显示 ' + r.shown.length + ' 个）'
        } catch (error) {
          visNote = '（收敛可见工具失败，沿用当前可见集：' + String(error && error.message ? error.message : error).slice(0, 120) + '）'
        }
      }

      const dispose = ctx.mcpManager.register(cfg.serverName, {
        transport: 'streamable-http',
        url: cfg.url,
        headers: cfg.headers,
        toolLoading: cfg.toolLoading,
        startupTimeoutMs: cfg.startupTimeoutMs,
        toolCallTimeoutMs: cfg.toolCallTimeoutMs,
      })
      live = { dispose }

      try {
        await ctx.mcpManager.whenSettled(AbortSignal.timeout(cfg.settleTimeoutMs))
      } catch { /* settle 预算用尽也继续读状态 */ }

      let names = registeredToolNames()
      for (let i = 0; i < 6 && names.length === 0; i++) {
        await sleep(500)
        names = registeredToolNames()
      }

      const view = ctx.mcpManager.list().find((entry) => entry.name === cfg.serverName)
      if (names.length === 0) {
        const reason = describeStatus(view)
        try { live.dispose() } catch { /* 卸载失败不掩盖原始错误 */ }
        live = null
        throw new Error(
          '连接 Unity MCP 失败（' + reason + '）。确认 Unity 已打开、AI Game Developer 的 MCP 服务器在 ' + cfg.url + ' 上监听。',
        )
      }

      return (
        '已连接 ' + cfg.url + visNote + '，注册 ' + names.length + ' 个工具：' +
        names.map((n) => n.slice(prefix.length)).join(', ') +
        '。现在可以直接调用它们；要其它 Unity 命令，用工具开关按需设为可见（下一步可用），详见 unity-mcp-tools 技能索引；Unity 工作结束后调用 unity_mcp_close 收回全部可见工具并释放上下文。'
      )
    },
  }

  const closeTool = {
    name: 'unity_mcp_close',
    description:
      'Disconnect the Unity Editor MCP server, hide every Unity tool except the tool-set switch, and withdraw its tool definitions from the prompt. Call it once the Unity work is finished.',
    parameters: {
      type: 'object',
      properties: {
        keep: {
          type: 'array',
          items: { type: 'string' },
          description: 'Extra raw Unity-MCP tool names to keep visible in the Unity side.',
        },
      },
      additionalProperties: false,
    },
    output: { schema: { type: 'string' }, render: (_args, value) => text(value) },
    async execute(args) {
      const extraKeep = Array.isArray(args?.keep) ? args.keep.map(String) : []
      let cleanup = ''
      try {
        const r = await normalizeVisibility(extraKeep)
        const keepList = r.kept.join(', ')
        if (r.hidden.length > 0) cleanup = '隐藏了 ' + r.hidden.length + ' 个 Unity 工具（保留 ' + keepList + '）'
        else cleanup = 'Unity 侧可见工具已是最小集（保留 ' + keepList + '）'
      } catch (error) {
        cleanup = '未能在 Unity 侧收敛可见工具：' + String(error && error.message ? error.message : error).slice(0, 120)
      }
      if (!live) return 'Unity MCP 当前未连接；' + cleanup + '。'
      const before = registeredToolNames().length
      const disposer = live.dispose
      live = null
      try {
        disposer()
      } catch (error) {
        throw new Error('断开 Unity MCP 失败：' + String(error && error.message ? error.message : error))
      }
      return '已断开 Unity MCP，撤回 ' + before + ' 个工具定义；' + cleanup + '。'
    },
  }

  ctx.effect(() => {
    const disposers = [ctx.tools.register(openTool), ctx.tools.register(closeTool)]
    return () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* 清理阶段忽略单项失败 */ }
      }
      if (live) {
        try { live.dispose() } catch { /* 同上 */ }
        live = null
      }
    }
  })

  // 管理工具（tool-set-visibility / tool-set-enabled-state）执行完后核对工具表；
  // DSH 0.3 的 mcp-client 会订阅 list_changed，但通知丢失时这里兜底重启实例重新拉取。
  if (cfg.resyncAfterTools && cfg.resyncAfterTools.length > 0) {
    ctx.on('tools/result', (exec) => {
      if (!live) return
      const toolName = String(exec?.name ?? '')
      if (!toolName.startsWith(prefix)) return
      const rawName = toolName.slice(prefix.length)
      if (!cfg.resyncAfterTools.includes(rawName)) return
      if (resyncTimer) clearTimeout(resyncTimer)
      resyncTimer = setTimeout(() => { resyncTimer = null; void syncRegisteredTools() }, 400)
      resyncTimer.unref?.()
    })
  }

  registerSkills(ctx, cfg)
}
