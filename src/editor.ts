import { createMarkdown, type MarkdownOptions, type Env, type Token } from "./index.js";
import { parseYaml } from "./frontmatter.js";
import { installInlineRanges, type InlineRange } from "./inline-ranges.js";
import { isClosedFence } from "./components.js";
import { closingFence as completion, sourceLines, tableLayout, type TableLayout } from "./editor-structure.js";
export { mayOpenFence, tableLayout, type TableLayout } from "./editor-structure.js";
export { extractExcerpt } from "./excerpt.js";
export { formatLines, headingPrefix, formatSurround, linkAt, prefixEdit } from "./editor-format.js";

export interface Heading {
  id: string;
  text: string;
  level: number;
  line: number;
}

export interface RenderBlock {
  from: number;
  to: number;
  kind: 'math' | 'image' | 'container' | 'api' | 'table';
  editAt?: number;
  html: string;
  inline: boolean;
}

interface PreviewEnv extends Env {
  headings: Heading[];
  offset: number;
}

export function slug(text: string) {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'section';
}

function decode(value: string) {
  // 输入中的百分号编码可能尚未完成。
  try { return decodeURIComponent(value); } catch { return ''; }
}

// 此规则在引擎合并容器之前执行，嵌套在提示框里的标题也能进入大纲。
function annotate(tokens: Token[], { headings, offset }: PreviewEnv) {
  const ids = new Map<string, number>();
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'inline') {
      for (const child of token.children ?? []) {
        if (child.type !== 'link_open') continue;
        const href = String(child.attrGet('href'));
        if (!href.startsWith('#') || href === '#') continue;
        const target = decode(href.slice(1));
        if (target) child.attrSet('href', '#dp-heading-' + slug(target));
      }
    }
    if (!token.map || !token.tag) continue;
    const line = token.map[0] + offset + 1;
    if (token.level === 0 || token.type === 'heading_open') token.attrSet('data-line', String(line));
    if (token.type !== 'heading_open') continue;

    const text = (tokens[index + 1]?.children ?? []).map(child => child.content).join('').trim();
    const base = 'dp-heading-' + slug(text);
    let count = ids.get(base) ?? 0;
    let id = base;
    while (ids.has(id)) id = base + '-' + (++count);
    ids.set(base, count);
    ids.set(id, 0);
    token.attrSet('id', id);
    headings.push({ id, text, level: Number(token.tag.slice(1)), line });
  }
}

function prepare(source: string) {
  let content = source;
  try {
    content = parseYaml(source).content;
  } catch {
    // 正在编辑的 YAML 可能无效，此时仍按普通 Markdown 预览全文。
  }
  content = content.replace(/^\uFEFF/, '');
  const offset = source.slice(0, source.length - content.length).split(/\r\n?|\n/).length - 1;
  const env: PreviewEnv = { headings: [], offset };
  return { content, env };
}

function configure(options: MarkdownOptions, ranges?: { positions?: WeakMap<Token, InlineRange> }) {
  return createMarkdown({
    ...options,
    setup(md) {
      options.setup?.(md);
      if (ranges) ranges.positions = installInlineRanges(md);
      md.core.ruler.push('preview_outline', ({ tokens, env }) => annotate(tokens, env as PreviewEnv));
      const image = md.renderer.rules.image!;
      md.renderer.rules.image = (tokens, index, ...rest) => {
        const token = tokens[index]!;
        const src = String(token.attrGet('src') ?? '');
        if (!/^(?:https?:\/\/|data:image\/)/i.test(src)) {
          // 相对图片交给客户端从已授权目录读取，禁止 WebView 按当前网页地址请求。
          const path = decode(src).trim();
          token.attrs = token.attrs!.filter(([name]) => name !== 'src');
          if (path && !/^(?:[a-z][a-z\d+.-]*:|[\\/#?])/i.test(path)) {
            token.attrSet('data-local-image', src);
          }
        }
        return image(tokens, index, ...rest);
      };

    },
  });
}

export function renderDocument(source: string, options: MarkdownOptions = {}) {
  const { content, env } = prepare(source);
  return { html: configure(options).render(content, env), headings: env.headings };
}

export function closingFence(source: string, at: number, options: MarkdownOptions = {}) {
  const { content } = prepare(source);
  const start = source.length - content.length;
  if (at < start || at > source.length) return;
  return completion(content, at - start, createMarkdown(options).parse(content));
}

/** Only actual image nodes count. Examples inside code and unused definitions do not. */
export function imageSources(source: string, options: MarkdownOptions = {}): string[] {
  const paths = new Set<string>();
  function visit(tokens: Token[]) {
    for (const token of tokens) {
      if (token.type === 'image') {
        const src = token.attrGet('src');
        if (src) paths.add(String(src));
      } else if (token.children) visit(token.children);
    }
  }
  visit(createMarkdown(options).parse(prepare(source).content));
  return [...paths];
}

function blockTarget(token: Token, source: string, lines: ReturnType<typeof sourceLines>): Pick<RenderBlock, 'kind' | 'editAt'> {
  if (token.type === 'table_open') return { kind: 'table' };
  const { starts, stop } = lines;
  const [first, end] = token.map!;
  const from = starts[first]!, to = stop(end - 1);
  if (token.type === 'math_block') {
    const raw = source.slice(from, to);
    const body = raw.slice(0, raw.lastIndexOf('$$')).trimEnd();
    const editAt = body.trimStart() === '$$' && end > first + 2 ? starts[first + 1]! : from + body.length;
    return { kind: 'math', editAt };
  }
  if (token.type === 'dp_component') {
    const paragraph = token.children?.find(child => child.type === 'paragraph_open' && child.map);
    if (paragraph?.map) return { kind: 'container', editAt: stop(paragraph.map[1] - 1) };
    const nested = token.children?.find(child => child.type === 'dp_component' && child.map);
    if (nested) return blockTarget(nested, source, lines);
  }
  const kind = token.type === 'apidoc' ? 'api' : 'container';
  for (let line = first + 1; line < end - 1; line++) {
    const text = source.slice(starts[line]!, stop(line)).trimEnd();
    if (text) return { kind, editAt: starts[line]! + text.length };
  }
  return { kind, editAt: end > first + 2 ? starts[first + 1]! : stop(first) };
}

/** All offsets refer to the input string, in UTF-16 code units. No DOM or editor objects. */
interface Span { from: number; to: number }
export type EditorMark = Span & (
  | { kind: 'bold' | 'italic' | 'strike' | 'code' | 'link'; openEnd: number; closeStart: number; href?: string }
  | { kind: 'heading'; level: number; openEnd: number; closeStart: number; setext: boolean }
  | { kind: 'quote' | 'bullet' | 'ordered' | 'rule' | 'metadata' | 'indented' }
  | { kind: 'task'; checked: boolean }
  | { kind: 'fence'; closed: boolean; closingFrom: number }
  | { kind: 'highlight'; className: string }
);

export interface WritingResult {
  marks: EditorMark[];
  blocks: RenderBlock[];
  tables: TableLayout[];
  headings: Heading[];
}

// Inline rules see the contents of a paragraph, without quote/list prefixes.
// Keep each line's original offset so a span may also run across several lines.
function offsets(text: string, first: number, line: (n: number) => string, base: (n: number) => number) {
  const lines = text.split('\n');
  let local = 0;
  const starts = lines.map((value, i) => {
    const absolute = base(first + i);
    const column = line(first + i).indexOf(value);
    const row = { local, start: column < 0 ? -1 : absolute + column };
    local += value.length + 1;
    return row;
  });
  return (pos: number) => {
    let low = 0, high = starts.length;
    while (low + 1 < high) {
      const mid = (low + high) >> 1;
      if (starts[mid]!.local <= pos) low = mid;
      else high = mid;
    }
    const row = starts[low]!;
    return row.start < 0 ? -1 : row.start + pos - row.local;
  };
}

const formats = new Map([
  ['em', 'italic'], ['strong', 'bold'], ['s', 'strike'], ['a', 'link'],
] as const);

function inlineMarks(
  token: Token, positions: WeakMap<Token, InlineRange>, absolute: (pos: number) => number,
  marks: EditorMark[], rich?: (child: Token, range: InlineRange) => void,
) {
  const stack: { token: Token; from: number; to: number }[] = [];
  for (const child of token.children ?? []) {
    const span = positions.get(child);
    if (!span) continue;
    const from = absolute(span.from), to = absolute(span.to);
    if (from < 0 || to < from) continue;
    if (child.type === 'math_inline' || child.type === 'image') {
      const editAt = absolute(span.editAt ?? span.to - 1);
      if (editAt >= from && editAt <= to) rich?.(child, { from, to, editAt });
    } else if (child.type === 'code_inline') {
      const size = child.markup.length;
      marks.push({ kind: 'code', from, to, openEnd: from + size, closeStart: to - size });
    } else if (child.nesting === 1) {
      stack.push({ token: child, from, to });
    } else if (child.nesting === -1) {
      const start = stack.pop();
      if (!start || start.token.tag !== child.tag || start.to >= from) continue;
      const kind = formats.get(child.tag as 'em' | 'strong' | 's' | 'a');
      if (!kind) continue;
      const bounds = { from: start.from, openEnd: start.to, closeStart: from, to };
      if (kind === 'link') {
        const href = String(start.token.attrGet('href') ?? '');
        marks.push({ ...bounds, kind, href });
      } else marks.push({ ...bounds, kind });
    }
  }
}

// The highlighter used by the HTML renderer returns escaped text with span classes.
// Only retain classes and offsets, never inject its HTML into editable source.
function codeColors(html: string, text: string, absolute: (pos: number) => number, marks: EditorMark[]) {
  const styles: string[] = [];
  const ranges: EditorMark[] = [];
  let offset = 0;
  for (const part of html.matchAll(/<span class="([\w -]+)">|<\/span>|[^<]+|</g)) {
    if (part[1]) styles.push(part[1]);
    else if (part[0] === '</span>') styles.pop();
    else {
      const value = part[0].replace(/&(lt|gt|quot|#x27|#39|amp);/g, (_, name: string) =>
        ({ lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'", amp: '&' } as Record<string,string>)[name]!);
      if (!text.startsWith(value, offset)) return;
      if (styles.length) {
        const from = absolute(offset), to = absolute(offset + value.length);
        if (from >= 0 && to > from) ranges.push({ kind: 'highlight', from, to, className: styles.join(' ') });
      }
      offset += value.length;
    }
  }
  if (offset === text.length) for (const range of ranges) marks.push(range);
}

export function renderWriting(source: string, options: MarkdownOptions = {}): WritingResult {
  const { content, env } = prepare(source);
  // A fresh plugin context prevents KaTeX definitions leaking between documents.
  const tracking: { positions?: WeakMap<Token, InlineRange> } = {};
  const renderer = configure(options, tracking);
  const tokens = renderer.parse(content, env);
  const marks: EditorMark[] = [], blocks: RenderBlock[] = [], tables: TableLayout[] = [];
  const start = source.length - content.length;
  const lines = sourceLines(source, start);
  const { starts, stop } = lines;
  if (env.offset) marks.push({ kind: 'metadata', from: 0, to: source.slice(0, start).trimEnd().length });
  const prefixes = new Map<number, number>();
  const base = (n: number) => prefixes.get(n) ?? starts[n] ?? source.length;
  const line = (n: number) => source.slice(base(n), stop(n));

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (!token.map) continue;
    const [first, end] = token.map;
    const from = starts[first]!, to = stop(end - 1);
    if (token.type === 'inline') {
      const children = token.children ?? [];
      if (!children.some(child => tracking.positions!.has(child))) continue;
      const absolute = offsets(token.content, first, line, base);
      inlineMarks(token, tracking.positions!, absolute, marks, (child, span) => {
        const standalone = child.type === 'image' && token.level === 1 && children.length === 1 &&
          tokens[i - 1]?.type === 'paragraph_open';
        if (!standalone && /[\r\n]/.test(source.slice(span.from, span.to))) return;
        blocks.push({
          from: standalone ? from : span.from, to: standalone ? to : span.to,
          kind: child.type === 'image' ? 'image' : 'math', editAt: span.editAt!,
          inline: !standalone, html: renderer.renderTokens([child], env),
        });
      });
    } else if (token.type === 'heading_open') {
      const setext = token.markup[0] !== '#';
      const at = base(first);
      const opening = setext ? '' : line(first).match(/^\s*#+[ \t]*/)?.[0] ?? '';
      const closing = setext ? base(end - 1) : to - (line(first).slice(opening.length).match(/(?:^|[ \t]+)#+[ \t]*$/)?.[0].length ?? 0);
      const openEnd = at + opening.length;
      marks.push({ kind: 'heading', from: at, to, openEnd, closeStart: closing, level: Number(token.tag[1]), setext });
      prefixes.set(first, openEnd);
    } else if (token.type === 'blockquote_open') {
      for (let n = first; n < end; n++) {
        const marker = line(n).match(/^[ \t]*>[ \t]?/)?.[0];
        if (!marker) continue;
        const at = base(n), next = at + marker.length;
        marks.push({ kind: 'quote', from: at, to: next });
        prefixes.set(n, next);
      }
    } else if (token.type === 'list_item_open') {
      const at = base(first), raw = line(first);
      const marker = token.info + token.markup;
      const index = raw.indexOf(marker);
      if (!marker || index < 0) continue;
      const begin = at + index, next = begin + marker.length;
      const checkbox = tokens[i + 2]?.type === 'inline' &&
        tokens[i + 2]?.children?.find(child => child.type === 'checkbox_input');
      const body = next + (raw.slice(index + marker.length).match(/^[ \t]*/)?.[0].length ?? 0);
      if (checkbox) {
        marks.push({ kind: 'task', from: begin, to: body + 3, checked: !!checkbox.attrGet('checked') });
      } else marks.push({ kind: token.info ? 'ordered' : 'bullet', from: begin, to: next });
      prefixes.set(first, body);
    } else if (token.type === 'hr') {
      marks.push({ kind: 'rule', from: base(first), to });
    } else if (token.type === 'code_block') {
      marks.push({ kind: 'indented', from: base(first), to });
    } else if (token.type === 'fence') {
      marks.push({ kind: 'fence', from: base(first), to, closed: isClosedFence(token), closingFrom: base(end - 1) });
      const language = token.info.trim().split(/\s+/, 1)[0]!;
      const html = language && options.markdown?.highlight?.(token.content, language, '');
      if (html) codeColors(html, token.content, offsets(token.content, first + 1, line, base), marks);
    } else if (token.level === 0 && (
      token.type === 'table_open' || token.type === 'math_block' ||
      (token.type === 'dp_component' && token.meta?.closed) || (token.type === 'apidoc' && token.info)
    )) {
      const begin = i;
      if (token.type === 'table_open') {
        const table = tableLayout(source, from, to);
        if (table) tables.push(table);
        let row = -1, col = 0;
        while (i + 1 < tokens.length && tokens[i]!.type !== 'table_close') {
          const part = tokens[++i]!;
          if (part.type === 'tr_open') { row++; col = 0; }
          if (part.type !== 'inline') continue;
          const cell = table?.rows[row]?.cells[col++];
          if (!cell || !part.children?.length) continue;
          const raw = source.slice(cell.anchor, cell.head);
          const locations = [cell.anchor];
          for (let n = 0; n < raw.length; n++) {
            if (raw[n] === '\\' && raw[n + 1] === '|') n++;
            locations.push(cell.anchor + n + 1);
          }
          inlineMarks(part, tracking.positions!, pos => locations[pos] ?? -1, marks);
        }
      }
      blocks.push({ from, to, ...blockTarget(token, source, lines), inline: false,
        html: renderer.renderTokens(tokens.slice(begin, i + 1), env) });
    }
  }
  marks.sort((a, b) => a.from - b.from || b.to - a.to);
  return { headings: env.headings, blocks, marks, tables };
}
