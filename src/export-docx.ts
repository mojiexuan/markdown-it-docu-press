import {
  AlignmentType, BorderStyle, Document, DocumentGridType, HeadingLevel, LevelFormat, LineRuleType, Packer,
  PageOrientation, Paragraph, Table, TableCell, TableLayoutType, TableRow, WidthType,
  type IParagraphOptions, type NumberingDefinition, type ParagraphChild,
} from "docx";
import { parseFragment } from "parse5";
import type { ExportInput } from "./export-types.js";
import { attr, children, codeLines, fonts, has, Inlines, palette, visible, type Element, type Node, type Style } from "./export-word-inline.js";

const twips = (mm: number) => Math.round(mm * 1440 / 25.4);
const dxa = (size: number) => ({ size, type: WidthType.DXA });
const edge = (color: string, size = 5) => ({ color, size, style: BorderStyle.SINGLE });
const headings = [
  HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
];
const headingScale = [2, 1.5, 1.22, 1.05, 1.05, 1.05];
const blocks = /^(address|article|aside|blockquote|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|ul)$/;
const pageBreak = /(?:^|;)\s*(?:page-)?break-before\s*:\s*(?:page|always)\b/i;

interface Context {
  left: number;
  marker?: string;
  center?: boolean;
  withCaption?: boolean;
  list?: { reference: string; level: number; used: boolean; keepNext: boolean };
}

function marker(el: Element) {
  const name = (attr(el, "class") ?? "") + " " + (attr(el, "data-type") ?? "");
  if (/\btip\b/.test(name)) return palette.tip;
  if (/\bwarning\b/.test(name)) return palette.warning;
  if (/\bdanger\b|\bcaution\b/.test(name)) return palette.danger;
  if (/\bimportant\b/.test(name)) return palette.important;
  if (/\bdetails\b/.test(name) || el.tagName === "details") return palette.muted;
  return el.tagName === "blockquote" ? palette.border : palette.accent;
}

// Estimate wrapped text only to decide whether the row fits on a page. Word
// performs the actual layout, so we do not inject breaks based on line counts.
function countLines(cell: Element, pixels: number, fontSize: number) {
  let lines = 1, units = 0;
  function visit(nodes: Node[]) {
    for (const node of nodes) {
      if ("value" in node) {
        for (const char of node.value) {
          units += char.codePointAt(0)! > 255 ? 1 : .58;
          if (units * fontSize > pixels) { lines++; units = 1; }
        }
      } else if ("tagName" in node) {
        if (node.tagName === "br") { lines++; units = 0; }
        else if (node.tagName === "img" || node.tagName === "svg") lines += 12;
        else if (!has(node, "katex-html")) visit(node.childNodes);
      }
    }
  }
  visit(cell.childNodes);
  return lines;
}

function columns(row: Element) {
  return children(row).filter(n => n.tagName === "th" || n.tagName === "td");
}

/** The full renderer has already expanded components, references, math and
 * syntax highlighting. Walk that same fragment, never parse Markdown again. */
export async function toDOCX(input: ExportInput): Promise<Uint8Array> {
  const { fontSize, lineHeight, page } = input;
  const font = fonts(input.fontFamily), size = Math.round(fontSize * 1.5);
  const width = twips(page.width - 2 * page.margin);
  const height = twips(page.height - 2 * page.margin);
  const margin = twips(page.margin);
  const landscape = page.width > page.height;
  const inline = new Inlines(height / 15 * .8, input.missingImage);
  const line = Math.round(15 * fontSize * lineHeight);
  const body: (Paragraph | Table)[] = [];
  const config: NumberingDefinition[] = [];
  const bookmarks: ParagraphChild[] = [];
  let breakBefore = false;

  function paragraph(ctx: Context, runs: ParagraphChild[], props: IParagraphOptions = {}) {
    const list = ctx.list && !ctx.list.used ? ctx.list : undefined;
    if (list) list.used = true;
    body.push(new Paragraph({
      widowControl: true,
      wordWrap: true,
      spacing: { line, lineRule: LineRuleType.AT_LEAST, after: ctx.list ? 65 : size * 10 },
      ...(breakBefore && { pageBreakBefore: true }),
      ...((ctx.withCaption || ctx.list?.keepNext) && { keepNext: true }),
      ...(ctx.center && { alignment: AlignmentType.CENTER }),
      ...(ctx.marker && ctx.marker !== palette.border && { shading: { fill: palette.surface } }),
      ...(ctx.left && { indent: { left: ctx.left, ...(list && { hanging: 340 }) } }),
      ...(list && { numbering: { reference: list.reference, level: list.level } }),
      ...props,
      children: bookmarks.length ? [...bookmarks.splice(0), ...runs] : runs,
    }));
    breakBefore = false;
  }

  async function table(el: Element, ctx: Context) {
    const rows = children(el).flatMap(group => group.tagName === "tr" ? [group] :
      children(group).filter(row => row.tagName === "tr")).filter(row => columns(row).length);
    if (!rows.length) return;
    if (breakBefore || bookmarks.length) {
      paragraph(ctx, [], { keepNext: true, spacing: { line: 1, lineRule: LineRuleType.EXACT, after: 0 } });
    }
    const total = Math.max(1, width - ctx.left);
    const n = rows.reduce((max, row) => Math.max(max, columns(row).length), 1);
    const columnWidths = Array.from({ length: n }, (_, i) =>
      Math.round((i + 1) * total / n) - Math.round(i * total / n));
    const gap = Math.min(Math.round(fontSize * 13.4), Math.floor(total / (n * 8)));
    const vertical = Math.round(fontSize * 8.46); // 0.6em padding at 94% of the body size
    const cellLine = Math.round(line * .86);
    const output: TableRow[] = [];
    for (const row of rows) {
      const entries = columns(row);
      const header = entries.every(cell => cell.tagName === "th");
      let fits = true;
      const cells: TableCell[] = [];
      for (const [i, cell] of entries.entries()) {
        const pixels = Math.max(1, (columnWidths[i]! - 2 * gap) / 15);
        if (countLines(cell, pixels, fontSize) * cellLine > height * .72) fits = false;
        const align = /text-align:\s*(center|right)/i.exec(attr(cell, "style") ?? "")?.[1];
        const alignment = align === "right" ? AlignmentType.RIGHT : align === "center" ? AlignmentType.CENTER : AlignmentType.LEFT;
        const runs = await inline.runs(cell.childNodes, pixels, {
          size: Math.round(size * .95), ...(header && { bold: true, color: palette.heading }),
        });
        cells.push(new TableCell({
          width: dxa(columnWidths[i]!), ...(header ? { shading: { fill: palette.surface } } : output.length % 2 === 0 && { shading: { fill: "FAFAFB" } }),
          children: [new Paragraph({
            alignment, wordWrap: true, widowControl: false,
            spacing: { line: cellLine, lineRule: LineRuleType.AT_LEAST, after: 0 }, children: runs,
          })],
        }));
      }
      // A repeated heading should never occupy a whole page by itself.
      output.push(new TableRow({
        children: cells, ...(fits && { cantSplit: true }),
        ...(header && fits && { tableHeader: true, keepNext: output.length + 1 < rows.length }),
      }));
    }
    const border = edge(palette.border);
    body.push(new Table({
      rows: output, layout: TableLayoutType.FIXED, columnWidths, width: dxa(total),
      ...(ctx.left && { indent: dxa(ctx.left) }),
      margins: { top: vertical, bottom: vertical, left: gap, right: gap },
      borders: { top: border, bottom: border, left: border, right: border, insideHorizontal: border, insideVertical: border },
    }));
  }

  async function list(el: Element, ctx: Context) {
    const ordered = el.tagName === "ol", reference = "list" + config.length;
    const start = Number(attr(el, "start") ?? 1);
    const left = Math.min(Math.floor(width / 2), ctx.left + 380);
    const level = Math.min(8, (ctx.list?.level ?? -1) + 1);
    config.push({ reference, levels: [{
      level, start: Number.isSafeInteger(start) && start >= 0 ? start : 1,
      format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
      text: ordered ? "%" + (level + 1) + "." : "•",
      alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left, hanging: 340 } } },
    }] });
    const items = children(el).filter(item => item.tagName === "li");
    const compact = items.length <= 5 && items.every(item =>
      !children(item).some(n => blocks.test(n.tagName)) && countLines(item, (width - left) / 15, fontSize) <= 2);
    for (const [i, item] of items.entries()) {
      anchor(item);
      const task = has(item, "task-list-item");
      await walk(item.childNodes, { ...ctx, left: task ? ctx.left : left, list: { level, reference, used: !!task, keepNext: compact && i + 1 < items.length } });
    }
  }

  function anchor(el: Element) {
    const id = attr(el, "id");
    if (id) bookmarks.push(inline.bookmark(id));
    if (body.length && (has(el, "page-break") || pageBreak.test(attr(el, "style") ?? ""))) breakBefore = true;
  }

  async function block(el: Element, ctx: Context) {
    const tag = el.tagName;
    anchor(el);
    if (tag === "table") return table(el, ctx);
    if (tag === "ol" || tag === "ul") return list(el, ctx);
    if (tag === "hr") {
      return paragraph(ctx, [], { border: { bottom: edge(palette.border, 8) }, spacing: { after: 100 } });
    }
    if (tag === "pre") {
      const lines = codeLines(el, size);
      const short = lines.length * line < height * .5;
      for (const [index, runs] of lines.entries()) {
        paragraph(ctx, runs, {
          ...(index < lines.length - 1 && (short || index === 0 || index === lines.length - 2) && { keepNext: true }),
          shading: { fill: palette.surface },
          spacing: {
            line: Math.round(15 * fontSize * .9 * 1.65), lineRule: LineRuleType.AT_LEAST,
            after: index === lines.length - 1 ? size * 10 : 0, before: !index ? size * 8 : 0,
          },
        });
      }
      return;
    }
    if (tag === "blockquote" || tag === "details" || has(el, "dp-container") || has(el, "custom-container") || has(el, "markdown-alert")) {
      return walk(el.childNodes, { ...ctx, left: Math.min(Math.floor(width / 2), ctx.left + 320), marker: marker(el) });
    }
    if (tag === "figure") return walk(el.childNodes, {
      ...ctx, center: true, withCaption: children(el).some(n => n.tagName === "figcaption"),
    });
    const heading = /^h[1-6]$/.test(tag) ? Number(tag[1]) : 0;
    const title = tag === "summary" || tag === "dt" || has(el, "dp-code-name") || has(el, "custom-container-title") ||
      has(el, "dp-container-title") || has(el, "markdown-alert-title") || has(el, "apidoc-tab");
    if (heading || title) {
      const style: Style = {
        font, size: Math.round(size * (headingScale[heading - 1] ?? 1)),
        bold: true, color: heading ? palette.heading : ctx.marker ?? palette.accent,
      };
      const runs = await inline.runs(el.childNodes, (width - ctx.left) / 15, style);
      const section = heading === 2 && !ctx.left && body.length > 0 && !breakBefore;
      paragraph(ctx, runs, {
        ...(section && { border: { top: { ...edge(palette.border), space: Math.min(31, Math.round(size * .75)) } } }),
        ...(heading && { heading: headings[heading - 1]!, outlineLevel: heading - 1 }),
        keepNext: true, keepLines: true,
        spacing: {
          before: body.length && heading && !breakBefore ? Math.round(size * (section ? 26 : 18)) : 0,
          after: heading ? size * 10 : 90, line: 278, lineRule: LineRuleType.AUTO,
        },
      });
      return;
    }
    if (has(el, "katex-block") || tag === "figcaption") {
      return walk(el.childNodes, { ...ctx, center: true, withCaption: false });
    }
    await walk(el.childNodes, ctx);
  }

  async function walk(nodes: Node[], ctx: Context): Promise<void> {
    const pending: Node[] = [];
    async function flush() {
      if (!pending.length) return;
      const runs = await inline.runs(pending, (width - ctx.left) / 15);
      if (runs.length) paragraph(ctx, runs);
      pending.length = 0;
    }
    for (const node of nodes) {
      if ("tagName" in node) {
        if (!visible(node)) continue;
        if (blocks.test(node.tagName)) {
          await flush();
          await block(node, ctx);
          continue;
        }
      } else if (!("value" in node) || (!pending.length && !node.value.trim())) continue;
      pending.push(node);
    }
    await flush();
  }

  // XML 1.0 cannot encode C0 control characters other than CR, LF and TAB.
  const unsafe = /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g;
  const fragment = parseFragment(input.body.replace(unsafe, ""));
  await walk(fragment.childNodes, { left: 0 });
  if (!body.length) body.push(new Paragraph(""));
  // Word adds its own full-height paragraph after a final table. Supply a
  // minimal end mark ourselves so a nearly full sheet has no blank successor.
  if (body[body.length - 1] instanceof Table) {
    body.push(new Paragraph({
      run: { size: 2, vanish: true }, widowControl: false,
      spacing: { line: 1, lineRule: LineRuleType.EXACT, before: 0, after: 0 },
    }));
  }
  const sizeW = twips(landscape ? page.height : page.width), sizeH = twips(landscape ? page.width : page.height);
  const doc = new Document({
    title: input.title.replace(unsafe, ""), creator: "DocuPress", numbering: { config },
    styles: { default: { document: {
      run: { font, size, color: palette.text, snapToGrid: false, language: { eastAsia: "zh-CN" } },
      paragraph: { spacing: { line, lineRule: LineRuleType.AT_LEAST }, widowControl: true },
    } } },
    sections: [{
      properties: {
        grid: { type: DocumentGridType.DEFAULT },
        page: {
          size: { width: sizeW, height: sizeH, orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
          margin: { top: margin, bottom: margin, left: margin, right: margin, header: 0, footer: 0, gutter: 0 },
        },
      },
      children: body,
    }],
  });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
