import {
  Bookmark, CheckBox, ExternalHyperlink, InternalHyperlink, TextRun,
  type IRunPropertiesOptions, type ParagraphChild,
} from "docx";
import type { DefaultTreeAdapterTypes as Tree } from "parse5";
import { wordBitmap, wordChart, wordMath } from "./export-word-media.js";

export type Element = Tree.Element;
export type Node = Tree.ChildNode;
export type Style = IRunPropertiesOptions;

export const palette = {
  text: "39393F", heading: "202024", muted: "66666F", accent: "BC4016", surface: "F6F6F8", border: "E3E3E8",
  tip: "14744E", warning: "925305", danger: "BA3044", important: "7042AE",
};
export const attr = (node: Element, name: string) => node.attrs.find(a => a.name === name)?.value;
export const has = (node: Element, name: string) => attr(node, "class")?.split(/\s+/).includes(name);
export const children = (node: Element): Element[] => node.childNodes.filter((n): n is Element => "tagName" in n);

export function visible(node: Element) {
  return !/^(script|style|template|noscript|iframe|object|embed)$/.test(node.tagName)
    && attr(node, "hidden") === undefined && !has(node, "chart-mobile")
    // Decorative badges and icons are neither source lines nor chart images.
    && !has(node, "dp-code-lang") && !has(node, "dp-code-icon");
}

export function fonts(family: string) {
  const names = family.split(",").map(name => name.trim().replace(/^["']|["']$/g, ""));
  const first = names[0] || "system-ui";
  const ascii = /^(system-ui|sans-serif|ui-sans-serif|inherit)$/i.test(first) ? "Segoe UI"
    : first === "serif" ? "Georgia" : /^(ui-)?monospace$/.test(first) ? "Consolas" : first;
  const eastAsia = names.find(name => /yahei|simsun|songti|pingfang|CJK|[\u3400-\u9fff]/i.test(name))
    ?? (names.includes("serif") ? "SimSun" : "Microsoft YaHei");
  return { ascii, hAnsi: ascii, eastAsia };
}

function inlineStyle(el: Element, inherited: Style): Style {
  switch (el.tagName) {
    case "label":
      return has(el, "task-list-item-label") && children(el).some(child =>
        has(child, "task-list-item-checkbox") && attr(child, "checked") !== undefined)
        ? { ...inherited, strike: true, color: palette.muted } : inherited;
    case "strong": case "b": return { color: palette.heading, ...inherited, bold: true };
    case "em": case "i": return { ...inherited, italics: true };
    case "s": case "del": case "strike": return { ...inherited, strike: true };
    case "ins": case "u": return { ...inherited, underline: {} };
    case "sub": return { ...inherited, subScript: true };
    case "sup": return { ...inherited, superScript: true };
    case "mark": return { ...inherited, shading: { fill: "FFF0A8" } };
    case "code": case "kbd":
      return { color: palette.accent, ...inherited, font: fonts("Consolas"), shading: { fill: palette.surface }, noProof: true };
    default: return inherited;
  }
}

export class Inlines {
  private readonly ids = new Map<string, string>();

  constructor(private readonly maxHeight: number, private readonly missingImage: "alt" | "error") {}

  // Word bookmark names have a limited alphabet and length. Both a heading id and a
  // percent-encoded fragment must resolve to the same short, valid bookmark name.
  private id(raw: string) {
    let key = raw;
    try { key = decodeURIComponent(raw); } catch { /* Literal '%' in a custom id. */ }
    if (!this.ids.has(key)) this.ids.set(key, "dp" + this.ids.size);
    return this.ids.get(key)!;
  }

  bookmark(id: string) {
    return new Bookmark({ id: this.id(id), children: [] });
  }

  async runs(nodes: Node[], width: number, style: Style = {}): Promise<ParagraphChild[]> {
    const runs: ParagraphChild[] = [];
    for (const el of nodes) {
      if ("value" in el) {
        // A newline following <br> is indentation produced by the HTML renderer.
        const text = el.value.replace(/^\n|\n$/g, "").replace(/[\t\r\n]+/g, " ");
        if (text) runs.push(new TextRun({ ...style, text }));
        continue;
      }
      if (!("tagName" in el) || !visible(el)) continue;
      const id = attr(el, "id");
      if (id) runs.push(this.bookmark(id));
      if (has(el, "katex") || el.tagName === "math") {
        runs.push(wordMath(el));
      } else if (el.tagName === "svg") {
        runs.push(await wordChart(el, width, this.maxHeight));
      } else if (el.tagName === "img") {
        const src = attr(el, "src") ?? "", alt = attr(el, "alt") ?? "";
        const max = (key: string, limit: number) => {
          const px = Number(attr(el, key));
          return px > 0 ? Math.min(limit, px) : limit;
        };
        if (/^data:image\//i.test(src)) {
          const render = /^data:image\/svg\+xml/i.test(src) ? wordChart : wordBitmap;
          try {
            runs.push(await render(src, max("width", width), max("height", this.maxHeight), alt));
          } catch (error) {
            if (this.missingImage !== "alt") throw error;
            const parent = el.parentNode;
            if (!parent || !("tagName" in parent) || !children(parent).some(n => n.tagName === "figcaption")) {
              runs.push(new TextRun({ ...style, text: alt || "[image]" }));
            }
          }
        } else runs.push(new TextRun({ ...style, text: alt || "[Image]" }));
      } else if (el.tagName === "br") {
        runs.push(new TextRun({ ...style, break: 1 }));
      } else if (el.tagName === "input" && attr(el, "type") === "checkbox") {
        runs.push(new CheckBox({ checked: attr(el, "checked") !== undefined }), new TextRun(" "));
      } else if (el.tagName === "a" && !has(el, "header-anchor")) {
        const href = attr(el, "href") ?? "";
        const children = await this.runs(el.childNodes, width, { ...style, color: style.strike ? palette.muted : palette.accent, underline: {} });
        if (href.startsWith("#") && href.length > 1) {
          runs.push(new InternalHyperlink({ anchor: this.id(href.slice(1)), children }));
        } else if (/^(https?:\/\/|mailto:)/i.test(href)) {
          runs.push(new ExternalHyperlink({ link: href, children }));
        } else for (const child of children) runs.push(child);
      } else {
        for (const child of await this.runs(el.childNodes, width, inlineStyle(el, style))) runs.push(child);
      }
    }
    return runs;
  }
}

// Keep each source line editable, retaining the light-theme colors of Shiki
// and preserving explicit blank lines without adding an empty trailing page.
export function codeLines(pre: Element, size: number) {
  const lines: TextRun[][] = [[]];
  const base = { noProof: true, font: fonts("Consolas"), size: Math.round(size * .9) };
  function visit(nodes: Node[], color: string) {
    for (const node of nodes) {
      if ("value" in node) {
        for (const [i, text] of node.value.replace(/\t/g, "  ").split("\n").entries()) {
          if (i) lines.push([]);
          if (text) lines[lines.length - 1]!.push(new TextRun({ ...base, color, text }));
        }
      } else if ("tagName" in node && visible(node)) {
        if (node.tagName === "br") lines.push([]);
        const ink = /(?:^|;)\s*(?:--shiki-light|color):\s*#([\da-f]{6})(?:[\da-f]{2})?\b/i.exec(attr(node, "style") ?? "");
        visit(node.childNodes, ink?.[1] ?? color);
      }
    }
  }
  visit(pre.childNodes, palette.text);
  if (lines.length > 1 && !lines[lines.length - 1]!.length) lines.pop();
  return lines;
}
