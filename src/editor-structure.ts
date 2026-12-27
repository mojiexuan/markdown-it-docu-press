import type { Token } from "markdown-it";
import { isClosedFence } from "./components.js";

interface Span { from: number; to: number }

// markdown-it normalizes line endings to LF. Keep the corresponding UTF-16
// positions in the original text, excluding the entire delimiter from each row.
export function sourceLines(source: string, from: number, to = source.length) {
  const starts = [from];
  for (let i = from; i < to; i++) {
    if (source[i] === "\r") {
      if (i + 1 < to && source[i + 1] === "\n") i++;
    } else if (source[i] !== "\n") continue;
    starts.push(i + 1);
  }
  const stop = (line: number) => {
    const next = starts[line + 1];
    if (next === undefined) return to;
    return next - (source[next - 1] === "\n" && source[next - 2] === "\r" ? 2 : 1);
  };
  return { starts, stop };
}

export interface TableLayout {
  rows: {
    line: Span;
    pipes: Span[];
    cells: (Span & { anchor: number; head: number })[];
  }[];
  divider: Span;
  align: ("left" | "center" | "right")[];
}

function tableRow(text: string, from: number): TableLayout["rows"][number] | undefined {
  const line = { from, to: from + text.length };
  const pipes: Span[] = [];
  for (let i = 0; i < text.length; i++) {
    // Match markdown-it's escapedSplit: a backslash immediately before a pipe protects it.
    if (text[i] === "|" && text[i - 1] !== "\\") pipes.push({ from: from + i, to: from + i + 1 });
  }
  const first = pipes[0], last = pipes[pipes.length - 1];
  const left = first && !text.slice(0, first.from - from).trim() ? first.to : from;
  const right = last && !text.slice(last.to - from).trim() ? last.from : line.to;
  const cells: TableLayout["rows"][number]["cells"] = [];
  let start = left;
  for (const end of [...pipes.filter(p => p.from >= left && p.from < right).map(p => p.from), right]) {
    if (end < start) return;
    const raw = text.slice(start - from, end - from);
    const value = raw.trim();
    const anchor = start + (value ? raw.indexOf(value) : Math.floor(raw.length / 2));
    // Include delimiters in the editable area; the selection only covers cell content.
    const a = start === left ? from : start;
    const b = end === right ? line.to : end + 1;
    if (a === b) return;
    cells.push({ from: a, to: b, anchor, head: anchor + value.length });
    start = end + 1;
  }
  return { line, pipes, cells };
}

/** UTF-16 ranges within an already parsed, top-level table. Keep uneven rows as source. */
export function tableLayout(source: string, from: number, to: number): TableLayout | undefined {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > source.length || from >= to) return;
  if (from === 0 && source[0] === "\uFEFF") from++;
  const { starts, stop } = sourceLines(source, from, to);
  if (starts[1] === undefined) return;
  const divider = { from: starts[1], to: stop(1) };
  const separator = source.slice(divider.from, divider.to);
  const columns = separator.trim().replace(/^\||\|$/g, "").split("|").map(s => s.trim());
  if (columns.some(s => !/^:?-+:?$/.test(s))) return;
  const align: TableLayout["align"] = columns.map(s =>
    s.endsWith(":") ? s.startsWith(":") ? "center" : "right" : "left");
  const rows: TableLayout["rows"] = [];
  for (const [i, pos] of starts.entries()) {
    if (i === 1 || pos === to) continue;
    const row = tableRow(source.slice(pos, stop(i)), pos);
    if (!row || row.cells.length !== align.length) return;
    rows.push(row);
  }
  return { rows, divider, align };
}

const opener = /^( {0,3})(`{3,}|~{3,}|:{3,}|\$\$[ \t]*$)/;

export function mayOpenFence(line: string) {
  return opener.test(line.replace(/^\uFEFF|(?:\r\n?|\n)$/g, ""));
}

/** Return the missing closing marker at the end of a block opener. */
export function closingFence(
  source: string, at: number, tokens: Token[],
): { indent: string; marks: string } | undefined {
  if (at !== source.length && source[at] !== "\n" && source[at] !== "\r") return;
  const lines = source.slice(0, at).split(/\r\n?|\n/);
  const target = lines.length - 1;
  const match = opener.exec(lines[target]!);
  if (!match) return;
  const indent = match[1]!, marks = match[2]!.trimEnd();

  function needsClose(blocks: Token[]): boolean {
    for (const token of blocks) {
      if (!token.map) continue;
      const [first, end] = token.map;
      if (first > target) break;
      if (first === target && token.markup === marks) {
        if (token.type === "fence") return !isClosedFence(token);
        if (token.type === "dp_component" || token.type === "dp_open") return !token.meta?.closed;
      }
      if (token.type === "dp_component" && target < end) return needsClose(token.children ?? []);
      // KaTeX emits math_block for completed equations. A pending opener is still
      // paragraph text; ignore markers in literal blocks and inline code spans.
      if (token.type !== "inline" || !token.content.includes("$$")) continue;
      if (token.children?.length && !token.children.some(t => t.type === "text" && t.content.includes("$$"))) continue;
      for (let i = first; i < end && i <= target; i++) {
        const text = lines[i]!.trim();
        if (text.startsWith("$$") && !text.slice(2).endsWith("$$")) return i === target && marks === "$$";
      }
    }
    return false;
  }
  if (needsClose(tokens)) return { indent, marks };
}
