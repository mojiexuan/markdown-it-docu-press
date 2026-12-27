import { build } from "esbuild";
import { gzipSync } from "node:zlib";

const results = [];
for (const [label, id] of Object.entries({
  "markdown-it alone": "markdown-it",
  "DocuPress core (including markdown-it)": "markdown-it-docu-press",
  "DOM sink": "markdown-it-docu-press/dom",
  "Typewriter": "markdown-it-docu-press/typewriter",
  "History window": "markdown-it-docu-press/history",
  "API docs": "markdown-it-docu-press/apidoc",
  "Chart (including JSON5)": "markdown-it-docu-press/chart",
  "Front matter (including YAML)": "markdown-it-docu-press/frontmatter",
  "Editor (including core and YAML)": "markdown-it-docu-press/editor",
  "Optional CSS": "markdown-it-docu-press/theme.css",
})) {
  const result = await build({
    entryPoints: [id], bundle: true, minify: true, write: false,
    platform: "browser", format: "esm", target: "es2020", metafile: true,
  });
  const bytes = result.outputFiles[0].contents;
  if (id === "markdown-it-docu-press") {
    const unexpected = Object.keys(result.metafile.inputs).filter(file =>
      /node_modules\/(docx|playwright-core|image-size|parse5|sharp|pngjs|json5|yaml|echarts|shiki|@shikijs|@mdit|katex|highlight\.js|nunjucks|jsdom|react|vue)\//.test(file)
      || /dist\/(export[^/]*|full[^/]*|editor[^/]*|typewriter[^/]*|excerpt|inline-ranges|history|dom|frontmatter|chart|apidoc)\.js$/.test(file));
    if (unexpected.length) throw new Error("Unexpected core dependencies: " + unexpected.join(", "));
  }
  if (id === "markdown-it-docu-press/typewriter") {
    const unexpected = Object.keys(result.metafile.inputs).filter(file =>
      file.includes("node_modules/") || /dist\/index\.js$/.test(file));
    if (unexpected.length) throw new Error("Unexpected typewriter dependencies: " + unexpected.join(", "));
  }
  results.push({ entry: label, minified: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length });
}
// Report only static dependencies needed at creation. Grammars, WASM, charts
// and highlighters are separate requests in bundlers with code splitting.
const full = await build({
  entryPoints: ["markdown-it-docu-press/full"], bundle: true, splitting: true,
  platform: "browser", format: "esm", target: "es2020", minify: true, write: false,
  metafile: true, outdir: "out",
});
const chunks = Object.entries(full.metafile.outputs);
const initial = new Set();
function collect(path) {
  if (initial.has(path)) return;
  initial.add(path);
  const chunk = full.metafile.outputs[path];
  if (Object.keys(chunk.inputs).some(id => /node_modules\/(shiki|@shikijs|echarts|highlight\.js)\//.test(id))) {
    throw new Error("Eager highlighter or chart import in " + path);
  }
  for (const dep of chunk.imports) if (dep.kind !== "dynamic-import") collect(dep.path);
}
for (const [path, output] of chunks) {
  if (/dist\/full(-renderer)?\.js$/.test(output.entryPoint ?? "")) collect(path);
}
if (!initial.size) throw new Error("Missing full entry");
const summary = { entry: "Full at creation (JS, split)", minified: 0, gzip: 0 };
for (const file of full.outputFiles) {
  const path = file.path.replaceAll("\\", "/");
  if (![...initial].some(key => path.endsWith("/" + key))) continue;
  summary.minified += file.contents.length;
  summary.gzip += gzipSync(file.contents, { level: 9 }).length;
}
if (!summary.minified) throw new Error("No initial JS chunks measured");
results.push(summary);
// Exercise the consumer's browser bundle, including conditional package imports.
// A bundler may put small module helpers in an additional shared chunk.
const browser = await build({
  entryPoints: ["markdown-it-docu-press/export"], bundle: true, splitting: true,
  platform: "browser", format: "esm", target: "es2020", minify: true, write: false,
  metafile: true, outdir: "out",
});
if (Object.keys(browser.metafile.inputs).some(file => /playwright-core|pngjs|export-chromium|export-print-png/.test(file))) {
  throw new Error("The browser entry pulled in the Node export backend");
}
const entry = Object.keys(browser.metafile.outputs).find(path =>
  browser.metafile.outputs[path].entryPoint === "dist/export.js");
if (!entry) throw new Error("Missing export entry");
const eager = new Set([entry]);
for (const path of eager) {
  const chunk = browser.metafile.outputs[path];
  if (Object.keys(chunk.inputs).some(id => id !== "dist/export.js")) {
    throw new Error("Unexpected eager export dependency in " + path);
  }
  for (const dep of chunk.imports) if (dep.kind !== "dynamic-import") eager.add(dep.path);
}
const exporter = { entry: "Export at creation (JS, split)", minified: 0, gzip: 0 };
for (const file of browser.outputFiles) {
  if (![...eager].some(key => file.path.replaceAll("\\", "/").endsWith("/" + key))) continue;
  exporter.minified += file.contents.length;
  exporter.gzip += gzipSync(file.contents, { level: 9 }).length;
}
results.push(exporter);
console.table(results);
