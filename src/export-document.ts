import { parseFragment, serialize, type DefaultTreeAdapterTypes } from "parse5";
import type { Token } from "./index.js";
import type { ExportInput, ExportOptions, ImageResource } from "./export-types.js";

type Element = DefaultTreeAdapterTypes.Element;
type Parent = DefaultTreeAdapterTypes.ParentNode;
type Settings = ExportOptions & Pick<ExportInput, "page" | "fontFamily" | "fontSize" | "lineHeight">;
const types = /^image\/(?:png|jpeg|webp|gif|avif|bmp|svg\+xml)$/i;

function encode({ data, mime }: Exclude<ImageResource, string>) {
  if (!types.test(mime) || !data.length) throw new TypeError("Invalid image resource");
  const chunks: string[] = [];
  for (let i = 0; i < data.length; i += 16384) {
    chunks.push(String.fromCharCode(...data.subarray(i, i + 16384)));
  }
  return "data:" + mime.toLowerCase() + ";base64," + btoa(chunks.join(""));
}

function dataURL(value: ImageResource) {
  if (typeof value !== "string") return encode(value);
  const comma = value.indexOf(",");
  const header = /^data:([^;]+)(?:;charset=[\w-]+)?(;base64)?$/i.exec(value.slice(0, comma));
  if (comma < 0 || !header || !types.test(header[1]!)) throw new TypeError("Expected an image data URI");
  const payload = value.slice(comma + 1);
  if (!header[2]) return encode({ data: new TextEncoder().encode(decodeURIComponent(payload)), mime: header[1]! });
  if (!payload.length || !atob(payload).length) throw new TypeError("Empty image");
  return "data:" + header[1]!.toLowerCase() + ";base64," + payload.replace(/\s/g, "");
}

function attr(node: Element, name: string) {
  return node.attrs.find(a => a.name === name)?.value;
}

function headingText(node: Parent): string {
  return node.childNodes.map(child => {
    if ("value" in child) return child.value;
    if (!("tagName" in child) || attr(child, "aria-hidden") === "true") return "";
    return child.tagName === "img" ? attr(child, "alt") : headingText(child);
  }).join("");
}

// Only host-supplied resolvers may read files or make requests. Deduplicate by
// rendered source so reference-style images and plugin output follow the same rule.
async function resources(root: Parent, options: ExportOptions) {
  const nodes = new Map<string, Element[]>();
  const remove = new Set(["script", "base", "embed", "object", "iframe", "link", "meta", "foreignObject", "style"]);
  function visit(parent: Parent) {
    parent.childNodes = parent.childNodes.filter(child => {
      if (!("tagName" in child)) return true;
      const tag = child.tagName;
      if (remove.has(tag)) return false;
      child.attrs = child.attrs.filter(({ name, value }) => {
        if (/^on/i.test(name) || name === "srcset" || name === "ping" || name === "srcdoc") return false;
        if (name === "style" && /url\s*\(|@import|expression\s*\(/i.test(value)) return false;
        if (name === "href") {
          if (tag !== "a") return value.startsWith("#");
          const url = value.replace(/[\x00-\x20]/g, "");
          return !/^[a-z][\w+.-]*:/i.test(url) || /^(?:https?|mailto|tel):/i.test(url);
        }
        return name !== "src" || tag === "img";
      });
      if (tag === "img") {
        const src = attr(child, "src") ?? attr(child, "data-local-image") ?? "";
        child.attrs = child.attrs.filter(a => !["src", "data-local-image", "loading"].includes(a.name));
        if (!nodes.has(src)) nodes.set(src, []);
        nodes.get(src)!.push(child);
      }
      if (tag === "details" && attr(child, "open") === undefined) child.attrs.push({ name: "open", value: "" });
      visit(child);
      return true;
    });
  }
  visit(root);
  for (const [src, elements] of nodes) {
    try {
      const resource = /^data:/i.test(src) ? src : await options.resolveImage?.(src);
      if (!resource) throw new Error("Provide resolveImage to embed images");
      const value = dataURL(resource);
      for (const element of elements) element.attrs.push({ name: "src", value });
    } catch (cause) {
      if (options.missingImage !== "alt") {
        const label = /^data:/i.test(src) ? "data URI" : src.slice(0, 140);
        throw new Error("Cannot embed image: " + label + ". " + String(cause));
      }
      for (const element of elements) {
        const parent = element.parentNode!;
        const alt = attr(element, "alt") || "[image]";
        const captioned = "tagName" in parent && parent.tagName === "figure" && parent.childNodes.some(n =>
          "tagName" in n && n.tagName === "figcaption" && headingText(n).trim() === alt);
        const at = parent.childNodes.indexOf(element);
        if (captioned) parent.childNodes.splice(at, 1);
        else parent.childNodes[at] = { nodeName: "#text", value: alt, parentNode: parent };
      }
    }
  }
}

// The renderer produces identical HTML for a literal escaped comment and
// the real marker. Only the original inline token can tell them apart.
function markBreaks(tokens: Token[]) {
  for (const [i, token] of tokens.entries()) {
    if (token.level !== 0 || token.type !== "paragraph_open") continue;
    const next = tokens[i + 1];
    if (next?.type === "inline" && next.content.split("\n").every(line =>
      /^<!--\s*pagebreak\s*-->$/i.test(line.trim()))) {
      token.attrSet("data-dp-pagebreak", "");
    }
  }
}

// Apply a standalone marker to the next block, never generate an empty page.
// A marker inside a fenced code block, list or inline code is not a break.
function pageBreaks(root: Parent) {
  let previous = false, pending = false;
  root.childNodes = root.childNodes.filter(child => {
    if ("data" in child && /^\s*pagebreak\s*$/i.test(child.data)) {
      pending = previous;
      return false;
    }
    if (!("tagName" in child)) return true;
    if (child.tagName === "p" && attr(child, "data-dp-pagebreak") !== undefined) {
      pending = previous;
      return false;
    }
    if (pending) {
      const classes = child.attrs.find(a => a.name === "class");
      if (classes) classes.value += " page-break";
      else child.attrs.push({ name: "class", value: "page-break" });
    }
    previous = true;
    pending = false;
    return true;
  });
}

export async function prepare(source: string, settings: Settings): Promise<ExportInput> {
  let title = settings.title;
  if (settings.frontmatter !== false && /^\uFEFF?---[ \t]*[\r\n]/.test(source) &&
      /[\r\n](?:---|\.\.\.)[ \t]*(?:[\r\n]|$)/.test(source)) {
    const { parseYaml } = await import("./frontmatter.js");
    try {
      const parsed = parseYaml(source);
      source = parsed.content;
      if (typeof parsed.data.title === "string") title ??= parsed.data.title;
    } catch {
      // Match editing mode: incomplete or invalid metadata stays visible as Markdown.
    }
  }
  source = source.replace(/^\uFEFF/, "");
  const engine = settings.engine ?? await (await import("./full.js")).createFullMarkdown({
    ...(settings.lang && { language: settings.lang }),
    ...settings.full,
  });
  let content: string;
  if ("renderPage" in engine) {
    ({ content } = await engine.renderPage(source, { transformTokens: markBreaks }));
  } else {
    const env = {};
    const tokens = engine.parse(source, env);
    markBreaks(tokens);
    content = engine.renderTokens(tokens, env);
  }
  const root = parseFragment(content);
  pageBreaks(root);
  await resources(root, settings);
  const first = root.childNodes.find((node): node is Element => "tagName" in node && node.tagName === "h1");
  const { fontFamily, fontSize, lineHeight, page } = settings;
  return {
    body: serialize(root), missingImage: settings.missingImage ?? "error",
    title: title ?? (first && headingText(first).trim()) ?? "DocuPress",
    fontFamily, fontSize, lineHeight, page,
  };
}
