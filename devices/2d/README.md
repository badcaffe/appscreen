# Apple 设备 2D 外框（Surface）

来源：Apple Developer → Design Resources → [Product Bezels](https://developer.apple.com/design/resources/#product-bezels)（2026-12-15 获取）。

每个 PNG 与 `models/` 中同名 GLB 一一对应。屏幕区域在 PNG 中是透明的，可以直接把截图铺在下面再叠加外框。按要求每个型号只保留一款。

| 模型 | 2D 外框 | Apple 包内源文件 | 授权 |
| --- | --- | --- | --- |
| `ipad-pro-11inch.glb` | [ipad-pro-11inch.png](ipad-pro-11inch.png) | `Bezel-iPad-Pro-(M5).dmg` / `iPad Pro (M5) 11" - Silver - Portrait.png` | Apple Design Resources License |
| `ipad-pro-13inch.glb` | [ipad-pro-13inch.png](ipad-pro-13inch.png) | `Bezel-iPad-Pro-(M5).dmg` / `iPad Pro (M5) 13" - Silver - Landscape.png` | Apple Design Resources License |
| `iphone-12-pro.glb` | [iphone-12-pro.png](iphone-12-pro.png) | `Bezel-iPhone-12.dmg` / `iPhone 12 Pro - Silver - Portrait.png` | App Store Marketing Artwork License Agreement |
| `iphone-14.glb` | [iphone-14.png](iphone-14.png) | `Bezel-iPhone-14.dmg` / `iPhone 14 - Starlight - Portrait.png` | App Store Marketing Artwork License Agreement |
| `iphone-17-pro.glb` | [iphone-17-pro.png](iphone-17-pro.png) | `Bezel-iPhone-17.dmg` / `iPhone 17 Pro - Silver - Portrait.png` | Apple Design Resources License |
| `iphone-18-pro-max.glb` | [iphone-18-pro-max.png](iphone-18-pro-max.png) | `Bezel-iPhone-18.dmg` / `iPhone 18 Pro Max - Silver - Portrait.png` | Apple Design Resources License |
| `iphone-duo-120.glb` | [iphone-duo-120.png](iphone-duo-120.png) | `Bezel-iPhone-Duo.dmg` / `iPhone Duo - Star White - Inner Open Landscape.png` | Apple Design Resources License |
| `iphone-duo-closed.glb` | [iphone-duo-closed.png](iphone-duo-closed.png) | `Bezel-iPhone-Duo.dmg` / `iPhone Duo - Star White - Outer Closed Portrait.png` | Apple Design Resources License |
| `iphone-duo-open.glb` | [iphone-duo-open.png](iphone-duo-open.png) | `Bezel-iPhone-Duo.dmg` / `iPhone Duo - Star White - Inner Open Landscape.png` | Apple Design Resources License |
| `iphone-duo.glb` | [iphone-duo.png](iphone-duo.png) | `Bezel-iPhone-Duo.dmg` / `iPhone Duo - Star White - Inner Open Landscape.png` | Apple Design Resources License |
| `macbook-pro-16-2021.glb` | [macbook-pro-16-2021.png](macbook-pro-16-2021.png) | `Bezel-MacBook-Pro-5th-Gen.dmg` / `MacBook Pro 16" - 5th Gen - Silver.png` | App Store Marketing Artwork License Agreement |

## 选择说明

- 颜色固定为每款一款：iPad Pro / MacBook Pro 用银色，iPhone 14 用星光色，iPhone Duo 用 Star White；完整包里还有其他颜色。
- 方向：iPad 11" 取竖屏，iPad 13" 取横屏，iPhone 取竖屏，MacBook 取打开的正面，Duo 取折叠竖屏 / 展开横屏。
- Apple 的 iPhone Duo 包只提供折叠（`Outer Closed`）和完全展开（`Inner Open`），没有单独的 120° 展开图。因此 `iphone-duo-120` 暂用展开状态的内屏帧；同包另有 `Outer Open`（展开后从外侧看到的背板 + 外屏组合）可用作铰链/外观参考。
- iPhone 12 Pro、iPhone 14 和 MacBook Pro 16" 2021 这三个包已不在当前 Product Bezels 页面列出，但文件仍由 Apple CDN 提供，使用的是较旧的营销素材授权。当前页面的 iPad Pro (M5)、iPhone 17、iPhone 18、iPhone Duo 包使用 Apple Design Resources License。

`manifest.json` 记录了每个外框的原包下载地址、包内源文件、图片宽高、透明屏幕开口（`screenOpening`，单位是图片像素）和 SHA-256；`screenOpening` 是 PNG 透明区域的测量值，叠图时按它对齐即可。

授权原文见 [`licenses/`](licenses/)：当前包为 Apple Design Resources License，旧包为 App Store Marketing Artwork License Agreement。前者仅允许用于 Apple 平台 UI 的 mockup，禁止把素材直接内置到软件产品或再分发；旧包仅限配合 App Store 应用营销使用。若要把这些外框随截图生成器一起分发，请先核对条款。
