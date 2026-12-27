import { createMarkdown, type MarkdownIt, type MarkdownOptions } from "./index.js";
import type { EditorMark } from "./editor.js";
import { installInlineRanges } from "./inline-ranges.js";

const markers = {
  heading: /^#{1,6}(?:[ \t]+|$)/,
  quote: /^> ?/,
  bullet: /^[-+*] (?!\[[ xX]\] )/,
  ordered: /^\d+[.)] /,
  task: /^[-+*] \[[ xX]\] /,
};
const listMarker = /^(?:[-+*]|\d+[.)]) (?:\[[ xX]\] )?/;

export function headingPrefix(line: string): string {
  return line.match(markers.heading)?.[0] ?? "";
}

export function formatLines(source: string, kind: keyof typeof markers): string {
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const lines = source.slice(bom.length).split(/(\r\n?|\n)/);
  const marker = markers[kind];
  const remove = lines.every((line, i) => i % 2 === 1 || marker.test(line));
  return bom + lines.map((line, i) => {
    if (i % 2) return line; // Preserve each original newline, including mixed endings.
    if (kind === "heading") {
      const level = headingPrefix(line).trim().length;
      return (level >= 3 ? "" : "#".repeat(level + 1) + " ") + line.replace(marker, "");
    }
    if (remove) return line.replace(marker, "");
    if (kind === "quote") return "> " + line;
    const prefix = kind === "ordered" ? (i / 2 + 1) + ". " : kind === "task" ? "- [ ] " : "- ";
    return prefix + line.replace(listMarker, "");
  }).join("");
}

/** Return the unwrapped text or a pair of delimiters for the selected content. */
export function formatSurround(source: string, from: number, to: number, marker: string, block = false) {
  const text = source.slice(from, to);
  let padding = "";
  if (marker === "`") {
    const wrapped = block ? /^(`{3,})(?:\r\n?|\n)([\s\S]*?)(?:\r\n?|\n)\1$/ : /^(`+)(?!`)(.+?)(?<!`)\1$/;
    const match = text.match(wrapped);
    if (match) return { from, to, text: match[2]! };
    let size = block ? 3 : 1;
    for (const run of text.matchAll(/`+/g)) size = Math.max(size, run[0].length + 1);
    marker = "`".repeat(size);
    if (!block && /^`|`$/.test(text)) padding = " ";
  }
  const edge = block ? source.match(/\r\n?|\n/)?.[0] ?? "\n" : padding;
  const left = marker + (block && marker === ":::" ? " tip" : "") + edge;
  const right = edge + marker;
  const start = from - left.length, end = to + right.length;
  // An italic toggle inside bold adds a third asterisk. The next toggle removes it.
  const bold = marker === "*" && /(?:^|[^*])\*\*$/.test(source.slice(Math.max(0, from - 3), from));
  if (!bold && start >= 0 && source.slice(start, from) === left && source.slice(to, end) === right) {
    return { from: start, to: end, text };
  }
  const selectedBold = marker === "*" && /^\*\*[^*]/.test(text) && text.endsWith("**");
  if (!selectedBold && text.length > left.length + right.length && text.startsWith(left) && text.endsWith(right)) {
    return { from, to, text: text.slice(left.length, -right.length) };
  }
  return { left, right };
}

function inlineParser(options: MarkdownOptions) {
  let parser!: { md: MarkdownIt; ranges: ReturnType<typeof installInlineRanges> };
  createMarkdown({
    ...options,
    setup(md) {
      options.setup?.(md);
      parser = { md, ranges: installInlineRanges(md) };
    },
  });
  return parser;
}

const defaults: MarkdownOptions = {};
const parsers = new WeakMap<MarkdownOptions, ReturnType<typeof inlineParser>>();

/** Parse only the selected lines. A literal code span blocks link editing. */
export function linkAt(source: string, from: number, to: number, image: boolean, options = defaults) {
  if (!source.includes("[")) return;
  if (!parsers.has(options)) parsers.set(options, inlineParser(options));
  const { md, ranges } = parsers.get(options)!;
  const contains = (a: number, b: number) => a <= from && b >= to && from < b && to > a;
  let open;
  for (const token of md.parseInline(source, {})[0]?.children ?? []) {
    const span = ranges.get(token);
    if (!span) continue;
    if (token.type === "code_inline" && span.from < from && to < span.to) return false;
    if (image && token.type === "image" && contains(span.from, span.to)) {
      return { from: span.from, to: span.to, label: token.content };
    }
    if (image) continue;
    if (token.type === "link_open" && !token.markup) open = span;
    if (token.type === "link_close" && open) {
      if (contains(open.from, span.to)) {
        return { from: open.from, to: span.to, label: source.slice(open.to, span.from) };
      }
      open = undefined;
    }
  }
}

/** Continue a parsed quote/list or remove the innermost prefix on an empty item. */
export function prefixEdit(
  line: string, offset: number, at: number, backspace: boolean, marks: readonly EditorMark[],
) {
  if (at <= offset || !/^[ \t]*(?:[-+*>]|\d+[.)])/.test(line)) return;
  let prefix: EditorMark | undefined;
  for (const mark of marks) {
    if (mark.from > at) break;
    if (mark.from < offset || mark.to > at) continue;
    if (mark.kind === "bullet" || mark.kind === "ordered" || mark.kind === "task" || mark.kind === "quote") {
      prefix = mark;
    }
  }
  if (!prefix) return;
  const start = prefix.from - offset;
  const quote = prefix.kind === "quote";
  // An empty task is still a normal list item until a label has been entered.
  const pattern = /^(\d{1,9}[.)]|[-+*])([ \t]+|$)(?:\[[xX ]\]([ \t]+|$))?/;
  const match = quote ? undefined : pattern.exec(line.slice(start));
  if (!quote && !match) return;
  const end = match ? start + match[0].length : prefix.to - offset;
  const cursor = at - offset;
  if (cursor < end) return;
  if (backspace || !line.slice(end).trim()) {
    if (backspace && cursor !== end) return;
    return { from: prefix.from, insert: "" };
  }
  let next = line.slice(0, start);
  if (match) {
    const marker = match[1]!;
    const number = marker.slice(0, -1);
    next += number ? String(Number(number) + 1).padStart(number.length, "0") + marker.slice(-1) : marker;
    next += match[2] || " ";
    if (match[3] !== undefined) next += "[ ]" + (match[3] || " ");
  } else next += line.slice(start, end);
  return { from: at, insert: "\n" + next };
}
