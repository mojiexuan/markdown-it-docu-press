import type { Env, MarkdownIt, StateBlock } from "markdown-it";

export interface DirectiveContext {
  /** Body between the start and end lines, without HTML escaping. */
  readonly source: string;
  readonly env: Env;
  readonly className: string;
  readonly escapeHtml: (value: string) => string;
}

export interface DirectiveOptions {
  /** Override the outer CSS class. */
  className?: string;
  /** Called for invalid data or a failed renderer. Incomplete blocks are normal. */
  onError?: (error: unknown, context: DirectiveContext) => void;
}

function matches(state: StateBlock, line: number, marker: string): boolean {
  const start = state.bMarks[line]! + state.tShift[line]!;
  return state.src.startsWith(marker, start)
    && state.src.slice(start, state.eMarks[line]).trimEnd() === marker;
}

/** Like a fence, an unfinished directive stays a single block as new text arrives. */
export function registerDirective(
  md: MarkdownIt,
  type: string,
  marker: string,
  options: DirectiveOptions,
  render: (context: DirectiveContext) => string,
): void {
  const open = `@${marker}Start`;
  const close = `@${marker}End`;
  const { escapeHtml } = md.utils;

  md.block.ruler.before("fence", type, (state, start, end, silent) => {
    if (state.sCount[start]! - state.blkIndent >= 4 || !matches(state, start, open)) return false;
    if (silent) return true;

    let line = start + 1;
    let closed = false;
    for (; line < end; line++) {
      const indent = state.sCount[line]! - state.blkIndent;
      if (indent < 0 && !state.isEmpty(line)) break;
      if (indent < 4 && matches(state, line, close)) {
        closed = true;
        break;
      }
    }

    const token = state.push(type, "", 0);
    token.markup = open;
    token.info = closed ? close : "";
    token.content = state.getLines(closed ? start + 1 : start, line, state.blkIndent, false);
    state.line = closed ? line + 1 : line;
    token.map = [start, state.line];
    return true;
  }, { alt: ["paragraph", "reference", "blockquote", "list"] });

  md.renderer.rules[type] = (tokens, index, _options, env = {}) => {
    const token = tokens[index]!;
    const source = token.content;
    if (!token.info) return `<pre><code>${escapeHtml(source)}</code></pre>\n`;

    const context = { source, env, className: options.className ?? type, escapeHtml };
    try {
      return render(context) + "\n";
    } catch (error) {
      options.onError?.(error, context);
      return `<pre><code>${escapeHtml(open + "\n" + source + "\n" + close)}</code></pre>\n`;
    }
  };
}
