import type { ExportInput, ExportOptions } from "./export-types.js";
import { css as theme } from "./export-theme.js";

function escape(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export async function standalone(input: ExportInput, options: ExportOptions) {
  const { body, title, fontFamily, fontSize, lineHeight, page } = input;
  const dark = options.theme === "dark";
  const math = /class="[^"]*\bkatex\b/.test(body) ? (await import("./export-katex.js")).css : "";
  const rules = `
${theme}
${math}
body { margin: 0; background: ${dark ? "#1b1b1f" : "#fff"}; }
main.dp-markdown {
  --dp-font: ${fontFamily};
  --dp-font-size: ${fontSize}px;
  --dp-line-height: ${lineHeight};
  font-family: var(--dp-font); font-size: var(--dp-font-size); line-height: var(--dp-line-height);
  box-sizing: border-box; margin: auto;
  max-width: ${options.contentWidth! + 96}px; padding: 40px 48px;
}
.dp-markdown > :first-child { margin-top: 0; }
.dp-markdown > :last-child { margin-bottom: 0; }
@media screen and (max-width: 640px) { main.dp-markdown { padding: 24px 18px; } }
@page { size: ${page.width}mm ${page.height}mm; margin: ${page.margin}mm; }
@media print {
  html { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  main.dp-markdown { margin: 0; padding: 0; max-width: none; }
  .dp-markdown .page-break { break-before: page; margin-block-start: 0; }
  .dp-markdown > h2.page-break { border-block-start: none; padding-block-start: 0; }
  .dp-markdown :is(h1,h2,h3,h4,h5,h6,summary,.custom-container-title,.dp-container-title) {
    break-after: avoid; break-inside: avoid;
  }
  .dp-markdown figcaption { break-before: avoid; }
  .dp-markdown .katex-display > .katex { white-space: normal; }
  .dp-markdown :is(p,li,pre) { orphans: 2; widows: 2; }
  .dp-markdown :is(img,.chart svg) { max-height: ${(page.height - 2 * page.margin) * 0.8}mm; object-fit: contain; }
  .dp-markdown :is(figure,img,tr,.katex-display) { break-inside: avoid; }
  .dp-markdown table { display: table; overflow: visible; table-layout: fixed; width: 100%; }
  .dp-markdown thead { display: table-header-group; }
  .dp-markdown :is(th,td,pre,pre code) { overflow-wrap: anywhere; white-space: pre-wrap; overflow: visible; }
  .dp-markdown .spoiler { color: inherit; }
}
${options.css ?? ""}`;
  return `<!doctype html>
<html lang="${escape(options.lang ?? "zh-CN")}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>${rules.replace(/<\/style/gi, "<\\/style")}</style>
</head>
<body><main class="dp-markdown" data-theme="${dark ? "dark" : "light"}">${body}</main></body>
</html>\n`;
}
