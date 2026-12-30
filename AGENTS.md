# AGENTS.md — `douyin-glass-shell` 协作与安全规范

本文件为 **Antigravity (`agy`)** 与 **Codex** 共同遵守的仓库开发规范。任何改动、PR 或自动生成代码均不得突破以下硬边界。

## 一、安全与合规硬边界（不可妥协）

1. **纯 CSS 皮肤（CSS-Only）**
   - `themes/<theme-id>/` 仅允许包含 `theme.json`、`style.css` 和 `assets/` 静态图片资源。
   - **严禁**加载、注入或执行任何第三方 JavaScript（含 `executeJavaScript`、远程脚本、内联事件处理器）。
   - `theme.json` 中的 `permissions` 字段必须始终为空数组 `[]`，校验器必须拒绝非空数组。

2. **Electron 安全基线**
   - 所有 `BrowserWindow`（含主窗口与皮肤控制面板）必须强制开启：
     - `contextIsolation: true`
     - `nodeIntegration: false`
     - `sandbox: true`
     - `webSecurity: true`
     - `allowRunningInsecureContent: false`
   - `src/preload/douyin.ts` 只能通过 `contextBridge.exposeInMainWorld` 暴露最小白名单 IPC 方法；**严禁**暴露 Node API、文件系统、或原始 `ipcRenderer` / `IpcRendererEvent`。
   - Windows 11 原生毛玻璃（`backgroundMaterial: 'mica'` / `'acrylic'`）必须保持 `transparent: false` + `backgroundColor: '#00000000'`，不得同时开启 `transparent: true`。

3. **不篡改业务与风控**
   - 严禁拦截或修改网络请求/API 响应（不使用 `webRequest` 改包）。
   - 严禁去水印、修改视频播放或账号登录逻辑。
   - 严禁实现任何自动化刷量、自动点赞、自动评论、爬虫抓取功能。
   - 本项目只做纯 UI 层 CSS 样式覆盖。

4. **防翻车一键回滚机制**
   - 必须始终保留 `Ctrl+Shift+R` 快捷键（窗口级 `before-input-event` + 聚焦态 `globalShortcut`），一键移除所有注入 CSS 并恢复 `default` 基准主题，且**不重载网页**。

5. **开源合规**
   - 保持非官方、开源 UI 美化定位，仅用于学习与界面样式定制。
   - 仓库内**严禁**提交抖音官方 Logo、品牌字体或任何有版权争议的静态媒体资源。

## 二、CSS 编写与变量规范

- **语义化选择器优先**：优先使用 `html`、`body`、`header`、`nav`、`aside`、`main`、`section`、`footer`、`[role="navigation"]`、`[role="dialog"]`、`[role="search"]`、`video`、`input`、`button`、`::-webkit-scrollbar` 等稳定语义化选择器；尽量避免依赖前端构建生成的随机 Hash 类名。
- **CSS 变量命名空间**：所有主题变量统一以 `--dy-skin-` 为前缀（如 `--dy-skin-bg-opacity`、`--dy-skin-blur`、`--dy-skin-radius`、`--dy-skin-accent`）。
- **无刷新热切换**：主题切换一律通过 `webContents.insertCSS` / `webContents.removeInsertedCSS` 完成，维护当前 `cssKey`，不调用 `reload()`。

## 三、agy 与 Codex 协作分工约定

| 角色 | 主要职责范围 | 典型目录 |
| :--- | :--- | :--- |
| **Antigravity (`agy`)** | Electron 主进程壳子、Mica/Acrylic 窗口生命周期、IPC 通信与安全边界、轻量皮肤面板与托盘交互、热切换体验与模板皮肤 | `src/main/`、`src/preload/`、`src/renderer/`、`themes/` |
| **Codex** | `src/validator/index.ts` 深度加固（升级为 PostCSS / css-tree AST 解析防绕过、本地 `assets/` MIME/体积校验、Hash 选择器 lint）、单元测试、Windows `electron-builder` 打包与 CI 工作流 | `src/validator/`、`tests/`、`.github/`、`package.json`（打包项） |

### 共享契约（变更前需同步双方）

- **`src/validator/index.ts`**（保持零 Electron 依赖，便于脱离 GUI 单测）：
  - `ThemeManifest`
  - `ValidationResult<T>`
  - `CssFilterResult`
  - `validateThemeManifest` / `validateAndFilterCss`
- **`src/main/ipc.ts`**：
  - `IPC_CHANNELS` 常量：
    - 皮肤与窗口：`themes:list`、`themes:apply`、`themes:reset`、`themes:changed`、`window:minimize`、`window:toggle-maximize`、`window:close`、`window:set-material`、`panel:toggle`
    - 自定义外观（仅限控制面板窗口 `panelWindow` 调用）：`appearance:get`、`appearance:update`、`appearance:pickImage`、`appearance:clearImage`、`appearance:reset`、`appearance:changed`
- **`src/main/appearance-store.ts`**：
  - 本地图片校验（后缀 + 15 MB 限制 + 文件头魔数检查）、拷贝至 `userData/custom-backgrounds/`、参数原子持久化至 `userData/user-appearance.json`
  - 严禁通过 `webRequest` 改包放行自定义协议；背景图通过主进程 `data:image/...;base64,...` 注入独立 CSS 层

## 四、验证命令

- 类型检查：`npm run typecheck`
- 编译构建：`npm run build`
- 离线冒烟测试（验证窗口创建 + `insertCSS` / `removeInsertedCSS` 热切换）：`npm run smoke`
- 本地启动调试：`npm run dev`
