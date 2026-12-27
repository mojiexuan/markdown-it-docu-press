import { readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { build } from "esbuild";

// Standalone documents use the same scoped theme as the screen renderer.
// Emit the KaTeX assets in their own chunk so ordinary notes load no fonts.
export async function buildExport() {
  const theme = await readFile("src/theme.css", "utf8");
  const full = await readFile("src/full.css", "utf8");
  const combined = theme + "\n" + full.replace(/^@import\s+[^;]+;/gm, "");
  await cssModule("theme", combined);
  const path = import.meta.resolve("katex/dist/katex.min.css");
  const license = await readFile(new URL("../LICENSE", path), "utf8");
  const math = (await readFile(new URL(path), "utf8")).replace(
    /src:url\((fonts\/[\w.-]+\.woff2)\)[^}]+/g,
    (_, file) => 'src:url(data:font/woff2;base64,' + readFileSync(new URL(file, path)).toString("base64") + ') format("woff2")',
  );
  if (math.includes("url(fonts/") || !math.includes("data:font/woff2;")) throw new Error("Unexpected KaTeX CSS");
  await cssModule("katex", "/*! " + license + " */\n" + math);
  // Keep native import() to share the lazy ESM backends across both entry points.
  await build({
    entryPoints: ["src/export.ts"], outfile: "dist/export.cjs", bundle: false,
    platform: "node", format: "cjs", target: "node20",
  });
}

function cssModule(name, css) {
  return writeFile("dist/export-" + name + ".js", "export const css = " + JSON.stringify(css) + ";\n");
}
