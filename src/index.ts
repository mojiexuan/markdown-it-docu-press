import Parser from "markdown-it";
import type { Env, MarkdownIt, MarkdownItOptions, Token } from "markdown-it";
import {
  installComponents, installFences, type Component, type FenceRenderer,
} from "./components.js";
import { createStream, type MarkdownStream, type StreamOptions } from "./stream.js";

export type { Env, MarkdownIt, MarkdownItOptions, RendererRule, Token } from "markdown-it";
export type { Component, ComponentContext, FenceContext, FenceRenderer } from "./components.js";
export type { HtmlPatch, MarkdownStream, StreamOptions, StreamUpdate } from "./stream.js";
export type { BlockPatch } from "./stream-block.js";

export type ElementName =
  | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "p" | "blockquote" | "hr"
  | "ul" | "ol" | "li" | "table" | "thead" | "tbody" | "tr" | "th" | "td"
  | "a" | "img" | "em" | "strong" | "s" | "code" | "pre";

export interface MarkdownOptions {
  /** Native markdown-it options. Raw HTML is disabled by default. */
  markdown?: MarkdownItOptions;
  /** Map ::: names to synchronous, trusted HTML renderers. Overrides built-ins. */
  components?: Readonly<Record<string, Component>>;
  /** Set to false to remove the five built-in containers. */
  defaultComponents?: boolean;
  /** Override fenced code rendering by language. */
  fences?: Readonly<Record<string, FenceRenderer>>;
  /** Extra CSS classes for standard HTML elements, including inline elements. */
  classes?: Partial<Record<ElementName, string>>;
  /** Configure markdown-it plugins and renderer rules once, before first use. */
  setup?: (md: MarkdownIt) => void;
}

export interface MarkdownEngine {
  render(source: string, env?: Env): string;
  renderInline(source: string, env?: Env): string;
  /** Use the token tree directly with a native view or a custom renderer. */
  parse(source: string, env?: Env): Token[];
  renderTokens(tokens: Token[], env?: Env): string;
  createStream(options?: StreamOptions): MarkdownStream;
}

function installClasses(md: MarkdownIt, classes: NonNullable<MarkdownOptions["classes"]>) {
  const names = new Map(Object.entries(classes));
  function apply(tokens: Token[]) {
    for (const token of tokens) {
      const name = names.get(token.type === "code_block" ? "pre" : token.tag);
      if (name && token.nesting !== -1) token.attrJoin("class", name);
      if (token.children) apply(token.children);
    }
  }
  md.core.ruler.push("dp_classes", state => apply(state.tokens));
  // The native fence uses its token's attrs on <code>, while an indented
  // block uses them on <pre>. Add the other element's class where missing.
  if (classes.pre) {
    const fence = md.renderer.rules.fence!;
    const attr = md.utils.escapeHtml(classes.pre);
    md.renderer.rules.fence = (...args) => fence(...args).replace(/^<pre>/, () => `<pre class="${attr}">`);
  }
  if (classes.code) {
    const block = md.renderer.rules.code_block!;
    const attr = md.utils.escapeHtml(classes.code);
    md.renderer.rules.code_block = (...args) => block(...args).replace("<code>", () => `<code class="${attr}">`);
  }
}

/** Build an isolated renderer. Reuse it across independent messages and streams. */
export function createMarkdown(options: MarkdownOptions = {}): MarkdownEngine {
  const md = new Parser(options.markdown ?? {});
  if (options.classes) installClasses(md, options.classes);
  if (options.fences) installFences(md, options.fences);
  options.setup?.(md);
  // Run component grouping after user plugins so document-wide rules such as
  // anchors and TOCs still see headings nested inside components.
  installComponents(md, options.components ?? {}, options.defaultComponents !== false);

  // Arbitrary plugins can depend on document-wide state (e.g. footnotes).
  const incremental = !options.setup && !md.options.html;
  const nativeContainers = !options.components && !options.fences && !md.options.highlight;
  // Lazily share a native preview parser across streams. In particular, never
  // enable raw HTML or run custom renderers before a sanitizing plugin runs.
  let preview: MarkdownIt | undefined;
  return {
    render: (source, env) => md.render(source, env),
    renderInline: (source, env) => md.renderInline(source, env),
    parse: (source, env = {}) => md.parse(source, env),
    renderTokens: (tokens, env = {}) => md.renderer.render(tokens, md.options, env),
    createStream(settings) {
      if (options.setup && settings?.deferPlugins) {
        if (!preview) {
          preview = new Parser({ ...options.markdown, html: false, highlight: null });
          if (options.classes) installClasses(preview, options.classes);
          installComponents(preview, {}, options.defaultComponents !== false);
        }
        return createStream(preview, settings, true, true, true, md);
      }
      return createStream(md, settings, incremental, !options.fences, nativeContainers);
    },
  };
}

export default createMarkdown;
