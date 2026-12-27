import type { MarkdownIt, Token } from "markdown-it";
import type { BlockCursor } from "./stream-block.js";

// A single-line paragraph trims only ASCII spaces and tabs. A later word
// brings those characters back, even if they arrived in several deltas.
function textEnd(text: string) {
  let end = text.length;
  while (text[end - 1] === " " || text[end - 1] === "\t") end--;
  return end;
}

/** Append literal prose without retaining the paragraph's inline token tree. */
export function resumeParagraph(md: MarkdownIt, source: string, tokens: Token[], html: string): BlockCursor | undefined {
  const close = "</p>\n";
  const inline = tokens[1];
  if (md.options.html || md.options.linkify || md.options.typographer
    || tokens.length !== 3 || tokens[0]?.type !== "paragraph_open" || inline?.type !== "inline"
    || tokens[2]?.type !== "paragraph_close" || !html.endsWith(close) || /[\r\n]/.test(source)) return;

  // A reference, component, rule or ordered marker can still take over the
  // entire line. The last delimiter's flanking can also change at a split
  // surrogate pair, so defer that boundary to markdown-it.
  if (/^(?:[:\[]|--$|\d{1,9}$)/.test(inline.content) || /[\\*_~][\uD800-\uDBFF]?$/.test(source)) return;

  const label = source.includes("]");
  let angle = source.includes("<");
  let entity = source.includes("&");
  let spaces = source.slice(textEnd(source));
  // Reuse the parser's literal text for plain prose. Slicing the rendered
  // HTML here would keep a second flattened copy of a long paragraph alive.
  let prefix = inline.children?.length === 1 && inline.children[0]!.type === "text"
    ? md.renderer.render(tokens.slice(0, 2), md.options, {}) : html.slice(0, -close.length);
  return {
    advance(_, delta) {
      // A closer may complete a link, autolink or entity from a prior push.
      if (/[\r\n\\*_~`[\]]/.test(delta) || (label && delta.includes(")"))) return;
      angle ||= delta.includes("<");
      entity ||= delta.includes("&");
      if ((angle && delta.includes(">")) || (entity && delta.includes(";"))) return;

      const end = textEnd(delta);
      const text = end ? spaces + delta.slice(0, end).replace(/\0/g, "\uFFFD") : "";
      spaces = end ? delta.slice(end) : spaces + delta;
      // Reuse the exact string on whitespace-only updates. Rebuilding it
      // would force a full equality comparison to detect the empty patch.
      if (text) {
        prefix += md.utils.escapeHtml(text);
        html = prefix + close;
      }
      return { html, parsedLength: delta.length, edit: { kind: "paragraph", text } };
    },
  };
}
