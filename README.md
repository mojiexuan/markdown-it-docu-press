# markdown-it-docu-press

[DocuPress 官方文档](https://doc.chenjiabao.com) · [快速开始](#快速开始) · [完整模式](#完整模式) · [导出文档](#导出文档) · [流式更新](#流式更新)

markdown-it-docu-press 2.2.1 是面向浏览器、服务端和 AI 对话的 TypeScript Markdown 渲染库。基于 markdown-it，独立于 DOM、前端框架和模板引擎。两种渲染模式和导出模块可在同一项目中使用。

- **轻量核心** `createMarkdown()` 同步输出 HTML 或 Token，适合 AI 逐字显示、编辑器预览和聊天记录。
- **完整模式** `await createFullMarkdown()` 直接使用 DocuPress 的写作扩展，适合技术文章和包含公式、代码、图表的回复。

| 需要的功能 | 使用方式 |
| --- | --- |
| 标题、列表、表格、删除线、代码块、五种提示与折叠容器 | 直接使用 `createMarkdown()` |
| 增量渲染、自定义组件、代码围栏 | 使用 `md.createStream()`、`components` 和 `fences` |
| 逐字淡入、DOM 更新、聊天记录、默认样式 | 按需导入 `/typewriter`、`/dom`、`/history` 和 `/theme.css` |
| 接口文档、图表、YAML、编辑器预览 | 使用[可选入口](#可选入口)。图表需要渲染回调，常规安装包含 `yaml` |
| 数学公式、任务列表、脚注、Emoji、目录、PlantUML、代码高亮、ECharts 和接口文档 | 使用 `/full`。也可以只给轻量核心[注册指定插件](#扩展语法) |
| PDF、HTML、Word、PNG 长图 | 从 [`/export`](#导出文档) 导入 `createExporter` |

**从 1.x 升级**时，使用 `/full` 恢复原有 Markdown 扩展、单换行、网址识别和排版替换。生成正文用 `await md.render(text)`，同时获取目录用 `await md.renderPage(text)`。原始 HTML 默认关闭。站点外壳和导航交给 DocuPress 的 TypeScript 主题处理。

## 快速开始

在应用目录中安装渲染引擎。

```sh
npm install markdown-it-docu-press@^2.2.1
```

包内包含 ES 模块、CommonJS 和 TypeScript 类型声明。轻量核心支持 Node.js 20.19.0 及以上，完整模式请使用 Node.js 22.12.0 或更高版本。常规安装包含两套模式。只导入主入口时，浏览器包不会引入完整模式依赖。仅需核心的独立项目可用 npm 的 `--omit=optional` 节省安装空间，该选项也会跳过项目中其他包的可选依赖。

用 `createMarkdown` 创建一个实例，即可同步渲染整篇文档或行内文本。

```ts
import { createMarkdown } from "markdown-it-docu-press";

const md = createMarkdown();
md.render("# Hello");              // "<h1>Hello</h1>\n"
md.renderInline("**Hello**");      // "<strong>Hello</strong>"
const tokens = md.parse("# Hello");
md.renderTokens(tokens);           // "<h1>Hello</h1>\n"
```

也支持 `const { createMarkdown } = require("markdown-it-docu-press")`。每个实例独立配置，可以跨消息复用。直接使用 Token 树的应用可自行映射原生组件。需要共享解析和渲染环境时，把同一个新建的 `env` 分别传给 `parse(source, env)` 和 `renderTokens(tokens, env)`。

## 完整模式

用下面的代码替换 Vite TypeScript 项目的 `src/main.ts`。在 Node.js 中使用时，省略 CSS 导入和 DOM 操作即可。

```ts
import { createFullMarkdown } from "markdown-it-docu-press/full";
import { mountCodeBlocks } from "markdown-it-docu-press/dom";
import "markdown-it-docu-press/full.css";

const md = await createFullMarkdown();
const source = "## 示例\n\n- [x] 完成推导\n\n$E = mc^2$\n\n~~~ts [constants.ts] icon=ts\nconst c = 299792458;\n~~~";
const { content, outline } = await md.renderPage(source);
const app = document.getElementById("app")!;
app.classList.add("dp-markdown");
app.innerHTML = outline + content;
const dispose = mountCodeBlocks(app);
// 替换文章或卸载组件前调用 dispose()。
```

代码围栏支持 `ts [文件名] icon=ts`。将多个围栏放进 `::: code-group`，即可用方括号设置标签名，用 `file=src/main.ts` 单独设置文件名。可参考[带图标的代码组](https://doc.chenjiabao.com/writing/code.html#groups)和[前端接入](https://doc.chenjiabao.com/engine/frontend.html)。`codeBlocks: false` 关闭代码装饰，`language: "en"` 使用英文提示和接口文档标签。

DocuPress 自动启用代码复制和分组切换。复制成功后按钮原位显示对勾，2 秒后恢复。期间可再次点击复制并重新计时。

独立项目在 HTML 写入后调用 `mountCodeBlocks`，流式场景等 `await stream.end()` 和最终内容上屏后再挂载。固定的静态页面也可在入口中使用 `import "markdown-it-docu-press/code-controls.js"` 自动挂载。未执行脚本时，读者仍可看到全部示例。

`full.css` 已包含基础主题、KaTeX 样式和字体引用。`md.renderInline(text)` 同步返回行内 HTML。`renderPage(source, { transformTokens(tokens) { … } })` 可在高亮前改写链接等 Token。每篇文档独立初始化插件，避免并发时目录和脚注互相影响。支持 `components`、`classes`、`setup` 和 `fences`，自定义围栏优先。可通过 `shiki: false` 关闭默认围栏高亮。

完整模式还支持图片说明、尺寸与懒加载、定义列表、缩写、上下标、注音、剧透、引用提示、自定义属性和标题锚点。代码围栏、图表和接口示例会按实际内容加载 Shiki、ECharts 和 Highlight.js。使用支持代码分割的打包工具可保留按需加载。加载 PlantUML 图片会将编码后的图表内容发送给图表服务，请避免用于敏感数据。

### 完整模式的 AI 回复

```ts
import { createFullMarkdown } from "markdown-it-docu-press/full";
import { createDomSink } from "markdown-it-docu-press/dom";
import "markdown-it-docu-press/full.css";

const md = await createFullMarkdown();
const app = document.getElementById("app")!;
app.classList.add("dp-markdown");
const stream = md.createStream({ onUpdate: createDomSink(app) });
try {
  stream.push("## 面积\n\n圆的面积是 ");
  stream.flush();
  await stream.end("$S = \\pi r^2$。");
} finally {
  stream.dispose();
}
```

`push` 和 `flush` 使用轻量增量预览，支持 `debounceMs` 和 `maxWaitMs`。`await stream.end()` 对全文执行一次完整渲染，目录、脚注、公式等可能改写前文。中途调用 `dispose()` 可以取消最终更新。预览不执行自定义渲染器、原始 HTML 或插件。示例使用可信文本，对外部输入应检查 URL 并净化输出。逐字淡入和历史消息窗口使用下文的同步轻量核心。

## 导出文档

在[官网导出指南](https://doc.chenjiabao.com/engine/export.html)查看四种格式的样例。也可以将 [export.mjs](https://github.com/mojiexuan/markdown-it-docu-press/blob/main/examples/export.mjs) 与 [guide.md](https://github.com/mojiexuan/markdown-it-docu-press/blob/main/examples/guide.md) 放到项目的同一空目录，进入该目录运行 `node export.mjs`。安装包的 `examples/` 目录也包含这两个文件和英文版 `guide.en.md`。将英文版另存为 `guide.md` 即可导出英文示例。

在 Node.js 22.12 及以上版本使用 `markdown-it-docu-press/export`。常规安装包含导出库，Chromium 浏览器需要单独准备。已安装 Edge 或 Chrome 时可直接尝试导出，也可以运行 `npx playwright-core install chromium`，或通过 `executablePath` 指定浏览器路径。

```ts
import { writeFile } from "node:fs/promises";
import { createExporter } from "markdown-it-docu-press/export";

const exporter = createExporter({
  page: { width: 210, height: 297, margin: 18 },
  width: 896, scale: 2,
});
const note = exporter.parse("# 观察记录\n\n$E=mc^2$\n\n<!-- pagebreak -->\n\n## 附录\n\n正文");
await writeFile("note.html", await note.toHTML());
await writeFile("note.pdf", await note.toPDF());
await writeFile("note.docx", await note.toDOCX());
await writeFile("note.png", await note.toPNG());
```

`parse` 创建文档对象，首次导出才解析正文。同一对象的四个方法共享一次 Markdown 渲染和图片解析，可以只调用需要的方法。HTML 返回字符串，其他格式返回 `Uint8Array`。修改正文后重新调用 `parse`。

默认使用完整模式。通过 `full` 传入完整模式选项，或用 `engine` 传入已有的 `createMarkdown()` 或 `await createFullMarkdown()` 实例，沿用预览的语法和插件。文档标题优先使用 `title`，其次取 YAML 标题、首个一级标题。设置 `frontmatter: false` 可将开头的 YAML 当作正文。

| 格式 | 排版与依赖 |
| --- | --- |
| HTML | 独立页面内嵌主题和图片。含公式时才嵌入 KaTeX 字体。可用 `theme: "dark"`、`contentWidth`、`css` 调整外观。 |
| PDF | Node 按需启动独立的 Chromium 打印同一份 HTML，等待图片和字体就绪，保留背景、可选文字和标题大纲。 |
| Word | 按需加载 `docx`，生成可编辑的标题、段落、列表、表格和公式。无法转换的公式保留 TeX 文本。Node 导出含 SVG、ECharts、WebP 或 AVIF 的 Word 文档需另装 `sharp`，浏览器使用 Canvas。 |
| PNG 长图 | 以 `width` 指定屏幕宽度，`scale` 指定倍率，默认 896 CSS 像素和 2 倍。超长内容分段截图并拼接。超过 1.28 亿像素或高度 512000 像素时请调低倍率或拆分文档。 |

### 分页与图片

PDF 和 Word 默认使用 A4 纵向纸，四边各留 18 毫米。将 `page.width` 和 `page.height` 交换即可横向排版。标题尽量随下段显示，表头跨页重复，普通表格行保持完整，超高行和长代码块允许跨页。需要另起一页时，在两个段落之间单独写一行 `<!-- pagebreak -->`，上下各留一个空行。文档首尾和重复标记不会产生额外空页。屏幕 HTML 和 PNG 保持连续。

四种格式共享 `fontFamily`、`fontSize` 和 `lineHeight`。Word 使用浅色文档样式，由阅读器按本机字体重新排版，自定义 CSS、复杂图表和换页位置可能与 PDF 有差异。排版固定的交付文件建议使用 PDF。

导出器不会自行读取本地路径或下载远程图片。宿主可将授权资源映射到渲染后的地址，返回图片数据 URI 或带 MIME 类型的字节数组。

```ts
import { readFile } from "node:fs/promises";

const image = await readFile("assets/plan.png");
const withImages = createExporter({
  resolveImage: src => src === "assets/plan.png"
    ? { data: image, mime: "image/png" }
    : undefined,
});
const html = await withImages.parse("![平面图](assets/plan.png)").toHTML();
```

缺图默认报错。设置 `missingImage: "alt"` 可保留替代文字。仅向 `css`、插件和原始 HTML 选项传入可信内容。

### 浏览器和 Tauri

浏览器和 WebView 可直接生成 HTML、DOCX。若要在宿主中打印或截图，提供 `adapter.renderPDF(html, options)`、`adapter.renderPNG(html, options)`，分别返回 `Promise<Uint8Array>`。适配器收到完整 HTML、纸张、宽度、倍率和超时设置。浏览器构建会排除 Playwright 和 Node 拼图模块，主渲染入口不引入导出代码。

## 扩展语法

如果只想给轻量核心添加任务列表和数学公式，在 Vite 的 TypeScript 项目中安装这两个插件。`katex` 提供公式所需的样式和字体。使用 `/full` 时可以跳过这一步。

```sh
npm install markdown-it-docu-press@2 @mdit/plugin-tasklist @mdit/plugin-katex katex
```

保留页面里的 `<div id="app"></div>`，将下面的代码放入 `src/main.ts`。

```ts
import { createMarkdown } from "markdown-it-docu-press";
import { tasklist } from "@mdit/plugin-tasklist";
import { katex } from "@mdit/plugin-katex";
import "katex/dist/katex.min.css";

const md = createMarkdown({
  setup(parser) {
    parser.use(tasklist).use(katex);
  },
});

const source = "- [x] 完成推导\n\n$E = mc^2$";
document.getElementById("app")!.innerHTML = md.render(source);
```

页面会显示勾选框和排版后的公式。去掉 `setup` 后，`[x]` 和 `$E = mc^2$` 会保留为文字。注册插件后，流式更新默认仍有防抖，但每次会解析全文。允许在回复结束时再显示公式和勾选框时，可用 `md.createStream({ deferPlugins: true })` 先增量显示正文。

## 流式更新

每条回复新建一个流，`push` 只传新增的字符串。下例使用可选的原生 DOM 更新器，把渲染结果写到 `<article id="reply" class="dp-markdown"></article>`。

```ts
import { createMarkdown } from "markdown-it-docu-press";
import { createDomSink } from "markdown-it-docu-press/dom";
import "markdown-it-docu-press/theme.css";

const md = createMarkdown();
const target = document.getElementById("reply")!;

async function showReply(deltas: AsyncIterable<string>) {
  const stream = md.createStream({
    debounceMs: 32,
    maxWaitMs: 100,
    onUpdate: createDomSink(target),
    onError: error => console.error(error),
  });
  try {
    for await (const delta of deltas) stream.push(delta);
    return stream.end();
  } finally {
    stream.dispose();
  }
}
```

`deltas` 应是解码后的正文增量。接收字节流时先用 `TextDecoderStream` 或带 `stream: true` 的 `TextDecoder` 处理 UTF-8，再按服务端协议提取正文。取消网络请求时也要停止输入并调用 `dispose()`。

完整接入示例见 [Fetch 正文流](https://doc.chenjiabao.com/engine/fetch.html)、[SSE 事件流](https://doc.chenjiabao.com/engine/sse.html)和[多轮对话](https://doc.chenjiabao.com/engine/chat.html)。示例使用本地模拟回复，无需模型密钥。

| 方法或选项 | 行为 |
| --- | --- |
| `push(delta)` | 追加输入。默认等待 32 ms 空闲时间，连续输入时最长等 100 ms。任一延迟设为 0 就同步更新 |
| `flush()` | 立即处理待渲染内容，返回当前 HTML。没有新内容时不重复通知 |
| `end(lastDelta?)` | 立即提交最后的内容，发送一次 `done: true`，返回完整 HTML |
| `dispose()` | 取消定时器、清空缓存，不发送回调。结束或取消后不能再追加输入 |
| `stream.html` | 最近一次已渲染的结果 |
| `onError(error)` | 接收定时更新抛出的异常。同步调用的异常由调用者捕获 |

**在任意框架中使用**。若框架管理子节点，可以在 `onUpdate` 里读取 `update.html` 或使用补丁。若选择 `createDomSink`，让框架只管理外层元素，每条流绑定一个独立的更新器并顺序传入所有事件。更新器保留稳定区域的 DOM 节点，包括事件监听器和折叠状态。

```ts
import type { StreamUpdate } from "markdown-it-docu-press";

let previous = "";
function onUpdate({ patch, done }: StreamUpdate) {
  previous = previous.slice(0, patch.start) + patch.html
    + previous.slice(patch.start + patch.deleteCount);
  if (done) console.log(previous);
}
```

`patch` 的偏移量和长度以 JS 字符串的 UTF-16 码元计算。`stableLength` 表示本次可复用 HTML 前缀的长度，`parsedLength` 用于观察实际解析量。完整 HTML、补丁二选一使用即可。

### 增量的边界

- 引擎缓存稳定块，重新解析可能变化的尾部。对较长的原生表格、每行一项的紧凑列表、无缩进的普通代码围栏，还会尝试复用块内已完成的行或追加代码文本。`createDomSink` 自动使用可选的 `update.blockPatch`。原来的 `html` 和 `patch` 仍可单独使用。
- 配置了 `markdown.highlight` 时，可在 `createStream` 里设置 `deferHighlight: true`。独立的未闭合原生围栏先显示转义文本，闭合或 `end()` 时再高亮。默认关闭。自定义围栏可按 `closed` 决定何时渲染。
- 超长单行段落可以直接追加普通文本。遇到可能改变前文的标记、自动链接或排版替换时，重新解析当前段落。多层内置容器可以复用已稳定的子块。跨层结构变化、嵌套列表或自定义渲染器仍可能需要整块重算。
- 后置链接定义可以改变此前的段落，补丁可从 0 开始。原生渲染在定义稳定且引用展开预算允许时恢复增量解析。使用 `setup` 或开启原始 HTML 时默认全文渲染，防抖依然有效。
- 若允许在生成期间省略全局插件，配置了 `setup` 的引擎可以用 `md.createStream({ deferPlugins: true })`。预览只使用原生 Markdown、样式类和启用的内置容器，关闭原始 HTML、高亮和自定义渲染器。`end()` 用原引擎渲染一次全文，可能改写整篇预览。依赖插件做内容过滤或 URL 限制的应用请保持默认模式。
- 只依赖当前块的同步插件可以显式用 `createStream({ incremental: true })`。使用目录、跨文档编号、全局脚注等插件时保持默认回退。组件和围栏渲染函数应保持纯净，流式 Token 行号相对当前解析片段。
- 当前流只支持追加。编辑中间段落或收到整段替换时，重新调用 `md.render(source)` 或开新流。`end()` 释放源码与回调并保留最终 HTML，`dispose()` 还会清空 HTML 缓存。

### 逐字淡入

浏览器中可以用独立的 `/typewriter` 入口呈现 AI 回复。传入已解码的 Markdown 增量即可。更新器管理容器内的所有节点，可以配合默认主题或项目自己的样式使用。

```ts
import { createMarkdown } from "markdown-it-docu-press";
import { createTypewriter } from "markdown-it-docu-press/typewriter";

const md = createMarkdown();
async function showReply(target: Element, deltas: AsyncIterable<string>) {
  const writer = createTypewriter(md, target);
  try {
    for await (const delta of deltas) writer.push(delta);
    return await writer.end();
  } finally {
    writer.dispose();
  }
}
```

网络分片先缓冲，再按渲染后的文字顺序输出。每隔 24 毫秒开始一个字符，用 180 毫秒的 `ease-out` 曲线将透明度从 0 提升到 1。只有正在淡入的文字使用临时标签，完成后合并回文本节点。浏览器开启减少动态效果时直接更新内容。

`end(lastDelta?)` 等待缓冲和动画全部完成，返回最终 HTML。`finish()` 立即显示剩余内容并同步返回 HTML。`dispose()` 停止动画并丢弃剩余内容，尚未完成的 `end()` 会得到空字符串。`onUpdate` 报告引擎解析进度，不代表文字已经显示完毕。使用可信的渲染器，写入前确保插件生成的 HTML 安全。

要实现回放、立即显示和取消，请参考[原生 TypeScript](https://doc.chenjiabao.com/engine/native.html)、[Vue 3](https://doc.chenjiabao.com/engine/vue.html) 或 [React](https://doc.chenjiabao.com/engine/react.html) 示例。

### 按需渲染历史消息

```ts
import { createMarkdown } from "markdown-it-docu-press";
import { createHistoryRenderer, type HistoryMessage } from "markdown-it-docu-press/history";

const history = createHistoryRenderer(createMarkdown());
function latest(messages: readonly HistoryMessage[]) {
  return history.render(messages, Math.max(0, messages.length - 20), messages.length);
}
```

应用提供可见范围 `[start, end)`，并按返回的 `id` 挂载各条消息。只缓存上次成功渲染的窗口，重叠部分中 `id` 与 `source` 相同的消息会复用结果对象。每条消息使用唯一的字符串或有限数字 ID。切换会话或更改渲染依赖后调用 `history.clear()`。滚动测量、占位和卸载由应用处理，正在生成的回复使用独立的流。

## 组件与代码围栏

```ts
import { createMarkdown, type Component } from "markdown-it-docu-press";

const note: Component = ({ title, html, escapeHtml }) =>
  `<details><summary>${escapeHtml(title)}</summary>${html}</details>`;

const md = createMarkdown({
  components: { note },
  fences: {
    diagram({ code, closed, escapeHtml }) {
      if (!closed) return "<p>图表接收中…</p>";
      return `<figure><pre>${escapeHtml(code)}</pre></figure>`;
    },
  },
});

md.render("::: note 注意事项\n支持 **Markdown** 正文。\n:::");
md.render("~~~diagram\nA -> B\n~~~");
```

- `::: name 标题` 到单独一行的 `:::` 构成一个组件。支持嵌套，可用更多冒号作为外层标记。内置 `info`、`tip`、`warning`、`danger` 和 `details`。同名函数覆盖内置行为，`defaultComponents: false` 可以全部关闭。
- `ComponentContext` 提供 `name`、`title`、`tokens`、`html`、`closed`、`env` 和 `escapeHtml`。`FenceContext` 提供 `language`、`code`、`meta`、`closed`、`env` 和 `escapeHtml`。流式阶段可根据 `closed` 延后昂贵操作。
- `markdown` 接收 markdown-it 原生选项，例如 `{ breaks: true, linkify: true }`。同步代码高亮可用 `markdown.highlight`，异步高亮器应先在外部初始化。`setup(parser)` 可调用 `parser.use(plugin, options)` 或覆写渲染规则。

**处理外部输入**。默认关闭原始 HTML。标题、代码和图表字段都是原始输入，插入 HTML 前要转义。扩展回调返回的 HTML 会直接使用。对来自 AI 或用户的内容，请保持原始 HTML 关闭，审查插件生成的标记及 URL，必要时在写入 DOM 之前净化。`createDomSink` 自身不做净化。

## 样式

引擎自带响应式样式。轻量模式导入 `markdown-it-docu-press/theme.css`，完整模式导入 `markdown-it-docu-press/full.css`，给输出容器添加 `class="dp-markdown"`。DocuPress 自动完成这两步。代码块和表格可以单独横向滚动，图片根据容器宽度缩放。通过 `data-theme="light"` 或 `data-theme="dark"` 固定主题，省略时跟随系统。用自己的容器类覆盖变量。

```css
.chat.dp-markdown {
  --dp-accent: #08795a;
  --dp-font-size: 1rem;
  --dp-line-height: 1.85;
  --dp-spacing: 1em;
  --dp-radius: 12px;
  --dp-font: system-ui, sans-serif;
  --dp-mono: ui-monospace, monospace;
}

.chat.dp-markdown[data-theme="dark"] {
  --dp-accent: #79deb7;
}
.chat .dp-container[data-type="tip"] { --dp-radius: 16px; }
```

也可完全使用自己的样式。`createMarkdown({ classes: { h2: "title", a: "link", pre: "panel", code: "mono" } })` 会为标准元素追加类名。自定义组件、图表和高亮器自行控制生成的 HTML。

## 可选入口

```ts
import { createMarkdown } from "markdown-it-docu-press";
import { apiDocPlugin } from "markdown-it-docu-press/apidoc";
import { chartPlugin } from "markdown-it-docu-press/chart";

const md = createMarkdown({
  setup(parser) {
    parser.use(apiDocPlugin);
    parser.use(chartPlugin, {
      render(options, { escapeHtml }) {
        return `<pre>${escapeHtml(JSON.stringify(options, null, 2))}</pre>`;
      },
    });
  },
});
```

`@apiStart` / `@apiEnd` 生成接口文档，可传入 `className`、`highlight(code, language)` 或 `render(data, context)`。`@chartStart` / `@chartEnd` 解析 JSON5 对象，`render` 由调用方提供，可接入 SVG 或自己的图表库。两者都支持 `onError`，未闭合的块显示转义后的源码。

```md
@apiStart
@apiName 获取用户
@apiMethod GET
@apiPath /users/{id}
@apiParam {number} [id=1] <required> 用户编号
@apiEnd

@chartStart
{ title: "访问量", series: [1, 3, 2] }
@chartEnd
```

常规安装已包含 `/frontmatter`、`/editor` 和导出使用的 YAML 解析器。省略可选依赖时，可为 `/frontmatter` 和 `/editor` 单独安装。主入口、DOM 更新器、接口文档和图表插件均可独立使用。

```sh
npm install yaml@^2.9.1
```

`parseYaml` 返回 `{ data: Record<string, unknown>, content: string }`，不自动将元数据注入页面。没有完整分隔符时原样返回正文。空文档和 `null` 对应空对象，语法错误或其他非映射数据会抛出异常。

```ts
import { parseYaml } from "markdown-it-docu-press/frontmatter";
const { data, content } = parseYaml("---\ntitle: 示例\n---\n正文");
```

### 编辑器与笔记摘要

使用 `markdown-it-docu-press/editor` 解析完整文档。此入口独立于 DOM 和编辑器框架，支持在 Web Worker 中生成可传输的排版结果。

```ts
import { extractExcerpt, imageSources, renderDocument, renderWriting } from "markdown-it-docu-press/editor";

const source = "# 计划\n\n整理 **资料** 和 ![截图](assets/a.png)";
const options = { markdown: { html: false, linkify: true } };
const { headings, marks, blocks, tables } = renderWriting(source, options);
const { html } = renderDocument(source, options);
const excerpt = extractExcerpt(source, "计划", options);
const images = imageSources(source, options);
```

`renderWriting` 从一次解析中生成大纲、语法标记、富内容预览和单元格位置。所有范围均以原文的 UTF-16 偏移表示，包含 `from`，不含 `to`。行号从 1 开始，支持 LF、CRLF 和 CR。`renderDocument` 返回带有标题锚点和行号信息的 HTML 与大纲。相对图片路径放在 `data-local-image` 属性中，由宿主在授权范围内读取。公式、任务列表等扩展通过与 `createMarkdown` 相同的 `setup` 注册。

`extractExcerpt` 只解析开头的 1536 个 UTF-16 代码单元，跳过与文件名相同的标题、图片和 HTML 标记，返回最多 180 个 Unicode 码点的纯文本。`imageSources` 从实际图片节点提取地址，支持引用式图片并忽略代码中的示例。

## DocuPress 官方教程

[完整渲染与流式预览](https://doc.chenjiabao.com/engine/full.html) · [Markdown 扩展示例](https://doc.chenjiabao.com/markdown.html)

[引擎概览](https://doc.chenjiabao.com/markdown-it-docu-press.html) · [快速开始](https://doc.chenjiabao.com/engine/quick-start.html) · [流式渲染体验](https://doc.chenjiabao.com/engine/playground.html) · [API 参考](https://doc.chenjiabao.com/engine/api.html) · [1.x 迁移说明](https://doc.chenjiabao.com/engine/migration.html)

## 参与开发

开发与测试使用 npm 和 Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`。这是测试依赖 jsdom 的版本要求。建议先运行 `npm ci`。

| 命令 | 内容 |
| --- | --- |
| `npm test` | 构建、Node 测试、DOM 回归、ESM / CommonJS 消费端类型检查 |
| `npm run test:word` | 在 Windows 上单独启动本机 Word，打开临时生成的 DOCX，重新分页后检查表格尾页、400 个编号和横向手动分页。需要下述文本提取工具。 |
| `npm run example` | 生成示例 JS 和 CSS，打开 [examples/index.html](examples/index.html) 查看逐字输入、折叠组件和主题切换 |
| `node examples/export.mjs` | 构建引擎后，在 `examples/` 生成四种格式的指南。再次运行前请先移走输出文件 |
| `npm run size` | 使用 esbuild 打包面向浏览器的每个入口，输出压缩及 gzip 字节数 |
| `npm run bench` | 固定分片比较全文、增量及延迟插件渲染，覆盖长段落、多层容器和引用，校验最终输出，预热后取五轮中位数 |
| `npm pack` | 生成本地 npm 包 |

导出回归使用本机 Chromium，或通过 `DOCUPRESS_CHROMIUM` 指定可执行文件。逐页文本检查使用 Poppler 的 `pdftotext`，也可将 `DOCUPRESS_PYTHON` 指向安装了 `pypdf` 的 Python。缺少相应工具时本地测试会标明跳过的检查。

基准使用相同分片边界并关闭防抖，不含网络、框架或 DOM 布局成本。对比时请同时查看混合文档和单段长文。体积统计按入口独立计算，主入口数字已包含 markdown-it。

提交流式改动前，请在 [test/stream-cases.test.mjs](test/stream-cases.test.mjs) 添加最小分片例子，逐步比对全文渲染和补丁重建。新的可选依赖应放在独立入口，避免进入主包。

## 许可

[ISC](LICENSE)
