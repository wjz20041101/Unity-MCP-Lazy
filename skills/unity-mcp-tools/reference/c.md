# C# — 2 个命令

调用名 `mcp__Unity__<命令名>`；`[on]` = Unity 侧默认可见（可直接调），`[off]` = 默认隐藏 —— 用 `mcp__Unity__tool-set-enabled-state`（1.6.0 正式名 `tool-set-visibility`，等价）设为 visible 后，**从下一个步骤起可调用**（工具注册表在请求边界重建）。

- `csharp-exec` [on] — Compiles and runs C# in the Unity Editor: plain statements with the last expression as the result (own usings, local classes, await allow...
  - 参数: csharpCode, className?, methodName?, parameters?, isMethodBody?, usings?, include?, timeout?
  - 源码: `Editor/Scripts/API/Tool/Script.Execute.cs`
- `script-execute` [off] — DEPRECATED, use csharp-exec (the same tool under its new name).
  - 参数: csharpCode, className?, methodName?, parameters?, isMethodBody?, usings?, include?, timeout?
  - 源码: `Editor/Scripts/API/Tool/Script.Execute.cs`


