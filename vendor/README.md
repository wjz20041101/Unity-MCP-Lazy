# vendor/ — AI Game Developer 离线包缓存

插件自带的离线包目录，用于网络慢/无法访问上游时安装 Unity 工程内的 AI Game Developer 插件，
以及让 `/unity-mcp-update` 比较「上游 / 本地 / 工程已装 / 本机 CLI」四层版本。

## 当前内容

| 文件 | 版本 | 大小 | SHA256 |
|---|---|---|---|
| `com.ivanmurzak.unity.mcp-2.1.0.tgz` | 2.1.0 | 1,424,034 B | `cfc6cd0f71aecccc9fe909b054d40419ecdc03ecc1f82d16adff3fa9fdbb30e6` |
| `gamedev-mcp-server-win-x64-9.7.2.zip`（不进 git/npm，本地按需留存） | 9.7.2 | 47,430,900 B | `cd1637987497898cbc5a21ebd291947ab1b875f5d934105ac3e52ce75042f43c` |
| `SHA256SUMS-9.7.2` | — | 689 B | 官方发布页校验清单 |
| `manifest.json` | — | — | 上面三者的机器可读记录 |

插件 2.1.0 钉住的 Server 是 **9.7.2**（`Editor/Scripts/McpServerManager.cs` 的 `ServerVersion`）。
Server 二进制约 47 MB，不进 git/npm；缺它时：

```powershell
node tools/offline-package.mjs fetch --plugin-version 2.1.0 --rid win-x64
```

## 校验与刷新

```powershell
node tools/offline-package.mjs check --project <Unity工程> --cli-version (unity-mcp-cli --version)
node tools/offline-package.mjs fetch --plugin-version 2.1.0
```

安装到 Unity 工程（离线，写工程内 `file:` 依赖）见 `/unity-mcp-install` 技能。
