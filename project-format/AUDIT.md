# Repository Audit — Data Contract v1

日期：2026-12-13 · 执行序列第 1 步（决策到代码映射）

## 现状

仓库当前**不存在**以下子系统（全仓库搜索确认）：

- JSON Schema（无任何 `*.schema.json`）
- 项目格式 TypeScript 类型（无 `.d.ts`）
- Project Validator / Resolver / 语义校验
- `.shotsuno` 文件包 loader 或文件系统抽象
- 测试 fixtures / 测试运行器（`package.json` 无 test script，无测试框架）

现有持久化是 **IndexedDB 内部格式**（app.js `saveState()`，`formatVersion: 4`，
内容为 deviceGroups/appMetadata/projectLanguages 等内存态序列化），与 Data
Contract v1 的文件包格式（manifest/design/variants/sets/strings/captures/assets）
完全不同。另有一个 `pendingNewProject` → `.shotsuno` 路径的 `save_project_file`
Tauri 命令，但写入的内容仍是 IndexedDB 格式的 JSON（见 app.js `writeProjectFileToDisk`）。

## D1–D15 / S1–S11 → 现状映射

| 决策 | 现有代码位置 | 现状 | v1 动作 |
|---|---|---|---|
| D1 基准设备 | 无（IndexedDB 无 Variant 概念；`state.deviceGroups` 按输出尺寸分组） | 缺失 | 新建 Variant/Resolver 子系统 |
| D2 Typography | 无（app.js `settings.text` 内联 font/size/weight，无 Role 概念） | 缺失 | 新建 Typography Schema + 优先级合并（Resolver 只合并，不解析字体） |
| D3 ID | IndexedDB 用 `project_` + timestamp 字符串 | 不符合 ULID | 新建 ULID pattern + 语义层全局唯一检查 |
| D4 插入 | 无 Variant → 无插入 | 缺失 | 新建 D4 确定性插入算法 + 单元测试 |
| D5 group | app.js `elements[]` 无 group 类型（元素为 text/graphic 类） | 无冲突 | Schema 不定义 group 即可 |
| D6 路径 | 文件写入走 Tauri dialog 绝对路径，无相对路径包结构 | 缺失 | 新建路径段规则 + fs-integrity |
| D7 Strings | `screenshot.text.headlines[lang]` 内联文案 | 缺失 | 新建 Strings 资源 + stringsRef |
| D8 Override | 无 Override 概念 | 缺失 | 新建 Partial Override Schema + 递归合并 |
| D9 背景 | `settings.background`（own 渐变/纯色/图）| 部分（own 语义近似；无 set/背景窗口） | 新建 own/set Schema + 联动校验 |
| D10 Device Registry | `deviceDimensions` 表（app.js:1310）+ 输出菜单 | 近似（key=iphone-di-large 等） | 引擎内置 Registry 常量 + 未知类别报错 |
| D11 版本 | IndexedDB `formatVersion: 4`（另一体系） | 需划清边界 | v1 只用 `manifest.formatVersion`；IndexedDB 版本不属本契约 |
| D12 扩展 | 无 | 缺失 | Schema additionalProperties:false + extensions 容器 |
| D13 商店 Metadata | `state.appMetadata`（IndexedDB 内） | 范围外 | 不入 v1 契约 |
| D14 order | 无 SetItem | 缺失 | 语义层 DUPLICATE_ORDER |
| D15 Locale Override | 无 | 缺失 | 新建 typography-overrides.json 规则 |

| Schema 决策 | 现状 | v1 动作 |
|---|---|---|
| S1 判别 union | 无 | Ajv oneOf + const |
| S2 style 未知字段 | 无 | additionalProperties:false |
| S3 zOrderNote/textBindings 清理 | 从未存在 | 不定义即可 |
| S4 路径段规则 | 无 | pattern + 语义层 |
| S5 Locale 大小写 | `state.projectLanguages` 用 'en'/'zh-Hans' 等 | 规范化 + 大小写冲突检查 |
| S6 literal.value string | 无 literal 元素 | Schema maxLength…（只允许 string） |
| S7 DUPLICATE_SLOT_ID | 无 slotId | 语义层 |
| S8 Ajv strict | 无 Ajv | npm devDependency + 工厂 |
| S9 $ref/生成 | 无 | 手写 Schema + `types/contract.d.ts`（无生成管线，人工同步并记录） |
| S10 示例项目 | 无 | 新建 fixtures/valid |
| S11 反例 | 无 | 新建 fixtures/invalid（~50） |

## 阻塞矛盾

**无阻塞项。** 两点实施层面备注（不改变决策）：

1. D11：现有 IndexedDB `formatVersion: 4` 与本契约 `manifest.formatVersion`
   是不同体系。v1 契约只约束文件包 manifest；IndexedDB 迁移不在本任务内。
2. S9：仓库无 Schema→TS 生成管线（无 TS 编译器）。按"where practical"条款，
   `types/contract.d.ts` 采用人工编写并在 README 记录同步责任，后续可引入
   `json-schema-to-typescript` 生成。

## 结论

D1–D15、S1–S11 全部为「新建」状态，无历史语义冲突，可直接实施。
