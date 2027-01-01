<div align="center">

# Douyin Glass Shell

**非官方的抖音 Windows 桌面端 Electron 壳子 + 可热切换纯 CSS 皮肤引擎**

[![Built with Antigravity](https://img.shields.io/badge/Built%20with-Antigravity%20(agy)-6366F1?style=for-the-badge)](https://github.com/Latescent-Tan/douyin-glass-shell)
[![Powered by Gemini](https://img.shields.io/badge/Powered%20by-Gemini-4285F4?style=for-the-badge&logo=googlegemini&logoColor=white)](https://gemini.google.com/)
[![Co-developed with Codex](https://img.shields.io/badge/Co--developed%20with-Codex-10A37F?style=for-the-badge&logo=openai&logoColor=white)](https://openai.com/codex/)

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0078D4?style=flat-square&logo=windows&logoColor=white)](https://github.com/Latescent-Tan/douyin-glass-shell)
[![Electron](https://img.shields.io/badge/Electron-TypeScript-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)

> ⚠️ **免责声明**：本项目为非官方、开源的 UI 美化壳子，仅用于学习与界面样式定制。项目不修改抖音官方客户端二进制文件，不拦截网络 API，不包含任何去水印、自动化交互功能，亦不包含抖音官方 Logo 或受版权保护的静态资源。

</div>

---

## ✨ 核心特性

- **原生毛玻璃质感**：针对 Windows 11 适配原生 **Mica（云母）/ Acrylic（亚克力）** 窗口材质，支持无边框沉浸式外观与自定义材质切换。
- **自定义照片背景**：支持上传本地图片（`png` / `jpg` / `jpeg` / `webp` / `gif`）作为桌面端背景，自动持久化保存至本地应用数据目录，支持铺满（`cover`）/ 适应（`contain`）/ 居中（`center`）缩放模式。
- **毫秒级实时微调**：基于 Electron `insertCSS` / `removeInsertedCSS` 实现无刷新热更新，控制面板采用 50ms 节流滑动调节**背景不透明度（`0%`–`100%`）、毛玻璃模糊度（`0px`–`40px`）、卡片圆角（`0px`–`24px`）与主题强调色（拾色器 + 6 个快捷色点）**，不重载页面、不打断正在播放的视频。
- **纯 CSS 皮肤引擎（CSS-Only）**：皮肤与核心代码完全解耦，存放于 `themes/` 目录下，仅允许声明式 JSON 与纯 CSS，**严禁执行任意第三方 JavaScript**，安全可控。
- **一键防翻车还原**：随时按下 `Ctrl + Shift + R` 即可移除所有注入样式并切回 `default` 默认主题。

---

## ⌨️ 快捷键

| 快捷键 | 功能说明 |
| :--- | :--- |
| `Ctrl + Shift + T` | 打开 / 隐藏皮肤与自定义外观控制面板（也可点击系统托盘图标） |
| `Ctrl + Shift + R` | 一键移除所有注入 CSS 并恢复 `default` 默认主题（不重载网页） |

---

## 🚀 快速开始

### 环境要求

- Windows 10 / 11（推荐 Windows 11 以获得原生 Mica / Acrylic 效果）
- Node.js 18+

### 本地开发与运行

```bash
git clone https://github.com/Latescent-Tan/douyin-glass-shell.git
cd douyin-glass-shell
npm install
npm run dev
```

### 构建打包

```bash
npm run build
```

---

## 📁 项目结构

```text
douyin-glass-shell/
├── AGENTS.md                 # Antigravity (agy) 与 Codex 共同遵守的协作与安全规范
├── README.md                 # 项目说明文档
├── LICENSE                   # MIT 开源协议
├── package.json              # 依赖、脚本与 electron-builder 配置
├── src/
│   ├── main/                 # Electron 主进程（窗口、材质、IPC、皮肤管理器）
│   ├── preload/              # 最小权限安全预加载脚本
│   ├── validator/            # theme.json 与 CSS 安全校验器
│   └── renderer/             # 皮肤选择与自定义外观控制面板
└── themes/
    ├── default/              # 默认无修改主题（用于一键还原）
    ├── win11-mica/           # 官方皮肤（Windows 11 暗色毛玻璃）
    └── neon-glass/           # 官方皮肤（赛博霓虹暗黑毛玻璃）
```

---

## 🎨 官方内置皮肤

| 皮肤 ID | 名称 | 风格简介 |
| :--- | :--- | :--- |
| `default` | 默认主题 | 纯净无修改基准皮肤，作为 `Ctrl + Shift + R` 一键还原目标 |
| `win11-mica` | Windows 11 毛玻璃 | 暗色半透明磨砂玻璃与柔和圆角，透出原生 Mica 材质与用户自定义照片 |
| `neon-glass` | 赛博霓虹毛玻璃 | 暗黑磨砂玻璃搭配赛博青/霓虹粉双色发光边框与高对比度强调色 |

---

## 🛠️ 皮肤开发与贡献指南

欢迎向 `themes/` 目录提交 Pull Request 分享你的皮肤！每套皮肤只需包含以下文件：

```text
themes/your-theme-id/
├── theme.json       # 皮肤元数据与 CSS 变量定义
├── style.css        # 纯 CSS 样式覆盖（变量统一使用 --dy-skin- 前缀）
└── assets/          # 可选：本地背景图或图标（请确保无版权风险）
```

### `theme.json` 规范示例

```json
{
  "id": "win11-mica",
  "name": "Windows 11 毛玻璃",
  "version": "1.0.0",
  "author": "your-name",
  "description": "半透明毛玻璃背景与柔和圆角样式，纯 CSS 实现。",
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

### 皮肤安全与兼容规范

1. `permissions` 必须为空数组 `[]`，禁止任何形式的 JavaScript 执行。
2. 禁止在 `style.css` 中使用远程 `@import` 或外部 `url(http...)` 资源链接，仅允许引用当前皮肤 `assets/` 下的本地静态资源。
3. 优先使用语义化选择器（如 `[data-e2e="..."]` 与结构选择器），避免依赖易随前端更新失效的构建 Hash 类名。

---

## 🤝 协作开发

本项目采用 **Antigravity (`agy`) + Gemini + Codex** 协同开发。所有人类贡献者与 AI 编程助手在提交代码或 PR 前，请先阅读并严格遵守根目录下的 [`AGENTS.md`](./AGENTS.md)。

---

## 📄 License

本项目基于 [MIT License](./LICENSE) 开源 © [Latescent-Tan](https://github.com/Latescent-Tan)
