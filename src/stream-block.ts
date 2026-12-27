import type { Env, MarkdownIt, Token } from "markdown-it";
import { isClosedFence } from "./components.js";
import { resumeContainer } from "./stream-container.js";
import { resumeList } from "./stream-list.js";
import { resumeParagraph } from "./stream-paragraph.js";
import { resumeTable } from "./stream-table.js";

/** Optional edit inside the single mutable block. The normal HTML patch remains complete. */
export type BlockPatch =
  | { readonly kind: "table" | "list"; readonly retain: number; readonly rows: string }
  | { readonly kind: "code" | "paragraph"; readonly text: string }
  | { readonly kind: "container"; readonly depth: number; readonly retain: number; readonly html: string };

export interface BlockCursor {
  /** Include attempted suffix parses in the cost of a fallback. */
  readonly attempted?: number;
  advance(source: string, delta: string): { html: string; parsedLength: number; edit: BlockPatch } | undefined;
}

// markdown-it withholds the indentation on a final whitespace-only line.
// Leave those characters in the source until text or a newline arrives.
function bodyEnd(text: string) {
  let end = text.length;
  while (text[end - 1] === " " || text[end - 1] === "\t") end--;
  return text[end - 1] === "\n" || text[end - 1] === "\r" ? end : text.length;
}

// Only unindented native fences have literal append-only bodies. A possible
// closing delimiter always goes through markdown-it, including split markers.
function fenceCursor(md: MarkdownIt, source: string, token: Token, html: string): BlockCursor | undefined {
  const close = "</code></pre>\n";
  // An info string with a pipe can still become a table header on line two.
  if (token.info.includes("|") || !source.startsWith(token.markup) || !/[\r\n]/.test(source) || isClosedFence(token)
    || !html.endsWith(close)) return;
  const marker = token.markup[0]!;
  let offset = bodyEnd(source);
  let prefix = html.slice(0, -close.length);
  return {
    advance(next) {
      const end = bodyEnd(next);
      const skip = next[offset - 1] === "\r" && next[offset] === "\n" ? 1 : 0;
      const delta = next.slice(offset + skip, end);
      if (delta.includes(marker)) return;
      const text = delta.replace(/\r\n?/g, "\n").replace(/\0/g, "\uFFFD");
      prefix += md.utils.escapeHtml(text);
      offset = end;
      return { html: prefix + close, parsedLength: delta.length, edit: { kind: "code", text } };
    },
  };
}

export function resumeBlock(md: MarkdownIt, source: string, tokens: Token[], env: Env,
  html: string, nativeFences: boolean, nativeContainers: boolean): BlockCursor | undefined {
  const first = tokens[0];
  if (!first) return;
  if (first.type === "paragraph_open") return resumeParagraph(md, source, tokens, html);
  if (first.type === "dp_component" && nativeContainers) return resumeContainer(md, source, tokens, env, html);
  if (first.type === "fence" && tokens.length === 1 && nativeFences) {
    return fenceCursor(md, source, first, html);
  }
  const kind = first.type === "table_open" ? "table" : "list";
  const cursor = kind === "table" ? resumeTable(md, source, tokens, env) : resumeList(md, source, tokens);
  if (!cursor) return;
  return {
    get attempted() { return cursor.attempted; },
    advance(next) {
      const result = cursor.advance(next);
      if (!result) return;
      const { html, parsedLength, retain, rows } = result;
      return { html, parsedLength, edit: { kind, retain, rows } };
    },
  };
}
