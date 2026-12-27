import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createExporter } from "markdown-it-docu-press/export";
import { pdfPages } from "./pdf-text.mjs";

// Explicit opt-in via npm run test:word. Use only the generated files in this
// test's private directory. No open Word session or current document is used.
const convert = `
$ErrorActionPreference = 'Stop'
$discard = 0
$app = New-Object -ComObject Word.Application
try {
  $app.Visible = $false
  $app.DisplayAlerts = 0
  $app.AutomationSecurity = 3
  foreach ($name in 'table', 'long', 'landscape') {
    $path = Join-Path $env:DP_TEST_DIR $name
    $inputFile = "$path.docx"
    $doc = $app.Documents.Open([ref]$inputFile, [ref]$false, [ref]$true, [ref]$false)
    try {
      $doc.Repaginate()
      $doc.ExportAsFixedFormat("$path.pdf", 17)
    } finally { $doc.Close([ref]$discard) }
  }
} finally {
  $app.Quit([ref]$discard)
  [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app)
}
`;

test("Microsoft Word paginates DOCX without blank end sheets, dropped rows or lost manual breaks", async () => {
  assert.equal(process.platform, "win32", "This additional check requires Word for Windows");
  const dir = await mkdtemp(join(tmpdir(), "docupress-word-"));
  const header = ["| A | TABLEHEAD |", "| --- | --- |"];
  const ids = (name, n) => Array.from({ length: n }, (_, i) => name + String(i + 1).padStart(3, "0"));
  const rows = ids("ROW", 100), tall = ids("BIG", 150), lines = ids("LINE", 150);
  const br = "<!-- pagebreak -->";
  const engine = createExporter({ full: { markdown: { html: true } } });
  const docs = {
    table: engine.parse([...header, ...rows.slice(0, 21).map(id => "| " + id + " | test |")].join("\n")),
    long: engine.parse([
      "# Table", "", ...header, ...rows.map(id => "| " + id + " | test |"),
      "| tall | " + tall.join("<br>") + " |", "", "## Code", "", "~~~text", ...lines, "~~~", "", "LAST",
    ].join("\n")),
    landscape: createExporter({ page: { width: 297, height: 210, margin: 15 } }).parse([
      br, "# FIRST", "BODY", br, br, [...header, "| 1 | TEST |"].join("\n"), br, "## THIRD", "END", br,
    ].join("\n\n")),
  };
  const path = name => join(dir, name);
  const pages = async name => pdfPages(await readFile(path(name + ".pdf")));
  try {
    for (const [name, doc] of Object.entries(docs)) await writeFile(path(name + ".docx"), await doc.toDOCX());
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", convert], {
      windowsHide: true, env: { ...process.env, DP_TEST_DIR: dir }, timeout: 120_000,
    });
    assert.match((await pages("table")).at(-1), /ROW021/);
    const long = await pages("long");
    assert.equal(long.at(-1).includes("LAST"), true);
    for (const page of long.filter(text => /(?:ROW|BIG)\d{3}/.test(text))) assert.match(page, /TABLEHEAD/);
    assert.deepEqual(long.join("\n").match(/(?:ROW|BIG|LINE)\d{3}/g), [...rows, ...tall, ...lines]);
    assert.ok(long.some(page => page.includes("Code") && page.includes("LINE001")));
    const manual = await pages("landscape");
    assert.equal(manual.length, 3);
    for (const [i, label] of ["FIRST", "TABLEHEAD", "THIRD"].entries()) assert.ok(manual[i].includes(label));
  } finally {
    for (const name of Object.keys(docs)) for (const ext of [".docx", ".pdf"]) {
      await unlink(path(name + ext)).catch(error => { if (error.code !== "ENOENT") throw error; });
    }
    await rmdir(dir);
  }
});
