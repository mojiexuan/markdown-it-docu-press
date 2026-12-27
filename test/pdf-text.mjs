import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// Use Poppler on CI. pypdf also runs on Windows machines without pdftotext.
export function pdfPages(pdf, optionalTest) {
  const args = { input: pdf, encoding: "utf8" };
  const result = process.env.DOCUPRESS_PYTHON
    ? spawnSync(process.env.DOCUPRESS_PYTHON, ["-X", "utf8", "-c",
      'from pypdf import PdfReader; import sys,io; print("\\f".join(p.extract_text() for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages))',
    ], args)
    : spawnSync("pdftotext", ["-layout", "-enc", "UTF-8", "-", "-"], args);
  if (optionalTest && !process.env.DOCUPRESS_PYTHON && result.error?.code === "ENOENT") {
    optionalTest.skip("Install Poppler pdftotext for per-page assertions");
    return;
  }
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr);
  // Poppler terminates each page with FF. pypdf adds FF only between pages.
  const text = process.env.DOCUPRESS_PYTHON ? result.stdout : result.stdout.replace(/\f[^\S\f]*$/, "");
  const pages = text.split("\f");
  assert.ok(pages.every(page => page.trim()), "Unexpected blank page");
  return pages;
}
