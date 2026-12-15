# dsh-unity-mcp-lazy

Unity Editor MCP（AI Game Developer）的 **DSH 按需接入插件**：启动时不连接 Unity、不注册 Unity 工具；
agent 真正需要用 Unity 时才连接，并只把本次要用的命令放进上下文；用完收回并断开。

> DSH = DeepSeek Harness。插件名 `dsh-unity-mcp-lazy`，当前版本 `0.2.1`，零运行时依赖。

## 解决的问题

DSH 默认会在启动时连接所有已配置的 MCP 服务器，并把发现的工具定义放进**每一个请求**。
Unity（AI Game Developer）默认会暴露大量工具，光是工具 schema 就可能占用数千到上万 token，
**哪怕当前会话完全不碰 Unity，也要一直付这笔上下文成本**。

本插件把这笔成本改成按需支付：

| 状态 | 模型上下文中的 Unity 工具 |
|---|---|
| DSH 启动后（休眠） | 只有 `unity_mcp_open` / `unity_mcp_close` 两个小工具 |
| `unity_mcp_open` 连接后 | 默认只注册 1 个开关 `tool-set-enabled-state` |
| 用开关开启具体命令后 | 只多出本次用到的命令定义（如 `rql-query`） |
| `unity_mcp_close` 之后 | 全部 `mcp__Unity__*` 定义撤回，回到休眠 |

## 功能一览

- **启动休眠**：不自动连接 Unity，也不占用 Unity 工具定义。
- **按需连接**：`unity_mcp_open` 连接前先通过 MCP 管理工具把 Unity 侧可见工具收敛到只剩开关一个。
- **按需开启**：用 `mcp__Unity__tool-set-enabled-state` 只开启本次需要的 Unity 命令，下个步骤生效。
- **用完收回**：`unity_mcp_close` 隐藏其余可见工具、断开连接并撤回全部 `mcp__Unity__*` 工具；可带 `keep` 保留个别工具。
- **命令目录**：内置 `/unity-mcp-tools` 命令索引（按 Unity AI Game Developer **2.1.0** 生成，共 20 个命令），告诉 agent 有什么命令、怎么按需开启。
- **辅助技能**：`/unity-mcp-install`、`/unity-mcp-delete`、`/unity-mcp-check`、`/unity-mcp-update`、`/unity-mcp-update-tools`，覆盖 Unity 侧插件的安装、卸载、体检、升级与离线包刷新。
- **工具表自动同步**：管理工具调用后，若发现已注册工具与服务器 `tools/list` 不一致，自动重启实例重新拉取（兜底 `list_changed` 通知丢失）。
- **防重复连接**：连接器里仍开着常驻 `UnityMCP` 行时，`unity_mcp_open` 会直接拒绝并提示先关闭它，避免两套 Unity 工具叠加。
- **零运行时依赖**：不 import 任何 `@deepseek-ai/*` 包，profile 的本地安装与离线安装都更省心。

## 环境要求

- DSH `0.3.0-rc.1` 及以上（`engines.dsh: ^0.3.0-rc.1`）。
- Unity 工程已安装 AI Game Developer（`com.ivanmurzak.unity.mcp`），当前适配并验证 **2.1.0**。
- AI Game Developer 的 MCP Server 监听 `http://localhost:20000`（Unity 侧默认 Custom 模式）。
- DSH「插件 → 连接器」里的 `UnityMCP` 常驻行保持关闭，由本插件按需接管。

## 安装

从 npm 安装（推荐）：

```powershell
dsh plugin add dsh-unity-mcp-lazy
```

也可以在本仓库目录本地安装（开发用）：在 DSH「设置 → 插件」选择本地插件目录，或用对应的
`plugin_manager install_bundle` 指向本仓库目录。

安装后如果 DSH 0.3 提示本地 bundle「内容变化需重新批准」，到「设置 → 插件」点批准/启用即可。

## 使用方法

1. **打开连接**：agent 要动 Unity 时调用 `unity_mcp_open`（无参数）。
   - 插件先把 Unity 侧可见工具收敛为开关 `tool-set-enabled-state`，再连接并注册；
   - 返回本次已注册的工具名。
2. **按需开启命令**：调用 `mcp__Unity__tool-set-enabled-state`，例如：

   ```json
   {
     "tools": [
       { "name": "rql-query", "enabled": true },
       { "name": "rql-schema", "enabled": true }
     ]
   }
   ```

   开启后**下一个模型步骤**起，对应 `mcp__Unity__<命令名>` 才会出现并可用。
   完整命令目录用 `/unity-mcp-tools` 技能（用户斜杠命令）；常用命令见下表。
3. **使用 Unity**：直接调用 `mcp__Unity__rql-query` / `mcp__Unity__rql-mutate` / `mcp__Unity__csharp-exec` 等。
4. **用完断开**：调用 `unity_mcp_close`（可带 `keep`）；插件隐藏其余可见 Unity 工具、断开连接并撤回全部 `mcp__Unity__*` 定义。
   - 想保留个别开关：`unity_mcp_close({ "keep": ["rql-query"] })`。

> 连接是 Host 级的：一个会话执行 open 并开启的工具，同一 DSH 进程内的其他会话/子代理也会在之后请求中看到，直到有人 close。
> 用完即断依赖 agent 调用 `unity_mcp_close`，不是定时器。

### 工具

| 名称 | 说明 |
|---|---|
| `unity_mcp_open` | 连接 Unity MCP（先收敛可见工具到开关），注册当前可用工具 |
| `unity_mcp_close` | 隐藏其余可见工具、断开、撤回全部 `mcp__Unity__*`；可选参数 `keep: string[]` |
| `mcp__Unity__tool-set-enabled-state` | Unity 侧开关（2.1.0 兼容别名，等价正式名 `tool-set-visibility`），批量设置命令 `enabled` |
| `mcp__Unity__rql-query` / `rql-mutate` / `rql-schema` | RQL 读写与类型查询（推荐优先使用） |
| `mcp__Unity__csharp-exec` | 在 Unity 编辑器执行 C#（旧名 `script-execute` 保留为隐藏别名） |
| `mcp__Unity__tests-run` | 运行 Unity 测试 |
| `mcp__Unity__screenshot-isolated` 等 | 截图相关命令（按需开启） |
| `mcp__Unity__unity-tool-list` | 列出 Unity 侧全部工具及可见性 |

其余命令（`package-*`、`screenshot-*`、`script-*`、`assetstore-*` 等）见 `/unity-mcp-tools` 索引。

### 内置技能

| 技能 | 调用方 | 作用 |
|---|---|---|
| `/unity-mcp-tools` | 用户 | Unity 2.1.0 命令索引（20 命令）+ 按需工作流（默认不对模型暴露） |
| `/unity-mcp-install` | 用户 + 模型 | 给工作区 Unity 工程安装 AI Game Developer 插件/Server（优先 `vendor/` 离线包，否则 CLI） |
| `/unity-mcp-delete` | 用户 + 模型 | 卸载工程内 AI Game Developer 插件及扩展并清理残留 |
| `/unity-mcp-check` | 用户 + 模型 | 检查插件安装、端口 20000、DSH 插件加载、工具集、目录版本并实测 `unity_mcp_open` |
| `/unity-mcp-update` | 用户 + 模型 | 检查并（经确认后）更新 CLI、离线包、Unity 工程内插件 |
| `/unity-mcp-update-tools` | 用户 + 模型 | 刷新 `vendor/` 离线包并重生成命令索引与扩展索引 |

## 配置

默认值见 `cordis.patch.yml`；需要覆盖时在 DSH profile 的 `cordis.patch.yml` 中用相同 id `unity-mcp-lazy` 改 `config`：

| 字段 | 默认 | 含义 |
|---|---|---|
| `serverName` | `Unity` | 工具命名空间，工具名形如 `mcp__Unity__rql-query` |
| `url` | `http://localhost:20000` | Unity MCP 端点 |
| `toolLoading` | `eager` | 改为 `on-demand` 则连接后还要 `mcp__Unity__load_tools` 才逐个加载 |
| `startupTimeoutMs` | `20000` | 单次连接预算 |
| `toolCallTimeoutMs` | `300000` | 单次工具调用超时（Unity 编译/测试较慢） |
| `settleTimeoutMs` | `30000` | `unity_mcp_open` 等待连接完成的预算 |
| `twinNames` | `['UnityMCP']` | 这些名字的服务器若在运行，open 直接拒绝，避免重复占用 |
| `managementTool` | `tool-set-enabled-state` | 连接时保留可见的开关工具 |
| `keepVisibleTools` | `[]` | 除开关外始终保留可见的原始 Unity 工具名 |
| `minimizeOnOpen` | `true` | 连接前把可见工具收敛到开关 |
| `resyncAfterTools` | `['tool-set-visibility','tool-set-enabled-state']` | 这些工具调用后核对并同步工具表；`[]` 关闭 |
| `registerCatalogSkill` | `true` | 注册 `/unity-mcp-tools` 目录技能 |
| `registerHelperSkills` | `true` | 注册 5 个辅助技能 |
| `skillModelInvocable` | `false` | 目录技能默认不暴露给模型 |
| `helperSkillsModelInvocable` | `true` | 辅助技能对模型可见 |

## 版本适配

- **AI Game Developer 2.1.0**（2026-12 验证）：默认可见工具 13 个、全部 21 个；`csharp-exec` 替代 `script-execute`（旧名作为隐藏别名保留）；`tool-set-enabled-state` 仍是 `tool-set-visibility` 的兼容别名，插件运行时逻辑无需改动。
- 命令目录已按 2.1.0 重新生成；`vendor/` 离线包同步为插件 2.1.0 + GameDev-MCP-Server 9.7.2。
- Unity 插件升级后请运行 `/unity-mcp-update-tools`（或 `tools/generate-unity-mcp-catalog.ps1 -ProjectRoot <工程>`）重生成命令目录。

## 常见问题

- **`unity_mcp_open` 报连接失败**：确认 Unity 已打开、AI Game Developer 的 MCP Server 在 `http://localhost:20000` 监听。
- **open 报「连接器里的 UnityMCP 仍处于开启状态」**：到 DSH「插件 → 连接器」关掉 `UnityMCP` 那一行，再调用 open。
- **插件工具/技能消失**：本地 link 目录内容变化后 DSH 0.3 会要求重新批准；到「设置 → 插件」重新批准/启用 `dsh-unity-mcp-lazy`。
- **看不到 Unity 工具**：先 `unity_mcp_open`，再用开关开启具体命令；未开启的命令不可调用。
- **想确认当前是否有 DSH 连接**：`Get-NetTCPConnection -RemotePort 20000`，只看到 `Unity` 自己的内部连接就是 DSH 未连接（Unity 面板显示的已连接不代表 DSH 连着）。

## License

MIT。第三方版权与许可声明见 [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)。
