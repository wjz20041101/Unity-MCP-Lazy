# Unity MCP 按需接入（dsh-unity-mcp-lazy 0.2.1）

已适配并实测 Unity AI Game Developer **2.1.0**（2026-12-15）：命令目录按 2.1.0 重新生成
（20 个命令，含 `csharp-exec`、新的 `assetstore-*` / `screenshot-*` 等），`vendor/` 离线包同步到
插件 2.1.0 + `GameDev-MCP-Server` 9.7.2；管理开关仍用 2.1.0 保留的兼容别名 `tool-set-enabled-state`。

## 它解决什么

DSH 加载 profile 时就会连上配置里的 MCP 服务器，并把它的工具定义放进**每一次请求**。
Unity（AI Game Developer）默认暴露 7 个工具、约 31 KB JSON（≈8K tokens），哪怕这个会话
根本不碰 Unity 也要一直付。

装了这个插件后，启动时只有两个小工具：

- `unity_mcp_open` —— 需要 Unity 时调用；把 Unity 侧可见工具收敛到开关本身，再连接并注册；
- `unity_mcp_close` —— 收工调用；把除开关外的 Unity 工具全部隐藏，断开连接，撤回工具定义。

## 按需工作流（与 `/unity-mcp-tools` 索引一致）

1. 用户说需要 Unity，或 agent 判断要动 Unity：先调 `unity_mcp_open`；
2. 连接时自动把 Unity 侧可见工具收敛为 `tool-set-enabled-state`（可配置额外 keep），
   所以模型只看到 1 个开关（约 1 KB），而不是 7 个工具 31 KB；
3. 读 `/unity-mcp-tools` 索引（或直接按需）用 `mcp__Unity__tool-set-enabled-state` 把本次要用的
   命令设为可见（如 `rql-query`、`rql-mutate`、`rql-schema`、`script-execute`、`tests-run`），
   **下一步**这些 `mcp__Unity__*` 才可用；
4. 用完调 `unity_mcp_close({ keep?: [...] })`：隐藏其余可见工具（默认只保留开关），断开并撤回全部工具定义。

> 不启用的命令不可调用（不在 `tools/list`）；隐藏的工具仍可按名调用，但 DSH 只注册 `tools/list` 返回的。

## 内置技能

| 技能 | 调用方 | 作用 |
|---|---|---|
| `/unity-mcp-tools` | 用户（默认不对模型暴露） | Unity-MCP 2.1.0 命令索引 + 按需工作流 |
| `/unity-mcp-install` | 用户 + 模型 | 在工作区 Unity 工程安装插件/Server（优先 `vendor/` 离线包，否则 `unity-mcp-cli`） |
| `/unity-mcp-delete` | 用户 + 模型 | 卸载工程内 Unity-MCP 插件及扩展并清理残留 |
| `/unity-mcp-check` | 用户 + 模型 | 体检：工程插件、端口 20000、DSH bundle/行、工具集、目录版本、`unity_mcp_open` 实测 |
| `/unity-mcp-update` | 用户 + 模型 | 检查并（经用户同意）更新 CLI、离线包、工程内插件 |
| `/unity-mcp-update-tools` | 用户 + 模型 | 刷新 `vendor/` 离线包并重生成命令索引与扩展索引 |

技能目录与辅助工具脚本在安装时由插件注册；命令索引按 Unity AI Game Developer 2.1.0 生成。

## 管理工具调用后的工具表同步

DSH 0.3 的 mcp-client 会订阅 `notifications/tools/list_changed`；如果通知丢失，插件在
`tool-set-visibility` / `tool-set-enabled-state` 调用返回后会核对「服务器 `tools/list`」与
「DSH 已注册的 `mcp__Unity__*` 集合」，不一致就通过 `ctx.mcpManager.restart()` 重新拉取
（延迟约 400ms，见 `resyncAfterTools`）。

## 配置

默认值见 `cordis.patch.yml`。要改在 profile 的 `cordis.patch.yml` 里用同一个 id（`unity-mcp-lazy`）覆盖：

| 字段 | 默认 | 含义 |
|---|---|---|
| `serverName` | `Unity` | 工具命名空间，工具名形如 `mcp__Unity__rql-query` |
| `url` | `http://localhost:20000` | Unity MCP 端点 |
| `toolLoading` | `eager` | 改成 `on-demand` 则连上后还要 `mcp__Unity__load_tools` 才逐个加载 |
| `startupTimeoutMs` | `20000` | 单次连接预算，Unity 没开时快速失败 |
| `toolCallTimeoutMs` | `300000` | 单次工具调用超时（Unity 编译/跑测试较慢） |
| `settleTimeoutMs` | `30000` | `unity_mcp_open` 等待连接完成的预算 |
| `twinNames` | `['UnityMCP']` | 这些名字的服务器若在运行，open 直接拒绝，避免重复占用 |
| `managementTool` | `tool-set-enabled-state` | 连接时保留可见的「开关」工具（2.1.0 仍保留的兼容别名；正式名是 `tool-set-visibility`，代码会自动回退） |
| `keepVisibleTools` | `[]` | 除开关外始终保留可见的原始 Unity 工具名 |
| `minimizeOnOpen` | `true` | 连接前把可见工具收敛到开关；设为 `false` 则沿用 Unity 当前可见集 |
| `resyncAfterTools` | `['tool-set-visibility','tool-set-enabled-state']` | 这些工具调用后核对并同步工具表；设为 `[]` 关闭 |
| `registerCatalogSkill` | `true` | 注册 `/unity-mcp-tools` 命令目录技能（仅用户可调用） |
| `registerHelperSkills` | `true` | 注册 5 个辅助技能 |
| `skillModelInvocable` | `false` | 目录技能默认不暴露给模型 |
| `helperSkillsModelInvocable` | `true` | 辅助技能对模型可见 |

## 注意与限制

- 插件在 profile 里是 `link:` 安装。**修改插件文件后**，DSH 的 bundle 内容审批会认为内容变化并禁用该 bundle；
  需要在「设置 → 插件」重新批准，或用 `plugin_manager` 的 `set_bundle(enabled: true)` 重新启用。
- 连接只在当前 Host 进程内有效：DSH 重启后回到休眠。
- 连接与已注册工具是 **Host 级**的：一个会话 `unity_mcp_open` 并开启工具后，同进程其他会话/子代理在 close 前也会看到这些 `mcp__Unity__*` 工具。
- `unity_mcp_open` 会改写 Unity 的 `UserSettings/AI-Game-Developer-Config.json` 的工具可见性
  （通过 Unity 的服务端工具保存，不是直接改文件）。想保留某些工具可见，用 `keepVisibleTools` 或 `open` 后手动开启。
- Unity 插件 1.6.0 起 `tool-set-enabled-state` 是 `tool-set-visibility` 的兼容别名（2.1.0 仍可用）；
  升级 Unity 插件版本后用 `/unity-mcp-update-tools`（或 `tools/generate-unity-mcp-catalog.ps1 -ProjectRoot <工程>`）
  重生成命令目录，命令名与 RQL 说明会随版本变化。
- 源码随插件包发布；本地开发时 profile 用 `link:` 指向插件目录，改完在 DSH 插件页重新批准/启用。
- 插件声明 `engines.dsh: ^0.3.0-rc.1`；DSH 升到 0.4 需放宽这个范围。

## 许可

本项目以 MIT 许可发布，版权与第三方许可声明见 [`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md)；
`vendor/` 中的 Unity 侧包 `com.ivanmurzak.unity.mcp` 为 Apache-2.0。
