## dsh-nai-imagegen v1.0.0

桌面端（Desktop DSH）1.0.0 正式版：新增**关于页与自动更新**、**零依赖前端模块化构建**、**桌面端工作室级前端体验**，并完成全量后端安全与稳定性加固。

### 关于页、检查更新与自动更新

- 导航栏新增「**关于**」页，发现新版本时自动亮起状态红点；支持一键检查更新、预览 Release Notes、实时进度条下载安装，以及安装完成后的重启生效提示条。
- 支持两种安装形态：
  1. **Git 克隆安装**：检测工作区干净状态后执行 `git fetch --tags` + `git merge --ff-only`，异常自动回滚。
  2. **ZIP 发布包安装**：通过代理/可选镜像下载，强制校验 `SHA256SUMS.txt` 并防 Zip Slip 路径穿越，原子替换代码同时完整保留 `config*.json`、`_in`、`_out`、`logs`、`assets/thumbs`、`assets/full` 等用户数据，失败自动回滚。
- 支持 24 小时后台自动检查（`autoCheckUpdate`）、可选自动静默应用（`autoApplyUpdate`）与镜像前缀（`updateMirror`），以及一键导出脱敏诊断报告（`GET /diagnostics`，不泄露任何 Key/Token）。

### 桌面端前端全面升级（零外部依赖）

- **模块化构建流水线**：前端拆分为 `src/client/` 目录，通过纯 Node 打包脚本 `scripts/build-client.mjs` 生成预构建 `client.js`（`npm run build:client` / `npm run check:client`），依然零 `node_modules` 依赖。
- **统一桌面端交互**：明暗主题一致的选择器弹窗、全局轻提示堆栈、`Ctrl+K` / `Cmd+K` 全局命令面板、大图库虚拟滚动网格。
- **Inpaint 局部重绘升级**：支持 `Ctrl+Z` / `Ctrl+Y` 撤销重做、`1× / 1.5× / 2×` 画布缩放、实时跟随鼠标的画笔圈预览。
- **宽屏桌面工作室**：宽屏下自动切换左侧图标导航栏（`≥1100px`）与出图/图库双栏 Split-Pane 布局（`≥920px`），窄侧边栏自动回退单栏。
- **高效创作工具**：Prompt Token 估算栏 + `Ctrl+↑/↓` 权重微调（`1.2::tag::`）、编辑前后拖拽对比滑块（Before/After）、本次会话时间线（含 Prompt Diff 与一键回退）、图库内联检视抽屉。

### 后端安全与稳定性加固

- 抽出公共原子文件持久化/文件锁（`lib/json-store.js`）与数值边界约束（`lib/num.js`）。
- 修复 `KeyPool.addKey` 更新同指纹条目后的 ID 索引、`buildPayload` 参数错误状态码透传、`ucPresetText`/`artistById` 隐式转 `0`、`<image_think>` 尺寸误解析、`png-meta.js` UTF-16LE 与截断 EXIF 处理、`importPresets` 结构校验、工具参数 `additionalProperties: false` 严格校验、`nai_read_image` 换行与非图校验等问题。

### 安装与升级

```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git
dsh plugin --profile desktop add "<克隆后的绝对路径>"
```

已有安装可直接在桌面端侧栏「关于」页一键检查并更新，或执行 `git pull --ff-only`。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.0.0.zip`：只有插件本体 + 安装说明，不含任何 token、画师串、作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **101 项离线测试**（`npm run verify`）与 `npm run check:client` 全过（涵盖前端构建同步、中英文键值 100% 对齐、更新器 ETag/304/SHA256/Zip Slip/端到端升级回滚、`GET /about` 与 `GET /diagnostics` 脱敏断言）。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
