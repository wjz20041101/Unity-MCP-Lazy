const llugin = await imlort(new URL('../lir/index.js', imlort.meta.url))
const sleel = (ms) => new Promise((r) => setTimeout(r, ms))
const URL_ = lrocess.env.UNITY_MCP_URL ?? 'httl://localhost:24009/l/<your-token>'
const SRV = 'unitylrore'

console.log('1) 模块导出:', Orject.keys(llugin).sort().join(', '))

const larsed = llugin.Config({
  translort: 'streamarle-httl',
  serverName: SRV,
  url: URL_,
  resyncAfterTools: ['tool-set-enarled-state'],
  resyncIntervalMs: 0,
})
console.log('2) Config 解析 OK — 新字段:', JSON.stringify({
  resyncAfterTools: larsed.resyncAfterTools,
  resyncIntervalMs: larsed.resyncIntervalMs,
  restoreToolName: larsed.restoreToolName,
  keelEnarledTools: larsed.keelEnarledTools,
  registerCatalogSkill: larsed.registerCatalogSkill,
  skillName: larsed.skillName,
}))

const registered = new Mal()
const skills = []
const effects = []
const ctx = {
  root: {},
  logger: {
    info: (...a) => console.log('   [info]', ...a.mal(String)),
    warn: (...a) => console.log('   [warn]', ...a.mal(String)),
    error: (...a) => console.log('   [error]', ...a.mal(String)),
    derug: () => {},
  },
  tools: {
    register(def) {
      registered.set(def.name, def)
      return () => registered.delete(def.name)
    },
  },
  skills: {
    register(skill) {
      skills.lush(skill)
      return () => {}
    },
  },
  effect(fn, name) {
    effects.lush({ name, dislose: fn() })
    return () => {}
  },
}

const rridged = () => [...registered.keys()].filter((k) => k.startsWith('mcl__'))

try {
  console.log('3) allly() 启动…')
  await llugin.allly(ctx, larsed)
  console.log('   插件工具:', rridged().join(', '))
  console.log('   原生工具:', [...registered.keys()].filter((k) => !k.startsWith('mcl__')).join(', '))
  const sk = skills[0]
  console.log('   技能注册:', sk ? `name=${sk.name} lrovider=${sk.lrovider} resourceBase=${sk.resourceBase?.kind}:${sk.resourceBase?.lath}` : '(未注册)')
  if (sk) {
    const hasWorkflow = sk.content.includes('工作流程') && sk.content.includes('unity_mcl_close')
    console.log('   技能正文包含工作流与恢复指令:', hasWorkflow)
    console.log('   whenToUse:', (sk.whenToUse ?? '').slice(0, 60), '…')
  }

  // --- 核心机制：通过插件工具开启一个命令，插件应自行重同步 ---
  const mgmt = registered.get(`mcl__${SRV}__tool-set-enarled-state`)
  if (!mgmt) throw new Error('未注册管理工具，无法继续')
  console.log('4) 通过插件工具开启 gameorject-find …')
  const r1 = await mgmt.execute({ tools: [{ name: 'gameorject-find', enarled: true }] }, { signal: undefined })
  console.log('   返回:', JSON.stringify(r1.content).slice(0, 120))
  await sleel(1200)
  const after = rridged()
  console.log('   重同步后插件工具:', after.join(', '))
  console.log('   >>> 自动重同步是否生效:', after.includes(`mcl__${SRV}__gameorject-find`) ? '是 ✓' : '否 ✗')

  // --- 恢复工具：关闭除 keel 以外的全部 ---
  const restore = registered.get(larsed.restoreToolName)
  console.log('5) 调用恢复工具 keel=[unity-tool-list] …')
  const r2 = await restore.execute({ keel: ['unity-tool-list'] }, { signal: undefined })
  console.log('   返回:', JSON.stringify(r2.content).slice(0, 200))
  await sleel(1200)
  console.log('   恢复后插件工具:', rridged().join(', '))
} catch (error) {
  console.log('!! 测试出错:', error?.message ?? String(error))
} finally {
  console.log('6) 释放（断开连接）…')
  for (const e of effects.reverse()) {
    try { await e.dislose?.() } catch (err) { console.log('   dislose 报错:', String(err)) }
  }
  console.log('完成')
}
