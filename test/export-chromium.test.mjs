import assert from "node:assert/strict";
import { pdfPages } from "./pdf-text.mjs";
import { test } from "node:test";
import { createExporter } from "markdown-it-docu-press/export";
import { PNG } from "pngjs";
import { renderPDF, renderPNG } from "../dist/export-chromium.js";

const options = {
  page: { width: 210, height: 297, margin: 18 }, width: 320, scale: 1.25, timeout: 60_000,
  executablePath: process.env.DOCUPRESS_CHROMIUM,
};

async function withChromium(t, task) {
  try {
    await task();
  } catch (error) {
    if (!options.executablePath && !process.env.DOCUPRESS_REQUIRE_CHROMIUM && error.message.startsWith("Install Chromium")) {
      t.skip("Set DOCUPRESS_CHROMIUM or install a local Chromium browser");
      return;
    }
    throw error;
  }
}

const html = body => `<!doctype html><html><head><meta charset="utf-8">
  <style>main { font: 16px/1.75 sans-serif } td,th { padding: 6px; } table { border-collapse: collapse; }</style>
  </head><body><main class="dp-markdown">${body}</main></body></html>`;

test("PNG stitches a fractional-scale 37,500px document without gaps or repeated rows", t => withChromium(t, async () => {
  const fragment = [
    '<div style="height:12000px;background:red"></div>',
    '<div style="height:17996px;background:blue"></div>',
    '<div style="height:4px;background:lime"></div>',
    '<script>document.body.innerHTML = "Scripts must not execute"</script>',
  ].join("");
  const data = await renderPNG(html(fragment), options);
  const image = PNG.sync.read(data);
  assert.equal(image.width, 400);
  assert.equal(image.height, 37_500);
  for (let row = 0; row < image.height; row++) {
    const pixel = image.data.readUInt32BE(row * image.width * 4);
    assert.equal(pixel, row < 15_000 ? 0xff0000ff : row < 37_495 ? 0x0000ffff : 0x00ff00ff, "row " + row);
  }
}));

test("PNG checks size limits before attempting a giant screenshot", t => withChromium(t, async () => {
  try {
    await renderPNG(html('<div style="height:900000px"></div>'), options);
    assert.fail("An oversized image was accepted");
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    assert.match(error.message, /PNG exceeds/);
  }
}));

const ids = (prefix, count) => Array.from({ length: count }, (_, i) => prefix + String(i).padStart(3, "0"));

test("exporter honors manual page breaks, fits tall media in PDF and preserves it in PNG", t => withChromium(t, async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="3000">
    <rect width="240" height="1500" fill="red"/><rect y="1500" width="240" height="1500" fill="blue"/>
  </svg>`;
  const marker = "<!-- pagebreak -->";
  const doc = createExporter({
    ...options,
    resolveImage: () => ({ data: Buffer.from(svg), mime: "image/svg+xml" }),
  }).parse([
    marker, "# FIRST", "![Tall](assets/chart.svg)", marker, marker, "## SECOND",
    "$$\na^2+b^2=c^2\n$$", marker, "## THIRD", marker,
  ].join("\n\n"));
  const pdf = Buffer.from(await doc.toPDF()).toString("latin1");
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 3);

  const image = PNG.sync.read(await doc.toPNG());
  assert.equal(image.width, 400);
  assert.ok(image.height > 3750);
  const center = row => image.data.readUInt32BE((row * image.width + image.width / 2) * 4);
  assert.equal(center(500), 0xff0000ff);
  assert.equal(center(3500), 0x0000ffff);
}));

test("PDF keeps headings with content, repeats headers and permits oversized rows and code to split", t => withChromium(t, async () => {
  const rows = ids("ROW", 80);
  const tall = ids("TALL", 130);
  const lines = ids("LINE", 140);
  const fragment = `
    <div style="height:875px">FIRST</div>
    <h2>HEADING</h2><p>BODY</p>
    <table><thead><tr><th>COLHEAD</th><th>VALUE</th></tr></thead><tbody>
      ${rows.map(id => `<tr><td>${id}</td><td>cell</td></tr>`).join("")}
      <tr><td>Long</td><td>${tall.join("<br>")}</td></tr>
    </tbody></table>
    <h2>EXAMPLE</h2><pre><code>${lines.join("\n")}</code></pre>
    <details><summary>More</summary><p>LAST</p></details>`;
  const pdf = await renderPDF(html(fragment), options);
  assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), "%PDF-");
  const source = Buffer.from(pdf).toString("latin1");
  assert.ok(source.match(/\/Type\s*\/Page\b/g).length >= 8);
  assert.match(source, /\/StructTreeRoot/);

  // Check the physical page contents, not just CSS declarations. CI provides
  // Poppler; a local run without the command can still verify PDF generation.
  await t.test("all text occurs exactly once on non-empty pages", t => {
    const pages = pdfPages(pdf, t);
    if (!pages) return;
    assert.ok(pages.length >= 8);
    assert.ok(pages.some(page => page.includes("HEADING") && page.includes("BODY")));
    assert.ok(pages.some(page => page.includes("EXAMPLE") && page.includes("LINE000")));
    assert.ok(pages.at(-1).includes("LAST"));
    for (const page of pages.filter(page => /(?:ROW|TALL)\d{3}/.test(page))) assert.match(page, /COLHEAD/);
    assert.deepEqual(pages.join("\n").match(/(?:ROW|TALL|LINE)\d{3}/g), [...rows, ...tall, ...lines]);
  });
}));

test("corrupt images follow the caller's decoding policy", t => withChromium(t, async () => {
  const source = html('<p><img alt="Bad" src="data:image/png;base64,AA=="></p>');
  try {
    await renderPNG(source, options);
    assert.fail("Expected invalid image data to be rejected");
  } catch (error) {
    if (!error.message.includes("Cannot decode image: Bad")) throw error;
  }
  const bytes = await renderPDF(source, { ...options, missingImage: "alt" });
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString(), "%PDF-");
}));
