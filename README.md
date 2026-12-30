# douyin-glass-shell

> **开源与非官方声明**：本项目为**非官方、开源 UI 美化壳子**，仅用于学习与界面样式定制。仓库内不包含任何抖音官方 Logo 或有版权争议的静态素材。本项目不拦截/修改网络 API、不去水印、不修改播放与账号逻辑、不包含任何自动化功能。

基于 Electron + TypeScript 构建的 Windows 桌面端抖音网页壳子，主打 **Windows 11 原生 Mica / Acrylic 毛玻璃材质** 与 **纯 CSS 无刷新热切换皮肤引擎**。

## 核心特性

- **原生毛玻璃窗口**：无边框设计（`frame: false` + `titleBarStyle: 'hidden'` + `titleBarOverlay`），Windows 11 下默认启用 `backgroundMaterial: 'mica'`，并支持在控制面板切换 `mica` / `acrylic` / `none`。
- **毫秒级无刷新热切换**：采用三层独立 `webContents.insertCSS` / `webContents.removeInsertedCSS` 通道（主题层 + 背景图缓存层 + 外观变量微调层）并串行调度，切换皮肤或拖动滑块不重载页面、不打断正在播放的视频。
- **自定义本地背景图与实时外观微调**：通过主进程 `dialog.showOpenDialog` 选择 `png` / `jpg` / `jpeg` / `webp` / `gif` 图片，校验文件头魔数与体积（≤15 MB）后复制到 `app.getPath('userData')/custom-backgrounds/`，以安全 `data:` URL 注入；支持缩放模式（铺满 / 适应 / 居中）、遮罩浓度、毛玻璃模糊度（`0px`–`40px`）、卡片圆角（`0px`–`24px`）、强调色与窗口材质切换，并自动持久化到 `user-appearance.json`。
- **纯 CSS 安全模型**：`themes/` 下仅允许 `theme.json`、`style.css` 与 `assets/` 静态资源；内置校验器强制要求 `permissions: []`，拦截 `@import` 与远程 `url(...)` 引用。
- **防翻车一键回滚**：随时按下 `Ctrl+Shift+R` 立即清除所有注入 CSS 并恢复 `default` 基准主题。
- **严格 Electron 安全基线**：全窗口强制 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`。

## 目录结构

```text
douyin-glass-shell/
├── AGENTS.md                 # agy 与 Codex 共享协作与安全规范
├── README.md
├── LICENSE                   # MIT
├── package.json              # dev / build / smoke 与 electron-builder 配置
├── tsconfig.json
├── scripts/
│   └── copy-renderer.js      # 复制控制面板静态 HTML/CSS 至 dist/renderer/
├── src/
│   ├── main/
│   │   ├── appearance-store.ts # 自定义背景图安全导入与 user-appearance.json 持久化
│   │   ├── index.ts            # 无边框 Mica 窗口、托盘、快捷键、加载抖音网页
│   │   ├── ipc.ts              # 皮肤、窗口与自定义外观 IPC 通道
│   │   └── theme-manager.ts    # 三层 CSS 热切换（主题 / 背景图 / 外观微调）
│   ├── preload/
│   │   ├── douyin.ts           # 主窗口最小权限 contextBridge API
│   │   └── panel.ts            # 控制面板专用 contextBridge API（含 appearance:*）
│   ├── validator/
│   │   └── index.ts          # theme.json 与 CSS 安全校验（零 Electron 依赖）
│   └── renderer/
│       ├── index.html        # 极简皮肤控制面板
│       ├── panel.css
│       └── panel.ts
└── themes/
    ├── default/              # 空白基准主题（Ctrl+Shift+R 一键还原目标）
    └── win11-mica/           # Windows 11 暗色毛玻璃示例主题
```

## 快速启动

环境要求：Node.js 20+、Windows 10 / 11（其他平台可编译与运行离线校验，但无原生 Mica/Acrylic 材质）。

```bash
# 1. 安装依赖
npm install

# 2. 类型检查与构建
npm run typecheck
npm run build

# 3. 离线冒烟测试（验证 insertCSS / removeInsertedCSS）
npm run smoke

# 4. 启动应用（加载 https://www.douyin.com）
npm run dev
```

Windows 打包命令（预留 `electron-builder` 配置）：

```bash
npm run pack:win   # 生成未压缩目录 release/win-unpacked
npm run dist:win   # 生成 NSIS 安装包与 portable 可执行文件
```

## 快捷键说明

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl+Shift+R` | 一键恢复 `default` 主题并移除所有注入 CSS（不刷新页面） |
| `Ctrl+Shift+T` | 打开 / 隐藏皮肤控制面板（也可通过系统托盘菜单操作） |

## 皮肤贡献指南

在 `themes/` 下新建以小写字母/数字/`-`/`_` 命名的目录（与 `theme.json` 中的 `id` 一致），包含：

1. `theme.json`
2. `style.css`
3. `assets/`（可选，仅限静态图片）

示例 `theme.json`：

```json
{
  "id": "my-glass-theme",
  "name": "我的毛玻璃主题",
  "version": "1.0.0",
  "author": "your-name",
  "description": "纯 CSS 自定义样式示例。",
  "entryCss": "style.css",
  "variables": {
    "--dy-skin-bg-opacity": "0.65",
    "--dy-skin-blur": "16px",
    "--dy-skin-radius": "12px",
    "--dy-skin-accent": "#fe2c55"
  },
  "permissions": []
}
```

### 编写约束

- `permissions` 必须为 `[]`。
- 所有自定义 CSS 变量统一以 `--dy-skin-` 为前缀。
- 优先使用语义化 HTML / ARIA 选择器（`html`、`body`、`header`、`nav`、`aside`、`main`、`[role="dialog"]`、`video` 等），避免构建 Hash 类名。
- 禁止使用 `@import`、远程 `url(http...)`、`expression()`、`<script>` 等不安全规则。
- 请勿提交任何官方 Logo 或有版权争议的素材。

## 协作开发约定

协作分工与安全边界详见 [AGENTS.md](./AGENTS.md)。

## License

[MIT](./LICENSE)
