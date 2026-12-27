import type { Env, MarkdownIt, Token } from "markdown-it";

export interface TableCursor {
  attempted: number;
  advance(source: string): {
    html: string;
    parsedLength: number;
    /** Number of complete data rows that can keep their DOM nodes. */
    retain: number;
    /** Replacement data rows, including the newline after each </tr>. */
    rows: string;
  } | undefined;
}

// Only accept a single table consuming every source line. In particular, a
// trailing blank can end the table without producing a second block token.
function layout(source: string, tokens: Token[], env: Env) {
  const table = tokens[0];
  if (table?.type !== "table_open" || table.map?.[0] !== 0 || env.references
    || !env.tableCellBudget || tokens[tokens.length - 1]?.type !== "table_close") return;

  const newline = /\r\n?|\n/g;
  let headerEnd = 0;
  let offset = 0;
  let lines = 0;
  while (newline.exec(source)) {
    offset = newline.lastIndex;
    if (++lines === 2) headerEnd = offset;
  }
  const partial = offset < source.length;
  if (!headerEnd || table.map[1] !== lines + Number(partial)) return;

  const first = tokens.findIndex(t => t.type === "tbody_open") + 1;
  const close = tokens.length - 2;
  if (!first || tokens[close]?.type !== "tbody_close") return;
  let split = close;
  if (partial) {
    while (split >= first && tokens[split]!.type !== "tr_open") split--;
    if (split < first) return;
  }
  return { headerEnd, offset, first, split, close, complete: lines - 2, budget: env.tableCellBudget };
}

/** Use only with native, block-local rendering and no prior reference definitions. */
export function resumeTable(md: MarkdownIt, source: string, tokens: Token[], env: Env): TableCursor | undefined {
  const part = layout(source, tokens, env);
  if (!part || !part.complete) return;
  const prefix = md.renderer.render(tokens.slice(0, part.split), md.options, env);
  const footer = md.renderer.render(tokens.slice(part.close), md.options, env);
  return cursor(md, source.slice(0, part.headerEnd), prefix, footer, part.offset, part.complete, part.budget);
}

// Keep rendered rows and offsets only. The table's full token tree can be
// collected even when the stream remains open for a long time.
function cursor(md: MarkdownIt, header: string, prefix: string, footer: string,
  offset: number, complete: number, budget: number): TableCursor {
  return {
    attempted: 0,
    advance(source) {
      this.attempted = 0;
      let start = offset;
      if (source[start - 1] === "\r" && source[start] === "\n") {
        // A CRLF may be split between two deltas.
        if (++start === source.length) {
          offset = start;
          return { html: prefix + footer, parsedLength: 0, retain: complete, rows: "" };
        }
      }
      if (source[start] === "\n" || source[start] === "\r") return;

      // Reuse markdown-it for alignment, escaped pipes, inline markup and
      // block termination. Only the header and unfinished/new rows are parsed.
      const fragment = header + source.slice(start);
      this.attempted = fragment.length;
      const env: Env = { tableCellBudget: budget };
      const tokens = md.parse(fragment, env);
      const part = layout(fragment, tokens, env);
      if (!part) return;

      const fixed = md.renderer.render(tokens.slice(part.first, part.split), md.options, env);
      const pending = md.renderer.render(tokens.slice(part.split, part.close), md.options, env);
      const retain = complete;
      if (part.complete) {
        prefix += fixed;
        offset = start + part.offset - header.length;
        complete += part.complete;
        // A partial row can also have consumed cells. Conservatively count
        // them here. Reaching this lower bound falls back to an exact parse.
        budget = part.budget;
      }
      return { html: prefix + pending + footer, parsedLength: fragment.length, retain, rows: fixed + pending };
    },
  };
}
