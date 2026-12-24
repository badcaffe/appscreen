# Shots Uno Project Format — Data Contract v1 Engine

`.deer` 项目格式(Data Contract v1)的校验/解析引擎。决策基线见
[docs/design/DataContract/CodingAgent/01_Data_Contract_v1_Decision_Baseline.md](../docs/design/DataContract/CodingAgent/01_Data_Contract_v1_Decision_Baseline.md),
Schema 修订记录见 [docs/design/DataContract/v1/REVISIONS.md](../docs/design/DataContract/v1/REVISIONS.md)。

## 结构

| 路径 | 职责 |
|---|---|
| `src/ajv.mjs` | Ajv 工厂(S8):Draft 2020-12、strict、allErrors、ajv-formats;Schema 从 `docs/design/DataContract/v1/schemas/` 按 `$id` 注册,无网络依赖 |
| `src/errors.mjs` | 稳定错误/警告码 + 诊断构造(只增不改) |
| `src/device-registry.mjs` | D10 引擎内置设备注册表(类别 + 原生截图尺寸) |
| `src/project-loader.mjs` | `.deer` 目录扫描与 JSON 解析;未知文件 → UNKNOWN_FILE(D12,豁免被引用图片与点文件) |
| `src/semantic.mjs` | 解析前语义层:全局 ULID 唯一、引用存在/类型、设备与 Variant 规则(D1/D10)、Slot 绑定、order 唯一(D14)、背景联动(D9)、Locale 规则(D15/S5)、兼容性警告 |
| `src/resolver.mjs` | Resolver(D4 插入、D8 Partial Override 递归合并、数组整体替换、null/身份字段禁止)+ 解析后校验(类型 Schema 重验、文案 key、fontRole、D2 字号约束)+ D2 Typography 优先级合并 |
| `src/filesystem.mjs` | 文件完整性:规范化路径解析、FILE_MISSING、大小写/NFC 冲突、realpath 符号链接越界、SHA-256、真实图片尺寸(PNG/JPEG)与 deviceFrame 孔径 |
| `src/validate-project.mjs` | 编排器:loader → schema → semantic → resolver/解析后 → filesystem,诊断带 `layer` 属性 |
| `scripts/build-example-project.mjs` | 重新生成权威示例项目(真实 PNG + 真实 SHA-256,确定性输出) |
| `scripts/generate-fixture-expectations.mjs` | 为 47 个 Schema 反例生成/刷新 `expected.json` 冻结快照 |
| `scripts/generate-engine-fixtures.mjs` | 生成 23 个引擎层反例(每个内嵌 expected 声明) |
| `test/` | Node 内置 test runner 的分层测试 |
| `types/contract.d.ts` | 与 Schema 手工同步的 TypeScript 契约类型(无 TS 编译器,同步责任记录在文件头) |

## 项目目录约定

- `manifest.json` — 项目根
- `Designs/<slug>-<ULID>/design.json` + `variant.<deviceClass>.json`(D1)
- `Captures/<slug>-<ULID>/capture.json` + 相对图片(D6)
- `Assets/<slug>-<ULID>/asset.json` + 相对图片
- `Typography/typography.json`
- `Localizations/<locale>/strings.json` + `typography-overrides.json`(D15)
- `ScreenshotSets/<slug>.json`

## 校验分层(§9)

Schema(结构)→ 语义(跨文件)→ Resolver(合并 + D4)→ 解析后(重验 + 字号)→ 文件系统(字节/路径)。
诊断对象:`{severity, code, layer, message, file, path, details}`。
注意:路径穿越由 Schema 的 `imageFile.pattern` 拒绝;文件系统层的越界指符号链接 `realpath` 逃逸。
`CAPTURE_ASPECT_MISMATCH` 需要 Variant/SetItem 合并后的 frame,因此在解析后阶段判定。

## 命令

```bash
npm test                                          # 全部分层测试(node --test)
node project-format/scripts/build-example-project.mjs            # 重建示例项目
node project-format/scripts/generate-fixture-expectations.mjs    # 刷新反例期望快照
node project-format/scripts/generate-engine-fixtures.mjs         # 重建引擎反例
npm run test:contract                             # 仅 Schema strict 编译检查
```

## 测试现状(2026-12-13)

157 个测试全部通过:Schema 层(10 个 strict 编译 + 18 个示例文档 + 47 反例 + 36 结构边界)、
语义层 34、Resolver 26、文件系统 12、端到端 28(示例全链路 + 冻结期望 + 23 引擎反例)。

## 应用集成(2026-12-13)

`.deer` 已从“IndexedDB 记录的单文件镜像”切换为**契约目录包**(原生格式):

- `contract-engine.js`(repo 根,由 `scripts/build-contract-engine.mjs` 生成)+ `vendor/ajv-bundle.js`
  + `contract-mapping.js` 以 classic script 接入 index.html;引擎纯逻辑通过 **fs 适配器**
  (`src/adapters/{node-fs,memory-fs,tauri-fs}.mjs`)在 Node 测试与 WKWebView 下共用同一实现。
- Rust 侧新增 `list_dir / path_is_file / path_kind / canonicalize_path / read_package_tree /
  list_package_tree / write_package_tree / remove_path / rename_path`(lib.rs,root 包含性检查,逐文件
  tmp+rename 原子写)。`write_package_tree` 与 `read_package_tree` 走 async + `spawn_blocking`,
  不在 Tauri 主线程做 base64/文件 IO;保存查 stale 文件只用 `list_package_tree` 列路径,不读内容。
- 保存链(app.js `writeProjectFileToDisk`):映射器序列化 → **校验门**(内存适配器跑完整
  validateProject,失败弹诊断面板且**拒绝写盘**)→ `write_package_tree` → 废弃 Captures/Assets 目录清理
  → `contractMap`(稳定 ULID)随记录持久化;legacy 单文件首次保存自动改名 `.legacy` 并原路径建包。
- 打开链(`openPackageAtPath`):`read_package_tree` → 全量校验 → `deserializePackage` 重建编辑态;
  校验失败拒开。File > Open 现在选**目录**。
- ULID 幂等:`contractMap`(IndexedDB 记录字段)跨保存稳定;图像内容变化即换新 Capture/Asset ULID
  (不可变规则);应用特有属性(渐变、popouts、3D、per-language layout)走 `extensions.deer`。

## 已知限制

- v1 仅支持 `font.source: "system"`(D2);不解析字体、不测量文字(Resolver 纯数据合并)。
- 图片尺寸探测支持 PNG/JPEG;其他格式跳过尺寸校验。
- macOS 卷大小写不敏感,磁盘上无法共存仅大小写不同的两个文件;目录级冲突检测用合成
  项目测试,声明路径 vs 磁盘拼写冲突(`PATH_CASE_COLLISION`)由规范化路径解析捕获。
- 渲染管线尚未消费 Resolver 输出(打开/保存走 extensions 还原);背景图沿袭 IndexedDB 行为不持久化。
- Finder 双击不路由目录包,请用 File > Open(legacy 单文件仍可双击打开,保存时自动转换)。
