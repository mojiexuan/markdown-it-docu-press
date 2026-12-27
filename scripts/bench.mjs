import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createMarkdown } from "markdown-it-docu-press";
import { createFullMarkdown } from "markdown-it-docu-press/full";

const md = createMarkdown();
const sample = [
  "## 流式 Markdown\n\n",
  "段落支持 **强调**、`代码` 和 [文档](/guide)。这里是一句解释。\n\n",
  "- 参数一\n- 参数二\n\n",
  "~~~ts\nconst sum = (a: number, b: number) => a + b;\n~~~\n\n",
  "::: tip 建议\n先检查类型，再运行示例。\n:::\n\n",
].join("");

function benchmark(label, input, size, engine = md) {
  const expected = engine.render(input);
  function run(incremental) {
    let parsed = 0;
    let updates = 0;
    const stream = engine.createStream({
      incremental, debounceMs: 0, deferPlugins: incremental,
      onUpdate(event) { parsed += event.parsedLength; updates++; },
    });
    const start = performance.now();
    for (let i = 0; i < input.length; i += size) stream.push(input.slice(i, i + size));
    const html = stream.end();
    const elapsed = performance.now() - start;
    assert.equal(html, expected);
    return { elapsed, parsed, chunks: updates - 1 };
  }
  // Same update boundaries, rendering and callbacks in both runs. No timer or DOM costs.
  run(true);
  run(false);
  const results = [];
  for (const incremental of [false, true]) {
    const runs = Array.from({ length: 5 }, () => run(incremental));
    const median = runs.sort((a, b) => a.elapsed - b.elapsed)[2];
    results.push({
      mode: incremental ? (engine === md ? "incremental" : "deferred") : "full", chunks: median.chunks,
      parsed: median.parsed, "median (ms)": +median.elapsed.toFixed(2),
    });
  }
  console.log(`${label} (${input.length} UTF-16 units, ${size} per chunk)`);
  console.table(results);
}

console.log(process.version, process.platform, process.arch);
benchmark("Mixed blocks", sample.repeat(60), 32);
benchmark("One long unfinished paragraph", "这一段没有换行。".repeat(800), 32);
benchmark("Table", "参数 | 说明\n:-- | --:\n" + "正文 | **增量更新**\n".repeat(800), 128);
benchmark("Tight list", "- 消息包含 **强调** 和 `code`\n".repeat(600), 128);
benchmark("Open fence", "~~~ts\n" + "const x = a < b && c > 0;\n".repeat(500), 128);
benchmark("Open containers", "::::: details\n:::: tip\n::: info\n" + sample.repeat(80), 128);
benchmark("References", "[ref]: /guide\n\n" + ("[ref]\n\n" + sample).repeat(80), 128);
benchmark("Global heading count", sample.repeat(80), 128, createMarkdown({ setup(parser) {
  parser.core.ruler.push("heading-count", ({ tokens, env }) => {
    env.total = tokens.reduce((n, token) => n + Number(token.type === "heading_open"), 0);
  });
  parser.renderer.rules.heading_open = (_, __, ___, env) => `<h2 data-total="` + env.total + `">`;
} }));

// Include a real end-of-stream pass with global state, not merely a synthetic
// plugin. Separate the time until the final chunk from the cost of end().
const full = await createFullMarkdown();
const source = "[toc]\n\n" + ("## Example\n\n- [x] 任务\n\n$E=mc^2$ [^n]\n\n").repeat(40) + "[^n]: note";
const expected = await full.render(source);
async function measureStream() {
  let parsed = 0;
  const stream = full.createStream({
    debounceMs: 0, onUpdate(event) { parsed += event.parsedLength; },
  });
  const start = performance.now();
  for (let i = 0; i < source.length; i += 16) stream.push(source.slice(i, i + 16));
  const preview = performance.now();
  const result = await stream.end();
  const end = performance.now();
  assert.equal(result, expected);
  stream.dispose();
  return { preview: preview - start, finalize: end - preview, parsed };
}
await measureStream();
const runs = [];
for (let i = 0; i < 5; i++) runs.push(await measureStream());
const median = key => +runs.map(x => x[key]).sort((a,b) => a - b)[2].toFixed(2);
console.log("Full preset (TOC, task lists, math, footnotes)", {
  units: source.length, chunks: Math.ceil(source.length / 16), parsed: median("parsed"),
  previewMs: median("preview"), finalPassMs: median("finalize"),
});
