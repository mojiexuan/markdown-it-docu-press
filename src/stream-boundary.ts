import type { Token } from "markdown-it";
import { isClosedFence } from "./components.js";

// Token maps use normalized line numbers. Preserve raw offsets, including split CRLFs.
export function splitAt(source: string, tokens: Token[], level = 0): [number, number] {
  const newline = /\r\n?|\n/g;
  let seen = 0, last = 0, position = 0;
  let split: [number, number] = [0, 0];
  let previous: Token | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.level !== level || token.nesting === -1 || !token.map) continue;
    const line = token.map[0];
    if (previous && line > 0) {
      // Maps are in source order. Advance to the current line instead of
      // allocating an offset array for the entire block (including code).
      if (line < seen) return [0, 0];
      while (seen < line) {
        last = position;
        if (!newline.test(source)) return [0, 0];
        position = newline.lastIndex;
        seen++;
      }
      const blank = /^[ \t\r\n]*$/.test(source.slice(last, position));
      // An incomplete line can still turn into a list marker, an indented
      // continuation, a table divider or a setext heading. Keep its parent.
      // Reference definitions produce no tokens. When they occupy a gap
      // between blocks, the following line can be a paragraph continuation
      // (even at four spaces of indentation). Keep that context until a
      // blank line or another independent block boundary.
      const adjacent = previous.map?.[1] === line;
      const fixed = previous.type === "heading_open" || previous.type === "hr"
        || previous.type === "fence" || previous.type === "dp_component";
      const complete = newline.test(source);
      newline.lastIndex = position;
      if ((fixed && (blank || (adjacent && complete))) || (blank && (previous.type === "paragraph_open" || complete))) {
        split = [position, i];
      }
    }
    previous = token;
  }
  if (previous && /(?:\r?\n)[ \t]*\r?\n$/.test(source)
    && (previous.type === "paragraph_open" || previous.type === "heading_open"
      || previous.type === "hr" || previous.type === "table_open"
      || (previous.type === "fence" && isClosedFence(previous))
      || (previous.type === "dp_component" && previous.meta?.closed))) {
    return [source.length, tokens.length];
  }
  return split;
}
