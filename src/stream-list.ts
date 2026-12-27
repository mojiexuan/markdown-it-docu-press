import type { MarkdownIt, Token } from "markdown-it";

export interface ListCursor {
  attempted: number;
  advance(source: string): {
    html: string;
    parsedLength: number;
    retain: number;
    rows: string;
  } | undefined;
}

// Accept one unindented item per line. Reject possible block openers, tables,
// references and blank lines before parsing a suffix in isolation.
function scan(source: string, marker: string) {
  if (/[\[|]/.test(source)) return;
  const item = /(?:([-+*])|\d{1,9}([.)]))(?: ([^\r\n]*))?(?:\r\n?|\n|$)/y;
  let count = 0, offset = 0;
  while (item.lastIndex < source.length) {
    const start = item.lastIndex;
    const match = item.exec(source);
    if (!match) {
      // An ordered marker may arrive one digit at a time. Until the delimiter
      // arrives these digits are a lazy continuation of the previous item.
      if (count && (marker === "." || marker === ")") && /^\d{1,9}$/.test(source.slice(start))) break;
      return;
    }
    if ((match[1] ?? match[2]) !== marker) return;
    const body = match[3];
    if (!body && item.lastIndex < source.length) return;
    if (body && /^(?:[\s#>*+~`:_-]|\d{1,9}[.)](?:[ \t]|$))/.test(body)) return;
    offset = start;
    count++;
  }
  // Each completed item has li_open, hidden p_open, inline, p_close, li_close.
  if (count) return { offset, retain: count - 1, index: 1 + (count - 1) * 5 };
}

/** Resume a single tight list without retaining the parser's token tree. */
export function resumeList(md: MarkdownIt, source: string, tokens: Token[]): ListCursor | undefined {
  const first = tokens[0];
  if (first?.type !== "bullet_list_open" && first?.type !== "ordered_list_open") return;
  const marker = first.markup;
  const initial = scan(source, marker);
  if (!initial || tokens[initial.index]?.type !== "list_item_open") return;
  const render = (part: Token[]) => md.renderer.render(part, md.options, {});
  const close = render(tokens.slice(-1));
  let prefix = render(tokens.slice(0, initial.index));
  let { offset, retain } = initial;
  return {
    attempted: 0,
    advance(next) {
      this.attempted = 0;
      const tail = next.slice(offset);
      const split = scan(tail, marker);
      if (!split) return;
      this.attempted = tail.length;
      const parsed = md.parse(tail, {});
      if (parsed[split.index]?.type !== "list_item_open") return;
      const committed = render(parsed.slice(1, split.index));
      const pending = render(parsed.slice(split.index, -1));
      const rows = committed + pending;
      const result = { html: prefix + rows + close, parsedLength: tail.length, retain, rows };
      prefix += committed;
      offset += split.offset;
      retain += split.retain;
      return result;
    },
  };
}
