# Shots Uno · Data Contract v1 交付验收清单

## Repository audit
- [ ] 已检查现有 Schema、TypeScript、README、Loader、Validator、Resolver 和测试。
- [ ] 已输出 D1–D15 / S1–S11 到代码位置的映射。
- [ ] 已报告真正阻塞实现的矛盾；没有擅自更改决策。

## Contract and Schema
- [ ] `manifest.formatVersion` 是唯一项目格式版本字段。
- [ ] ULID pattern 和项目级全局唯一性检查已实现。
- [ ] Element 使用 discriminated union。
- [ ] 未知字段拒绝；扩展仅在 `extensions`。
- [ ] Partial Override Schema 支持部分嵌套覆盖。
- [ ] Ajv strict 模式通过，CI 与 runtime 配置一致。

## Resolver
- [ ] Base device 使用 Base Design，不需要 Variant。
- [ ] 其他 supported device class 必须有唯一 Variant。
- [ ] Partial Override 递归合并；数组整体替换。
- [ ] `null` 不表示删除。
- [ ] D4 插入算法有独立单元测试，覆盖 front/back/before/after、同锚点声明顺序和错误锚点。
- [ ] SetItem 不能新增、删除或重排元素。
- [ ] 合并结果按元素类型重新校验。

## Typography
- [ ] Role、Locale Override、element style 的优先级正确。
- [ ] v1 只接受 system font。
- [ ] 单位和范围校验完整。
- [ ] shrink、minFontSize、FONT_SIZE_UNRESOLVED、FONT_SIZE_RANGE_INVALID 有测试。
- [ ] Resolver 不做字体解析或文字测量。

## Project semantic validation
- [ ] 全局 ID 唯一性。
- [ ] 引用存在且类型正确。
- [ ] Device registry / baseDeviceClass / Variant 规则。
- [ ] Slot 绑定完整，Slot ID 不重复。
- [ ] SetItem order 唯一。
- [ ] Background own/set 联动规则。
- [ ] Strings 和 Capture Locale mismatch warnings。
- [ ] Typography Override locale 与目录一致。

## Filesystem integrity
- [ ] Capture/Asset path 基准正确。
- [ ] 路径穿越被拒绝。
- [ ] symlink 越界被拒绝。
- [ ] 大小写与 NFC/NFD 冲突有检测。
- [ ] 缺失文件、Hash mismatch、图片真实尺寸 mismatch 有测试。

## Fixtures and tests
- [ ] 完整合法示例项目通过 Project Validator。
- [ ] invalid fixtures 每个有 expected.json。
- [ ] 每个失败用例在正确层失败，错误码和 JSON path 符合预期。
- [ ] Resolver、Schema、semantic、post-resolution、filesystem 测试分别统计。

## Final report
- [ ] 修改文件清单。
- [ ] D1–D15 状态。
- [ ] S1–S11 状态。
- [ ] 全部测试的实际命令和结果。
- [ ] 未解决问题、已知限制和风险。
