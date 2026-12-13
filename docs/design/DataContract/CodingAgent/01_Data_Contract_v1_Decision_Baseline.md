# Shots Uno · Data Contract v1 决策基线

状态：供 Coding Agent 执行的修订基线  
日期：2026-12-13  
适用范围：Shots Uno `.shotsuno` 项目格式及其 Schema、TypeScript 类型、Validator、Resolver、示例和测试。

## 1. 基本原则

1. Schema 表达已经确定的数据模型，不反向决定产品模型。
2. 一个 `.shotsuno` 项目对应一个 App；项目根目录就是 App 边界。
3. 本地项目是数据源；Git 是可选但原生友好的版本管理方式。
4. 持久化对象使用稳定 ID；派生 Export 与实际 Submitted 文件必须区分。
5. Schema、语义校验、Resolver、文件完整性检查职责分离。
6. 未知字段默认拒绝；扩展只能放入显式 `extensions` 命名空间。
7. 相同输入必须产生确定性的 Resolver 结果。
8. v1 尚未对外发布，本轮可重建草案，但不能留下新旧语义混杂。

## 2. 决策总表

| 编号 | 议题 | 决策 |
|---|---|---|
| D1 | 基准设备 | Design 必须声明 `baseDeviceClass`；该设备直接使用 Base Design，不需要 Variant。其他 supported device class 必须有且仅有一个 Variant，不允许静默回退。 |
| D2 | Typography | Typography Role 定义 font source/family/weight、fontSize、lineHeight、letterSpacing；文字元素引用 `fontRole`。v1 仅支持 system font。单位和范围见第 4 节。 |
| D3 | ID | Project、Capture、Asset、Design、Screenshot Set、SetItem、Strings 使用项目范围内全局唯一 ULID。元素 ID 和 slot ID 是独立逻辑命名空间。 |
| D4 | Variant 新增元素 | `addedElements` 每项必须含 position；锚点只允许 Base Design 元素；同一锚点按声明顺序；只新增 text/image/shape。确定性算法见第 5 节。 |
| D5 | group | v1 删除 group 类型及 children。 |
| D6 | 图片路径 | Capture/Asset 图片路径相对于各自 JSON 文件所在目录；路径段规则见第 6 节。 |
| D7 | Strings | Set 显式引用一个 Strings 资源；v1 不自动继承、不做回退链；Locale 不一致发 warning。 |
| D8 | Override | Variant 和 SetItem 共用 Partial Override Schema；递归合并对象、整体替换数组；禁止 null 和身份/引用字段；合并后按元素类型重验。 |
| D9 | 背景 | `own` 与 `set` 模式有互斥字段和 Set/SetItem 联动约束，见第 7 节。 |
| D10 | Device Registry | 设备类别由引擎内置注册表定义，未知类别报错。 |
| D11 | 版本字段 | 只保留 `manifest.formatVersion`；可选 `$schema` 仅供编辑器识别。 |
| D12 | 扩展和未知文件 | 文档扩展放 `extensions`；未知文件 warning；未知字段仍拒绝。 |
| D13 | 商店 Metadata | `metadata.json` / `app.json` 不纳入本版；商店文案另立契约。 |
| D14 | SetItem order | 整数；同一 Set 内唯一；重复报错。 |
| D15 | Typography Locale Override | 文件包含 `locale`；每个 Locale 仅一个覆盖文件；与所在目录不一致报错。 |

## 3. 基础对象与职责

### Capture
- 表示原始画面。
- 来源可为 simulator、device 或 import。
- 来源元数据可包含设备、OS、App build、Locale、capturedAt。
- Capture 是不可变对象；图片或来源元数据改变应创建新对象 ID。
- 图片路径相对于 `capture.json` 所在目录。

### Asset
- 表示可复用素材，例如 device frame 或 background。
- Asset 是不可变对象；内容改变应创建新对象 ID。
- 图片路径相对于 `asset.json` 所在目录。
- `kind: "deviceFrame"` 可包含屏幕开口几何；该几何以 Asset 原图像素为单位，并必须在声明的图片尺寸内。
- `kind: "background"` 用于 Screenshot Set 的共享背景。

### Design
- 一个 Design 是一张画布模板，不是一组截图。
- `design.json` 保存 Base Design。
- Device Variant 单独存文件，不嵌入 `design.json.variants`。
- Design 显式声明 `baseDeviceClass` 和 `supportedDeviceClasses`。
- Base device class 直接使用 Base Design；其他 supported class 必须有 Variant。
- 元素数组顺序就是 Z-Order；后面的元素绘制在前面的元素上。不使用独立 zIndex。
- 元素 `visible: false` 是一等属性。
- Design 声明 `background.source: "own" | "set"`。

### Screenshot Set / SetItem
- Screenshot Set 独立于 Localizations，支持同一 Locale 多个 Set（Default、CPP 等）。
- Set 包含稳定 ID、name、locale、deviceClass、purpose、stringsRef 和有序 SetItems。
- SetItem 有独立稳定 ID、整数 order、slotBindings 和局部 overrides。
- SetItem 不可新增、删除或重排 Design 元素。
- Set 的共享背景窗口 `backgroundWindow` 显式保存，坐标相对于共享背景源图归一化到 0–1。
- 插入 SetItem 不应自动移动其他窗口。

### Strings
- Set 通过 `stringsRef` 显式引用单个文案资源。
- v1 不做 Locale 自动回退或继承。
- 缺失 key 必须在解析后校验或导出前检查。
- Set Locale 与 Strings Locale 不一致时 warning，不直接报错。

### Typography
- 项目级 Typography Role 与 Locale Typography Override 分离。
- Design 元素只引用 `fontRole`。
- Locale Override 只覆盖已存在角色，不隐式创建新角色。
- Resolver 合并角色声明；Build Render Inputs 才解析实际字体文件/系统字体身份及环境信息。

## 4. Typography 参数和字号规则（D2）

Typography Role 包含：
- `font.source`
- `font.family`
- `font.weight`
- `fontSize`
- `lineHeight`
- `letterSpacing`

v1 只允许 `font.source: "system"`。`bundled` 字体推迟至 v1.1。

| 属性 | 单位 | 范围 |
|---|---|---|
| `fontSize` | 参考画布单位 | `(0, 1024]` |
| `lineHeight` | 字号倍数 | `[0.5, 3]` |
| `letterSpacing` | em（字号倍数） | `[-0.2, 1]` |
| `weight` | 整数 | `[1, 1000]` |

元素可通过 `style.fontSize` 覆盖角色字号，使用同一参考单位和范围。排版参数优先级从低到高：

1. 项目 Typography Role；
2. Locale Typography Override；
3. 元素级 style（在 Variant 和 SetItem 合并完成后）。

Resolver 不做字体解析、文字测量或最终字号计算。

`overflow: "shrink"` 时：
- `minFontSize` 必填；
- 起始字号优先取元素 `style.fontSize`，否则取最终 Typography Role 的 `fontSize`；
- `minFontSize` 使用参考画布单位，必须大于 0，且不大于有效起始字号；
- 起始字号小于 `minFontSize` 报 `FONT_SIZE_RANGE_INVALID`；
- 无法解析起始字号报 `FONT_SIZE_UNRESOLVED`；
- `minFontSize` 在非 shrink 模式下无效，应拒绝；
- 删除重复的 `maxFontSize`。

系统字体实际字形和解析结果可能随 macOS 版本变化。v1 不承诺跨系统逐像素一致。系统字体请求的 family + weight 进入 Render Inputs；解析出的 PostScript Name、macOS 版本等进入 Render Environment。

## 5. ID 与 Variant 插入规则（D3、D4）

### 持久化对象 ID
- ULID：26 位大写 Crockford Base32。
- Pattern：`^[0-7][0-9A-HJKMNP-TV-Z]{25}$`。
- 全局唯一性由项目级语义校验保证。
- `refId` 不需要 `refType`；引用类型错配报 `REFERENCE_TYPE_MISMATCH`。

### 元素和 Slot ID
- 逻辑 ID pattern：`^[a-z][a-z0-9_]{1,63}$`。
- 只要求在最终解析出的 Design 内唯一。
- Variant 新增元素 ID 不得与 Base Design 元素冲突。
- SetItem Override 目标必须存在于解析后的 Design。

### Variant addedElements
每项结构为 `{ "element": ..., "position": ... }`。position 必须是以下之一：
- `{ "after": "base_element_id" }`
- `{ "before": "base_element_id" }`
- `{ "at": "front" }`
- `{ "at": "back" }`

锚点只能是当前 Design 的 Base Design 元素。不能引用新增元素、其他 Variant 元素或不存在的元素。

确定性排序：
1. Base Design 元素顺序保持不变。
2. `front` 组放在所有 Base 元素之前。
3. 每个 Base 元素的 `after` 组紧跟该元素。
4. 每个 Base 元素的 `before` 组紧邻该元素之前。
5. 同一对相邻 Base 元素之间，前一个元素的 `after` 组先于后一个元素的 `before` 组。
6. `back` 组放在所有 Base 元素之后。
7. 同一锚点、同一位置的新增元素按 `addedElements` 声明顺序排列。

只允许新增 `text`、`image`、`shape`；不允许新增 `capture` 或 `deviceFrame`。SetItem 不能新增、删除或重排元素。

锚点错误统一报 `ELEMENT_INSERT_TARGET_NOT_FOUND`，details.reason 区分不存在、非 Base 元素、非当前 Design 元素。

## 6. Override、路径和 Locale（D6–D8、D15）

### Override
- Variant `elementOverrides` 与 SetItem `overrides` 共用 Partial Override Schema。
- 嵌套对象字段允许部分覆盖。
- 禁止 `null`，不赋予删除语义。
- 禁止覆盖 `id`、`type`、`slotId`、`assetRef`、`screenSlot`。
- `content` patch 不得改变 `kind`。
- 对象递归合并；数组整体替换。
- 可选视觉属性用显式关闭形式，例如 `shadow.enabled: false`。
- SetItem 只修改已有元素属性；隐藏用 `visible: false`。
- 合并后按元素 type Schema 重新校验；失败报 `OVERRIDE_RESULT_INVALID`。

### 图片路径
- Capture `image.path` 相对于 `capture.json` 所在目录。
- Asset `image.path` 相对于 `asset.json` 所在目录。
- 路径段仅允许 `[A-Za-z0-9._-]+`。
- 禁止空段、`.`、`..`、前导或尾随 `/`、反斜杠。
- 完整性检查还要处理大小写、NFC/NFD、符号链接和 `realpath` 越界。

### Locale
- Locale 使用规范 BCP 47 大小写，例如 `en-US`、`zh-Hans`。
- 语义层拒绝仅大小写不同的重复目录/Locale。
- Set 与 Strings Locale 不同只 warning：`STRINGS_LOCALE_MISMATCH`。
- `typography-overrides.json` 必须含 `locale`；每个 Locale 只能有一个覆盖文件；文件 Locale 与所在目录不一致时报错。

## 7. Background 规则（D9）

### `background.source: "own"`
- `color` 与 `assetRef` 必须二选一。
- `fit` 只能与 `assetRef` 同时出现。
- SetItem 不应提供 `backgroundWindow`。

### `background.source: "set"`
- Design 不允许 `color`、`assetRef`、`fit`。
- 所属 Set 必须有 `setBackground`。
- 每个相关 SetItem 必须显式提供 `backgroundWindow`。
- 不允许隐式默认窗口。

### 联动
- `setBackground.assetRef` 必须引用 `kind: "background"` 的 Asset。
- Set 有 setBackground，但某 Item 的 Design 使用 own 时发 warning；该 Item 不使用窗口。
- `backgroundWindow` 相对于背景源图归一化到 0–1；范围检查容差 `1e-9`。
- 共享背景图 Hash 和窗口参数进入对应截图的 inputHash。

## 8. Schema 和模型修订（S1–S11）

| 编号 | 要求 |
|---|---|
| S1 | 元素使用按 `type` 判别的 `oneOf` + `const`；每种类型明确 required 和 forbidden fields。 |
| S2 | `style` 拒绝未知字段；扩展放入 `extensions`。 |
| S3 | 删除 `zOrderNote`、`Design.textBindings`、重复 `content.assetRef`；image/deviceFrame 使用 `assetRef`，capture 使用 `slotId`。 |
| S4 | 严格路径段规则；对象目录内文件名由应用生成，显示名称放 `name`。 |
| S5 | Locale 规范大小写；语义层拒绝大小写不同的重复。 |
| S6 | literal.value 只允许字符串；textBinding 必须有 key。 |
| S7 | 重复 Slot ID 在语义层报 `DUPLICATE_SLOT_ID`。 |
| S8 | Ajv strict；配置 `allowUnionTypes`；需要时注册 `ajv-formats`；构建时 standalone 预编译；CI/runtime 使用同一配置。 |
| S9 | 公共定义使用 `$ref`；Schema、TypeScript 类型和契约文档尽可能从同一来源生成。 |
| S10 | 重建完整合法示例项目：真实目录、iPhone/iPad Variant、zh-Hans Set、完整 Strings、真实文件 Hash。 |
| S11 | 约 50 个反例固化到 `invalid/`；每个含 `expected.json`，声明错误码和 JSON 路径。 |

其他明确规则：
- 未知普通文件只 warning。
- 未知字段拒绝，除非位于明确的 `extensions` 对象。
- `manifest.formatVersion` 不兼容时拒绝写入，不自动降级。
- `metadata.json` / `app.json` 不属于本版契约。
- Device class 来自引擎内置 Registry；未知类别报错。

## 9. 校验职责和错误码

### 校验层次
1. Schema：单个文件的结构、类型、枚举、格式、required/forbidden fields。
2. 解析前语义：全局 ID 唯一；引用存在且类型正确；设备类别和 Variant 规则；Slot 绑定；SetItem order 唯一；背景联动；重复 Slot ID；声明的 DeviceFrame 孔径范围；Locale 与 Capture 兼容性。
3. Resolver：Override 目标存在；新增元素 ID 冲突；插入锚点存在且属于 Base Design；确定性插入；执行合并和禁止字段规则。
4. 解析后：合并元素重新按 type Schema 校验；资源引用、文案 key、fontRole、字号约束。
5. 文件完整性：文件存在、SHA-256、真实图片尺寸、realpath、大小写、NFC/NFD、符号链接。

Project Validator 对每个 SetItem 调用 Resolver。Resolver 不重复实现解析前的项目级引用检查。

### 错误码
新增错误：
- `ELEMENT_INSERT_TARGET_NOT_FOUND`
- `DUPLICATE_SLOT_ID`
- `DUPLICATE_ORDER`
- `BASE_DEVICE_CLASS_INVALID`
- `UNKNOWN_DEVICE_CLASS`
- `BACKGROUND_SOURCE_MISMATCH`
- `OVERRIDE_RESULT_INVALID`
- `FONT_SIZE_UNRESOLVED`
- `FONT_SIZE_RANGE_INVALID`
- `REFERENCE_TYPE_MISMATCH`
- `TYPOGRAPHY_LOCALE_MISMATCH`

警告：
- `STRINGS_LOCALE_MISMATCH`
- `CAPTURE_LOCALE_MISMATCH`
- `CAPTURE_ASPECT_MISMATCH`
- `CAPTURE_DEVICE_MISMATCH`

已发布错误码保持稳定，只增不改。每个错误码必须有确定触发条件、稳定 JSON path 和测试覆盖。

## 10. 交付验收

Coding Agent 必须实际完成并报告：
1. Repository audit 和决策到代码映射。
2. 修改/新增/删除文件清单。
3. D1–D15、S1–S11 逐项状态。
4. Ajv strict 编译和 Schema 验证结果。
5. 完整示例项目的项目级验证结果。
6. invalid fixtures 总数、通过数、失败数。
7. Resolver 测试结果，特别是 Partial Override 和 D4 插入顺序。
8. 文件完整性测试结果，包括路径穿越、符号链接、Hash、缺失文件和真实图片尺寸。
9. TypeScript 类型与 Schema 一致性结果。
10. 运行测试的精确命令、未解决问题和已知限制。

不得把 Ajv Schema 通过等同于整个项目通过；不得虚构测试结果；不得声称跨 macOS 系统逐像素复现。
