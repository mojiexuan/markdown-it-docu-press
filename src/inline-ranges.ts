import type { MarkdownIt, StateInline, Token } from "markdown-it";

/** Half-open UTF-16 offsets within the enclosing inline token's content. */
export type InlineRange = { from: number; to: number; editAt?: number };

function imageEditAt(md: MarkdownIt, src: string, token: Token, from: number, to: number) {
  // The image's content is the raw label, including escapes and nested markup.
  const afterLabel = from + token.content.length + 3;
  if (afterLabel >= to || src[afterLabel] !== "(") return to - 1;
  let start = afterLabel + 1;
  while (start < to - 1 && /[ \t\n]/.test(src[start]!)) start++;
  const url = md.helpers.parseLinkDestination(src, start, to - 1);
  if (!url.ok) return start;
  return src[start] === "<" ? url.pos - 1 : url.pos;
}

/** Record existing rules' consumption without replaying them or changing tokens. */
export function installInlineRanges(md: MarkdownIt): WeakMap<Token, InlineRange> {
  const ranges = new WeakMap<Token, InlineRange>();
  const marks = new WeakMap<Token, number>();
  const breaks = new WeakMap<Token, number>();
  let frame: { from: number; count: number; pending: number; labelEnd: number };

  function finish(state: StateInline) {
    const { from, count, pending, labelEnd } = frame;
    const { tokens, pos: to, src } = state;
    if (from < 0 || tokens.length === count) return;
    const last = tokens[tokens.length - 1]!;
    switch (last.type) {
      case "text":
        if (src[from] === "*" || src[from] === "_" || src[from] === "~") {
          for (let i = count + (pending ? 1 : 0); i < tokens.length; i++) marks.set(tokens[i]!, from);
        }
        break;
      case "softbreak":
      case "hardbreak":
        breaks.set(last, to);
        break;
      case "code_inline":
        ranges.set(last, { from, to });
        break;
      case "math_inline":
        ranges.set(last, { from, to, editAt: to - (src[from] === "\\" ? 2 : 1) });
        break;
      case "image":
        ranges.set(last, { from, to, editAt: imageEditAt(md, src, last, from, to) });
        break;
      case "link_close": {
        if (last.markup === "linkify") {
          // The inline rule starts at ':' and takes the scheme out of pending text.
          const start = from - pending + (tokens.length - count > 3 ? tokens[count]!.content.length : 0);
          ranges.set(tokens[tokens.length - 3]!, { from: start, to: start });
          ranges.set(last, { from: to, to });
        } else if (last.markup === "autolink" || labelEnd >= 0) {
          const open = tokens[count + (pending ? 1 : 0)];
          if (open?.type !== "link_open") return;
          ranges.set(open, { from, to: from + 1 });
          ranges.set(last, { from: last.markup === "autolink" ? to - 1 : labelEnd, to });
        }
        break;
      }
    }
  }

  // A non-silent step ends at the start of the next step, or at the end of
  // tokenize(). Link labels and image alt text recursively reuse the same state.
  const tokenize = md.inline.tokenize;
  md.inline.tokenize = function (state) {
    const outer = frame;
    if (outer) outer.labelEnd = state.posMax;
    frame = { from: -1, count: 0, pending: 0, labelEnd: -1 };
    try {
      tokenize.call(this, state);
      finish(state);
    } finally {
      frame = outer;
    }
  };
  md.inline.ruler.before("text", "dp_inline_ranges", (state, silent) => {
    if (!silent) {
      finish(state);
      frame.from = state.pos;
      frame.count = state.tokens.length;
      frame.pending = state.pending.length;
    }
    return false;
  });

  // Strong consumes two one-character tokens. Strike may move an unmatched
  // tilde after a closer. Use the final order before text fragments are joined.
  md.inline.ruler2.before("fragments_join", "dp_delimiter_ranges", ({ tokens }) => {
    let previous = -1, cursor = 0;
    for (const token of tokens) {
      const start = marks.get(token);
      if (start === undefined) continue;
      if (start !== previous) cursor = previous = start;
      if (token.type === "text") cursor += token.content.length;
      else {
        ranges.set(token, { from: cursor, to: cursor + token.markup.length });
        cursor += token.markup.length;
      }
    }
  });

  // The core linkifier also splits plain text into bare domains and emails.
  // Their delimiters are empty. Count raw escapes and skip trimmed line breaks.
  md.core.ruler.after("linkify", "dp_linkify_ranges", state => {
    if (!md.options.linkify) return;
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      if (!block.children.some(t => t.markup === "linkify" && !ranges.has(t))) continue;
      let cursor = 0;
      for (const [i, token] of block.children.entries()) {
        const end = ranges.get(token)?.to ?? breaks.get(token);
        if (end !== undefined) cursor = end;
        else if (token.type === "link_open" && token.markup === "linkify") {
          const text = block.children[i + 1], close = block.children[i + 2];
          if (text?.type !== "text" || close?.type !== "link_close") continue;
          // Link text may have been decoded (percent escapes or IDNs).
          const href = String(token.attrGet("href") ?? "");
          const raw = [text.content, href, href.replace(/^(?:mailto:|http:\/\/)/i, "")]
            .find(value => value && block.content.startsWith(value, cursor));
          if (raw) {
            ranges.set(token, { from: cursor, to: cursor });
            const to = cursor + raw.length;
            ranges.set(close, { from: to, to });
          }
        } else if (token.type === "text_special") cursor += token.markup.length;
        else if (token.type === "checkbox_input") cursor = 4;
        else cursor += token.content.length;
      }
    }
  });
  return ranges;
}
