# v1 Schema 修订记录 — 2026-12-13(Phase 1)

依据 `CodingAgent/01_Data_Contract_v1_Decision_Baseline.md` 对草案 Schema 的合规性重建。
基线与草案冲突处一律以基线为准;唯一由维护者裁决的条目见 §1。

## 1. deviceFrame `screen` 必填(维护者裁决)

基线 §3 原文为"`kind: "deviceFrame"` **可**包含屏幕开口几何",但同包
fixture `asset-deviceframe-missing-screen.json` 将缺失 screen 列为非法,
`VALIDATION.md` 也要求校验孔径范围。经确认:**`screen` 在 `kind: "deviceFrame"`
时必填,其余 kind 禁止携带**。记录为对"可"字的解释性修正。

## 2. Schema 变更清单

### common.schema.json
- 新增共享 per-property defs(opacity/fontSize/lineHeight/letterSpacing/fit 等),
  full `style` 与 patch `stylePatch` 复用同一来源(S9,消除整份拷贝)。
- 新增 `patchRect`(部分 frame patch)、`shadowPatch`(不要求重述 `enabled`)。
- `style` 增加 if/then:`fit: "shrink"` ⇔ `minFontSize` 必须同时存在(D2);
  patch 内不做跨字段约束,由 Resolver 合并后校验。
- 新增 `elementOverride`(Partial Override,从 variant/set 的重复定义收拢):
  `frame` 为部分 patch、`shadow` patch 允许缺 `enabled`(D8 递归部分覆盖);
  `id`/`type`/`slotId`/`assetRef`/`screenSlot` 因 `additionalProperties:false`
  天然禁止(D8 身份字段);`null` 被类型约束拒绝。
- 新增 `background` 定义(D9):`own` 时 color/assetRef 二选一、`fit` 必须伴随
  `assetRef`;`set` 时禁止 color/assetRef/fit。
- 新增判别元素定义 `textElement/imageElement/captureElement/shapeElement/
  deviceFrameElement/elementUnion`:每类显式 required + forbidden(`additionalProperties:false`),
  支持 `extensions`(D12/S1/S2/S3)。
- 新增 `insertPosition`:按 D4 持久化形状 `{after}|{before}|{at:"front"|"back"}`,
  锚点为 logicalId,替换草案错误的 `{kind, targetId?}` 形状。

### design.schema.json
- `elements` 改用共享 `elementUnion`(修复分支缺 `additionalProperties:false`
  导致跨类型字段被放行的问题)。
- `background` 改用共享 `background`(补上草案缺失的 own+assetRef/fit 表达能力)。

### variant.schema.json
- `position` 重建为 `insertPosition`(D4;修复 fixture
  `variant-position-missing-target.json` 未被拒绝的问题)。
- `addedElements[].element` 只引用 text/image/shape 判别定义(D4);
  `overrides` 引用共享 `elementOverride`。

### asset.schema.json
- `screen`:`kind: "deviceFrame"` 必填,否则禁止(见 §1);定义收拢到 `$defs`。

### screenshot-set.schema.json
- 删除草案误加的 Set 顶层 `overrides`(基线 §3 的 Set 字段表为穷举;
  D8 仅承认 Variant `elementOverrides` 与 SetItem `overrides`)。
- SetItem `overrides` 改用共享 `elementOverride`;SetItem 增加 `extensions`。

### typography.schema.json / typography-overrides.schema.json
- `roles` 增加 `propertyNames: logicalId`(与 `style.fontRole` 的 logicalId
  约束对齐,角色 key 必须可被引用)。
- Override 的 `font.family` 增加 `minLength: 1`。

## 3. Ajv 注意事项

- strict 模式下 `strictRequired` 要求条件子句中的 `required` 在同一 schema
  对象内声明对应 `properties`,所有 if/then 均已按此书写。
- 工厂:`project-format/src/ajv.mjs`(Draft 2020-12、strict、allErrors、
  ajv-formats、按 `$id` 注册、无网络依赖)。修复了草案期的缺失 import 与
  失效目录路径,现从本目录(`docs/design/DataContract/v1/schemas`)加载。

## 4. 验证

- `npm run test:contract` → 10/10 strict 编译通过。
- `npm test` → Phase 1 测试:10 个 Schema 编译、8 个示例文档合法、
  47/47 权威反例被拒、36 个结构边界用例(14 合法 + 22 非法)全部通过。
