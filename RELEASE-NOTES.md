## dsh-nai-imagegen v1.0.1

全面升级**标签库 / 角色库 / 画师库导入程序**：桌面端任意导入入口均支持自动识别 JSON 类型与一次多选批量导入。

### 统一智能识别与多选导入

- 新增 `POST /libraries/import` 与 `POST /artists/import`（导入体积上限提升至 32 MB），按 JSON 内容结构自动识别：
  1. **标签库（`kind: "tag"` 或 SillyTavern 世界书）**：自动导入「标签超市」并同步生成 `标签库9.5` / `常规模板5.25` / `扩展库5.4` / `SEX模板9.2` 参考库 JSONL 索引。
  2. **角色库（`kind: "character"`）**：自动导入「角色 DNA」，并同步写入 `同人库8.5` 供 `nai_resolve` 与参考库查询。
  3. **画师库（数组或包装对象）**：直接通过界面导入「画师串」索引（保留已有其他归档分组，同名分组原地更新），无需再手动跑命令行脚本。
- 桌面端「画师串」「角色 DNA」「标签超市」「参考库索引」导入按钮均支持 **一次多选多个 JSON 文件**（例如同时选中 `画师库.json`、`角色库.json`、`标签库.json`）。

### 标签超市与参考库增强

- **宽容键名规范化**：兼容 `背景：卧室`、`动作/姿势/性爱：...` 等全角冒号 `：` 与中点 `·` 混合分隔；对无分隔符的单段键（如 `精灵`、`汉服`）自动继承所属库名作为分类前缀；仍严格拦截空段、空值、重复 ID 与未审核占位符。
- **多子库顶部筛选条**：导入多库目录时可在「标签超市」顶部按子库一键切换与搜索；插入多行模板标签时自动剥离 `> 标题` 注释行，只写入干净的英文标签。
- **参考库重建索引兼容新格式**：`rebuildIndex`（`POST /index` / `nai_index`）可直接识别目录中的 `标签库.json`、`角色库.json` 与 SillyTavern 世界书，同时自动跳过顶层数组类超大 JSON 文件。
- **画师库解析增强**：支持 UTF-8 BOM、包装对象（`artists` / `entries` / `items` / `data`）及常见字段别名（`positive` / `prompt` / `uc` / `title` / `order`）。

### 安装与升级

```sh
git clone https://github.com/kalinkamineral/dsh-nai-imagegen.git
dsh plugin --profile desktop add "<克隆后的绝对路径>"
```

已有安装可直接在桌面端侧栏「关于」页一键检查并更新，或执行 `git pull --ff-only`。

### 分享版（附件）

- `dsh-nai-imagegen-friend-v1.0.1.zip`：只有插件本体 + 安装说明，不含任何 token、画师串、作品预览。
- `SHA256SUMS.txt`：发布包 SHA-256 校验文件，供自动更新器与手工核验使用。

### 验证

- **104 项离线测试**（`npm run verify`）与 `npm run check:client` 全过，中英文 i18n 键值 100% 对齐。
- 零外部运行时依赖，Node.js 22+
- 许可证：MIT
