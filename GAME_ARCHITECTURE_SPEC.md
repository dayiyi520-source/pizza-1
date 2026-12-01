# 微信小游戏与 HTML5 Canvas 跨平台全局架构规范

> **重要说明**：本项目核心游戏逻辑必须能够无缝迁移至微信小游戏（WeChat Mini Game）环境运行。每次开发与代码审查前必须优先遵循本规范。

---

## 一、核心规范五条军规

### 1. 零 DOM 依赖渲染（Zero-DOM Rendering）
- **禁止项**：
  - 严禁使用任何 HTML 标签（如 `<div>`、`<button>`、`<input>`、`<dialog>`）构建游戏界面、HUD、弹窗或按钮。
  - 严禁使用 CSS 样式表或内联 CSS 实现游戏交互、滤镜（如 `backdrop-filter`）或动画。
- **实施准则**：
  - 整个游戏界面必须全部绘制在单一的 `<canvas>` 上。
  - 所有按钮点击、滑动条（Slider）、弹窗（Modal）、关卡网格、图鉴、排行榜表格、飘字提示、微动特效均由 `CanvasUI` 统一计算包围盒（Hit Test）并在 Canvas 上自绘。

### 2. 平台接口隔离（Adapter 模式）
- **禁止项**：
  - 游戏核心逻辑（Core / Scene / Entity）中严禁直接调用 `window` / `document` / `localStorage` / `new Audio()` / `fetch()`。
- **实施准则**：
  - 所有宿主交互必须通过 `PlatformAdapter.ts` 抽象接口进行（画布、触控/键盘、失焦自动暂停监听、持久化存储、剪贴板、合成音频与主循环驱动）。

### 3. 纯逻辑与渲染解耦（Pure Logic Decoupling）
- `GameCore.ts` 保持纯 TypeScript 编写，不依赖任何 DOM 或特定环境全局变量，暴露纯数据状态供 `GameRenderer.ts` 读取绘制。

### 4. 资源管理规范（Resource Management）
- 所有纹理与精灵图通过 `ResourceManager.ts` 使用离屏画布程序化烘焙，零外部图片加载延迟；音效采用 Web Audio 振荡器程序化合成。

### 5. 移动端竖屏优先（Portrait First & High-DPI Adaptation）
- 逻辑分辨率固定为 `375 × 667`，真实画布按 `devicePixelRatio` 缩放，触控热区均 $\ge 44\text{px}$ 逻辑像素。
