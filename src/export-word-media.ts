import { ImageRun, Math as Equation, MathRun } from "docx";
import { latexToMath } from "docx/math";
import { imageSize } from "image-size";
import { parseFragment, serializeOuter, type DefaultTreeAdapterTypes } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.ChildNode;
type Size = { width: number; height: number };

function text(node: Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(text).join("") : "";
}

function find(node: Node, tag: string): Element | undefined {
  if (!("tagName" in node)) return;
  if (node.tagName === tag) return node;
  for (const child of node.childNodes) {
    const match = find(child, tag);
    if (match) return match;
  }
}

/** Use KaTeX's original TeX, not its duplicate MathML and HTML display trees. */
export function wordMath(math: Element | string, fallback = ""): Equation {
  const root = typeof math === "string" ? parseFragment(math).childNodes[0] : math;
  const annotation = root && find(root, "annotation");
  const source = (annotation ? text(annotation) : fallback ||
    (typeof math === "string" ? math : text(math))).trim();
  try {
    return new Equation({ children: latexToMath(source) });
  } catch {
    // A KaTeX extension unknown to Word must not abort or silently lose the equation.
    return new Equation({ children: [new MathRun(source)] });
  }
}

function dataBytes(uri: string): Uint8Array<ArrayBuffer> {
  const comma = uri.indexOf(",");
  if (comma < 0 || !/^data:image\//i.test(uri)) throw new Error("Expected an embedded image");
  const payload = uri.slice(comma + 1);
  return /;base64$/i.test(uri.slice(0, comma))
    ? Uint8Array.from(atob(payload), c => c.charCodeAt(0))
    : new TextEncoder().encode(decodeURIComponent(payload));
}

function fit(size: Size, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / size.width, maxHeight / size.height, 1);
  if (!(scale > 0)) throw new RangeError("Invalid DOCX image dimensions");
  return {
    width: Math.max(1, Math.floor(size.width * scale)),
    height: Math.max(1, Math.floor(size.height * scale)),
  };
}

async function toPng(bytes: Uint8Array<ArrayBuffer>, type: string, size: Size) {
  // Cap the raster fallback even if the caller supplies very large paper dimensions.
  const scale = Math.min(2, 4096 / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  if (typeof document === "undefined") {
    const name = "sharp";
    const { default: sharp } = await import(/* @vite-ignore */ name).catch((cause) => {
      if (cause?.code !== "ERR_MODULE_NOT_FOUND") throw cause;
      throw new Error("Install sharp to convert SVG, WebP or AVIF images for DOCX in Node.js");
    }) as typeof import("sharp");
    return new Uint8Array(await sharp(bytes, { limitInputPixels: 64_000_000 })
      .resize(width, height, { fit: "fill" }).png().toBuffer());
  }
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable");
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => b ? resolve(b) : reject(new Error("Cannot rasterize image")), "image/png"));
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Keep static SVG geometry and labels. Neither the rasterizer nor a Word reader
// should follow references to the host's files or the network.
const shapes = new Set([
  "svg", "title", "desc", "g", "path", "line", "polygon", "polyline", "circle", "rect", "ellipse",
  "text", "tspan", "textPath", "defs", "use", "symbol", "mask", "clipPath", "pattern", "marker",
  "linearGradient", "radialGradient", "stop", "image",
]);

function safeSvg(source: string): Uint8Array<ArrayBuffer> {
  const svg = parseFragment(source).childNodes.find((n): n is Element => n.nodeName === "svg");
  if (!svg) throw new Error("Invalid SVG");
  function clean(el: Element) {
    el.attrs = el.attrs.filter(({ name, prefix, value }) => {
      if (name === "href" || name === "xlink:href") {
        return /^#[\w.:-]+$/.test(value) ||
          (el.tagName === "image" &&
            /^data:image\/(?:png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/|gif;base64,R0lGOD)[\w+/=]+$/.test(value));
      }
      if (name === "xmlns" || prefix === "xmlns" || /^on|:|^src$/i.test(name) || prefix) return false;
      const external = value.replace(/url\(\s*#[\w.:-]+\s*\)/gi, "");
      return !/(?:url|image|image-set|expression)\s*\(|@|\\|\/\*|(?:file|https?|data|javascript):/i.test(external);
    });
    el.childNodes = el.childNodes.filter(child => {
      if ("value" in child) return true;
      if (!("tagName" in child) || !shapes.has(child.tagName)) return false;
      clean(child);
      return true;
    });
  }
  clean(svg);
  svg.attrs.push({ name: "xmlns", value: "http://www.w3.org/2000/svg" },
    { name: "xmlns:xlink", value: "http://www.w3.org/1999/xlink" });
  return new TextEncoder().encode(serializeOuter(svg).replace(/&nbsp;/g, "&#160;"));
}

/** Modern Word uses the vector image, older readers use the same-sized PNG. */
export async function wordChart(svg: Element | string, maxWidth: number, maxHeight: number, alt = "图表") {
  const source = typeof svg === "string" ? svg : serializeOuter(svg);
  const data = safeSvg(/^data:/i.test(source) ? new TextDecoder().decode(dataBytes(source)) : source);
  const transformation = fit(imageSize(data), maxWidth, maxHeight);
  const png = await toPng(data, "image/svg+xml", transformation);
  return new ImageRun({
    type: "svg", data, fallback: { type: "png", data: png }, transformation,
    altText: { name: alt, description: alt },
  });
}

export async function wordBitmap(uri: string, maxWidth: number, maxHeight: number, alt = "") {
  if (/^data:image\/svg\+xml[;,]/i.test(uri)) return wordChart(uri, maxWidth, maxHeight, alt);
  const data = dataBytes(uri);
  const size = imageSize(data);
  const { type } = size;
  const transformation = fit(size, maxWidth, maxHeight);
  const altText = { name: alt, description: alt };
  if (type === "jpg" || type === "png" || type === "gif" || type === "bmp") {
    return new ImageRun({ type, data, transformation, altText });
  }
  if (type !== "webp" && type !== "avif" && type !== "heif") throw new Error("Unsupported bitmap format");
  const png = await toPng(data, type === "webp" ? "image/webp" : "image/avif", transformation);
  return new ImageRun({ type: "png", data: png, transformation, altText });
}
