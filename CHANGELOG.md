# 更新记录

## 2.2.1

- 代码块复制成功后，按钮原位显示对勾，2 秒后恢复。期间可以再次复制，计时从最后一次成功开始。读屏器仍会播报成功消息，复制失败时显示文字提示。
- 修复卸载代码控件后，未完成的剪贴板请求被拒绝时仍可能触发备用复制并抢走焦点的问题。

## 2.2.0

- 增加独立的 [`markdown-it-docu-press/export`](https://doc.chenjiabao.com/engine/export.html) 入口，支持 HTML、PDF、可编辑 Word 文档和 PNG 长图。同一文档复用一次 Markdown 渲染，按需加载各格式的后端、字体与图片转换模块。随包提供中英文示例及生成脚本。
- 支持自定义纸张、页边距和手动分页。PDF 和 Word 会处理标题跟随、表头重复、超高表格行和长代码块分页，避免文末表格引起空白尾页。
- HTML 内嵌样式、图片及必要的数学字体。Node 使用独立 Chromium 打印和截图，浏览器和 Tauri 可以注入原生适配器。图片由宿主提供，YAML 解析器随常规安装提供。
- 更新可定制的响应式明暗主题，去掉提示框、折叠块和引用块侧边的深色竖线。任务列表使用主题色勾选框，已完成的文字置灰并加删除线。
- 完整模式支持带图标的代码分组和文件名，悬停或聚焦时可复制代码。修复围栏参数解析和打包时丢失代码控件的问题。
- 修复流式更新时链接引用定义后缩进段落的解析，保留与全文渲染一致的上下文。

## 2.1.0

- 新增 [完整模式](https://doc.chenjiabao.com/engine/full.html)。从 `markdown-it-docu-press/full` 导入 `createFullMarkdown`，一次启用 DocuPress 的标题目录、行内标记、脚注、任务列表、图片增强、公式、PlantUML、Shiki、接口文档和 ECharts SVG 等 Markdown 扩展。`/full.css` 包含基础主题和 KaTeX 样式。
- `await md.renderPage(source)` 返回正文和目录，可在高亮前用 `transformTokens` 处理站内链接。每篇文档隔离插件状态。`await md.render(source)` 只返回正文。
- 完整模式的流复用轻量增量预览，`await stream.end()` 时执行一次全局渲染。主入口和原有同步 API 保持不变。代码高亮、接口示例高亮和图表后端按内容加载。
- 常规安装包含完整模式的可选依赖。完整模式使用 Node.js 22.12.0 或更高版本，轻量核心继续支持 Node.js 20.19.0。默认关闭原始 HTML。YAML 解析继续使用 `/frontmatter` 和 `yaml`。旧模板由 DocuPress 的 TypeScript 主题取代。
- 恢复 [DocuPress 官网](https://doc.chenjiabao.com)作为 npm 主页和 README 的首个入口。

## 2.0.0

将静态站点相关代码移出核心。新增流式增量更新、可选 DOM 更新器、组件和代码围栏注册、作用域主题、独立的插件入口以及 ESM / CommonJS 类型声明。

长段落、多层内置容器、原生表格、紧凑列表和普通代码围栏支持块内增量更新。原生链接引用稳定后可恢复增量解析。`deferHighlight` 可延迟代码高亮，`deferPlugins` 可在流结束时集中执行全局插件。DOM 更新器在全文回退时尽量保留未变化的节点和折叠状态。结束或释放后解除流对回调和正文的引用。

新增可选的 `markdown-it-docu-press/typewriter`，缓冲网络分片，按可见文字顺序逐字淡入。支持等待播放完成、立即显示全文和取消，适配浏览器减少动态效果设置。

新增 `markdown-it-docu-press/history`，只渲染应用指定的历史消息范围，缓存最近一个窗口的结果。

新增 `markdown-it-docu-press/editor`，可生成文档预览、标题大纲、原文标记范围和表格布局，也可提取摘要与图片地址。`/editor` 与 `/frontmatter` 均需额外安装 `yaml@^2.9.1`。

### 从 1.x 迁移

| 1.x | 2.0 |
| --- | --- |
| `new DocuPress(config)`、`getInstance`、`setConfig` | 用 `createMarkdown(options)` 创建独立实例，改变配置时创建新实例 |
| `await parseMd(text)` 或 1.1.1 的 `await parseMd(text, false, config)` | `md.render(text)` 同步返回正文 HTML。1.1.1 的 `parseMd(text, true, config)` 还会生成标题、页脚和目录，2.0 由应用或站点主题提供这些内容 |
| `parseYaml(text)` | 安装可选的 `yaml`，从 `markdown-it-docu-press/frontmatter` 导入 `parseYaml` |
| `render(filename)`、`renderTemplate(template)` | 由应用自行选择模板或使用原生组件，核心不读取文件 |
| 自定义容器的固定 class | `.dp-container[data-type]`、`.dp-container-title`，或用 `components` 替换整个结构 |
| API 文档和 ECharts | 通过 `setup` 注册 `/apidoc` 和 `/chart`。图表插件需要提供 `render` |
| 内置 Shiki、公式、目录、脚注、UML 等扩展 | 按需配置 `markdown.highlight`、`fences` 或兼容当前 markdown-it 的插件 |
| 默认自动链接、换行、排版和原始 HTML | 继承 markdown-it 默认值。按需显式开启 `linkify`、`breaks`、`typographer`，避免为不可信内容开启 `html` |

DocuPress 2.0 已集成此引擎。使用旧版站点模板的项目请参阅[站点迁移指南](https://doc.chenjiabao.com/guide/migration.html)。
