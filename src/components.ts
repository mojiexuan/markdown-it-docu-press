import type { Env, MarkdownIt, StateBlock, Token } from "markdown-it";

interface RenderContext {
  readonly env: Env;
  readonly escapeHtml: (value: string) => string;
}

export interface ComponentContext extends RenderContext {
  readonly name: string;
  /** Raw, unescaped text after the component name. */
  readonly title: string;
  /** Rendered body, including any nested components. */
  readonly html: string;
  readonly tokens: readonly Token[];
  readonly closed: boolean;
}

export interface FenceContext extends RenderContext {
  readonly code: string;
  readonly language: string;
  /** False while the matching closing fence has not arrived. */
  readonly closed: boolean;
  /** Raw text following the language. */
  readonly meta: string;
}

export type Component = (context: ComponentContext) => string;
export type FenceRenderer = (context: FenceContext) => string;

const titles = new Map(Object.entries({
  info: "信息", tip: "提示", warning: "警告", danger: "危险", details: "详情",
}));

const container: Component = ({ name, title, html, escapeHtml }) => {
  const label = escapeHtml(title || titles.get(name) || name);
  const attrs = `class="dp-container" data-type="${escapeHtml(name)}"`;
  if (name === "details") {
    return `<details ${attrs}><summary class="dp-container-title">${label}</summary>${html}</details>`;
  }
  return `<aside ${attrs}><div class="dp-container-title">${label}</div>${html}</aside>`;
};

function lineAt(state: StateBlock, line: number) {
  return state.src.slice(state.bMarks[line]! + state.tShift[line]!, state.eMarks[line]);
}

const marker = /^(:{3,})[ \t]*([a-zA-Z][\w-]*)(?:[ \t]+(.*))?$/;

interface Frame {
  level: number;
  width: number;
  close?: number;
}

export function installComponents(md: MarkdownIt, components: Readonly<Record<string, Component>>, defaults: boolean) {
  const names = new Map<string, Component>();
  if (defaults) for (const name of titles.keys()) names.set(name, container);
  for (const [name, render] of Object.entries(components)) {
    if (!/^[a-zA-Z][\w-]*$/.test(name)) throw new TypeError(`Invalid component name: ${name}`);
    names.set(name, render);
  }
  if (!names.size) return;

  // Let the block parser itself consume fences, lists and nested components.
  // Only a matching standalone marker at the current level can close a frame.
  const frames = new WeakMap<StateBlock, Frame>();
  md.block.ruler.before("fence", "dp_component", (state, start, end, silent) => {
    if (state.sCount[start]! - state.blkIndent >= 4) return false;
    if (state.src.charCodeAt(state.bMarks[start]! + state.tShift[start]!) !== 58) return false;
    const text = lineAt(state, start);
    const parent = frames.get(state);
    if (parent && /^:{3,}[ \t]*$/.test(text) && text.trimEnd().length >= parent.width) {
      if (state.level !== parent.level) {
        if (!silent) return false;
        if (state.sCount[start]! < state.blkIndent) return true;
        // Tables probe for a terminator with <table> and possibly <tbody>
        // still open. Do not consume a marker belonging to a deeper quote/list.
        if (state.parentType !== "table") return false;
        const depth = state.tokens[state.tokens.length - 1]?.type === "thead_close" ? 1 : 2;
        return state.level === parent.level + depth;
      }
      if (silent) return true;
      parent.close = start;
      state.line = end; // Exit this tokenize call. The owning frame restores the cursor below.
      return true;
    }
    const match = marker.exec(text);
    if (!match || !names.has(match[2]!)) return false;
    if (silent) return true;

    const open = state.push("dp_open", "", 1);
    open.info = match[2]!;
    open.content = match[3]?.trim() ?? "";
    open.markup = match[1]!;
    const frame: Frame = { level: state.level, width: open.markup.length };
    frames.set(state, frame);
    const { parentType } = state;
    state.parentType = "dp_component";
    state.line = start + 1;
    state.md.block.tokenize(state, start + 1, end);
    state.parentType = parentType;
    if (parent) frames.set(state, parent);
    else frames.delete(state);
    if (frame.close !== undefined) state.line = frame.close + 1;
    open.meta = { closed: frame.close !== undefined };
    open.map = [start, state.line];
    state.push("dp_close", "", -1);
    return true;
  }, { alt: ["paragraph", "reference", "blockquote", "list"] });

  // Keep children visible to markdown-it's inline and reference rules, then
  // group once, without re-parsing Markdown inside a component.
  md.core.ruler.push("dp_components", state => {
    if (!state.tokens.some(t => t.type === "dp_open")) return;
    const stack: Token[][] = [];
    let current: Token[] = [];
    for (const token of state.tokens) {
      if (token.type === "dp_close") {
        current = stack.pop()!;
        continue;
      }
      current.push(token);
      if (token.type === "dp_open") {
        token.type = "dp_component";
        token.nesting = 0;
        stack.push(current);
        current = token.children = [];
      }
    }
    state.tokens = current;
  });

  md.renderer.rules.dp_component = (tokens, idx, options, env = {}, renderer) => {
    const token = tokens[idx]!;
    const children = token.children!;
    return names.get(token.info)!({
      name: token.info, title: token.content, tokens: children,
      closed: token.meta?.closed === true,
      html: renderer.render(children, options, env),
      escapeHtml: md.utils.escapeHtml, env,
    }) + "\n";
  };
}

/** A closed fence covers two marker lines in addition to its content. */
export function isClosedFence(token: Token): boolean {
  if (!token.map) return false;
  let lines = 0;
  for (let i = 0; i < token.content.length; i++) {
    if (token.content.charCodeAt(i) === 10) lines++;
  }
  if (token.content && !token.content.endsWith("\n")) lines++;
  return token.map[1] - token.map[0] === lines + 2;
}

export function installFences(md: MarkdownIt, fences: Readonly<Record<string, FenceRenderer>>) {
  const renderers = new Map(Object.entries(fences));
  const fallback = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, idx, options, env = {}, renderer) => {
    const token = tokens[idx]!;
    const info = token.info.trim();
    const language = info.split(/\s/, 1)[0]!;
    const render = renderers.get(language);
    if (!render) return fallback(tokens, idx, options, env, renderer);
    return render({
      language, code: token.content, meta: info.slice(language.length).trimStart(),
      closed: isClosedFence(token), env, escapeHtml: md.utils.escapeHtml,
    }) + "\n";
  };
}
