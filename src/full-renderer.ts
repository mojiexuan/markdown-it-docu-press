import { createMarkdown, type Component, type Env, type MarkdownIt, type Token } from "./index.js";
import { apiDocPlugin } from "./apidoc.js";
import { codeGroup, codeInfo, installCodeBlocks } from "./code-blocks.js";
import { chartPlugin } from "./chart.js";
import { alert } from "@mdit/plugin-alert";
import { figure } from "@mdit/plugin-figure";
import { imgLazyload } from "@mdit/plugin-img-lazyload";
import { imgSize, obsidianImgSize } from "@mdit/plugin-img-size";
import { katex } from "@mdit/plugin-katex";
import { plantuml } from "@mdit/plugin-plantuml";
import { ruby } from "@mdit/plugin-ruby";
import { spoiler } from "@mdit/plugin-spoiler";
import { tasklist } from "@mdit/plugin-tasklist";
import abbr from "markdown-it-abbr";
import anchor from "markdown-it-anchor";
import attrs from "markdown-it-attrs";
import deflist from "markdown-it-deflist";
import { full as emoji } from "markdown-it-emoji";
import footnote from "markdown-it-footnote";
import ins from "markdown-it-ins";
import mark from "markdown-it-mark";
import sub from "markdown-it-sub";
import sup from "markdown-it-sup";
import toc, { type TocOptions } from "markdown-it-toc-done-right";
import type { FullMarkdownOptions, RenderPageOptions, RenderedPage } from "./full.js";

const chinese: Record<string, string> = {
  info: "信息", note: "注", warning: "警告", tip: "提示",
  danger: "危险", details: "详情", caution: "危险", important: "重要",
};
const english: Record<string, string> = {
  info: "Info", note: "Note", warning: "Warning", tip: "Tip",
  danger: "Danger", details: "Details", caution: "Caution", important: "Important",
};

// 核心负责解析和嵌套，站点保留原主题的 HTML 结构。
const createContainer = (labels: Record<string, string>): Component => ({ name, title, html, escapeHtml }) => {
  const label = escapeHtml(title || labels[name] || name);
  const classes = `custom-container custom-container-${name}`;
  if (name === "details") {
    return `<details class="${classes}"><summary class="custom-container-title">${label}</summary>\n${html}</details>`;
  }
  return `<div class="${classes}"><div class="custom-container-title">${label}</div>\n${html}</div>`;
};

function installOutline(md: MarkdownIt, callback: (html: string) => void) {
  // 标题插件已经处理了自定义 ID 和同名标题，目录不应重新按标题文字生成 ID。
  const headings: { level: number; id: string }[] = [];
  let visible = headings;
  let cursor = 0;
  md.use(anchor, {
    failOnNonUnique: false,
    permalink: anchor.permalink.headerLink({ safariReaderFix: true, class: "header-anchor" }),
    callback(token, { slug }) {
      headings.push({ level: Number(token.tag.slice(1)), id: slug });
    },
  }).use(toc, {
    containerClass: "article-outline-of-contents",
    linkClass: "article-outline-link",
    slugify: () => md.utils.escapeHtml(visible[cursor++]!.id),
    callback,
  });

  // 侧栏调用不带 token。正文可有多个 [toc]，也可单独指定要显示的标题级别。
  const body = md.renderer.rules.tocBody!;
  md.renderer.rules.tocBody = (...args) => {
    const token = args[0]?.[args[1]] as Token & { inlineOptions?: Partial<TocOptions> };
    const level = token?.inlineOptions?.level ?? 1;
    visible = level === 1 ? headings : headings.filter(heading =>
      Array.isArray(level) ? level.includes(heading.level) : heading.level >= level,
    );
    cursor = 0;
    return body(...args);
  };
}

// A fresh parser isolates mutable plugin state while async highlighting is in flight.
export function documentRenderer(options: FullMarkdownOptions) {
  const labels = /^en\b/i.test(options.language ?? "") ? english : chinese;
  const container = createContainer(labels);
  let outline = "";
  let chart: typeof import("./full-chart.js").renderChart | undefined;
  let hljs: typeof import("highlight.js").default | undefined;
  const engine = createMarkdown({
    ...options,
    markdown: {
      xhtmlOut: true, breaks: true, linkify: true, typographer: true, quotes: "“”‘’",
      ...options.markdown,
    },
    components: {
      ...(options.codeBlocks !== false && options.defaultComponents !== false && { "code-group": codeGroup }),
      ...(options.defaultComponents !== false && {
        info: container, tip: container, warning: container, danger: container, details: container,
      }),
      ...options.components,
    },
    setup(md) {
      md.linkify.set({ fuzzyEmail: false });
      md.use(sub)
        .use(alert, {
          deep: true,
          titleRenderer(tokens, index) {
            const name = tokens[index]!.content.trim().toLowerCase();
            return `<div class="markdown-alert-title">${md.utils.escapeHtml(labels[name] ?? name)}</div>`;
          },
        })
        .use(sup)
        .use(footnote)
        .use(deflist)
        .use(abbr)
        .use(emoji)
        .use(ins)
        .use(mark)
        .use(figure)
        .use(imgLazyload)
        .use(imgSize)
        .use(obsidianImgSize)
        .use(katex)
        .use(plantuml)
        .use(ruby)
        .use(spoiler)
        .use(tasklist)
        .use(attrs, {
          allowedAttributes: ["id", "class", "style", "data-*", "title", "target"],
        })
        .use(apiDocPlugin, {
          language: options.language ?? "zh",
          highlight: (code, language) => hljs?.getLanguage(language)
            ? hljs.highlight(code, { language }).value : "",
        })
        .use(chartPlugin, { className: "chart-group", render: config => chart!(config) });
      options.setup?.(md);
      installCodeBlocks(md, options.codeBlocks !== false, options.fences);
      installOutline(md, html => { outline = html; });
      // 属性插件会去掉围栏末尾的 {1,3-5}，先为 Shiki 保留原始行号。
      md.core.ruler.before("curly_attributes", "shiki_meta", ({ tokens }) => {
        for (const token of tokens) {
          if (token.type === "fence" && token.info.includes("{")) {
            token.meta = { ...token.meta, fenceInfo: token.info };
          }
        }
      });
    },
  });

  async function renderPage(source: string, page?: RenderPageOptions): Promise<RenderedPage> {
    const env: Env = {};
    const tokens = engine.parse(source, env);
    page?.transformTokens?.(tokens);
    const fences: Token[] = [];
    let api: "json" | "all" | undefined;
    let needsChart = false;
    function collect(blocks: Token[]) {
      for (const token of blocks) {
        if (token.type === "dp_component" && token.children) collect(token.children);
        if (token.type === "chart" && token.info) needsChart = true;
        if (token.type === "apidoc" && token.info) {
          for (const match of token.content.matchAll(/^ *@api(?:success|error)example[ \t]+\{([^}]+)\}/gim)) {
            const language = match[1]!.trim().toLowerCase();
            if (language === "json") api ??= "json";
            else if (language !== "text") api = "all";
          }
        }
        if (token.type === "fence" && options.shiki !== false && !options.markdown?.highlight) {
          const { language } = codeInfo(token);
          if (!options.fences || !Object.prototype.hasOwnProperty.call(options.fences, language)) fences.push(token);
        }
      }
    }
    collect(tokens);
    // Only real parsed blocks trigger imports. A code example that mentions
    // @chartStart must not load ECharts, nor should every streamed delta.
    const jobs: Promise<unknown>[] = [];
    if (needsChart) jobs.push(import("./full-chart.js").then(m => { chart = m.renderChart; }));
    if (api === "json") {
      jobs.push(import("./full-json.js").then(m => { hljs = m.jsonHighlighter; }));
    } else if (api) {
      jobs.push(import("highlight.js").then(m => { hljs = m.default; }));
    }
    if (fences.length) jobs.push(import("./full-highlight.js").then(m => Promise.all(fences.map(m.highlight))));
    if (jobs.length) await Promise.all(jobs);
    return { content: engine.renderTokens(tokens, env), outline };
  }

  return { renderPage, renderInline: engine.renderInline };
}
