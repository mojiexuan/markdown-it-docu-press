import { execFileSync } from "node:child_process";
import { copyFile, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { build } from "esbuild";

await rm("dist", { recursive: true, force: true });
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc"], { stdio: "inherit" });
for (const name of ["theme", "full"]) {
  await copyFile("src/" + name + ".css", "dist/" + name + ".css");
  await writeFile("dist/" + name + ".css.d.ts", "export {};\n");
}
// Optional classic script for static sites, including file:// pages.
await build({
  stdin: { contents: 'import { mountCodeBlocks } from "./src/code-controls.ts"; mountCodeBlocks(document);', resolveDir: process.cwd() },
  bundle: true, format: "iife", target: "es2020", minify: true, outfile: "dist/code-controls.global.js",
});
// The async factory lets CommonJS share the same ESM-only plugins and caches.
await writeFile("dist/full.cjs",
  'exports.createFullMarkdown = options => import("./full.js").then(m => m.createFullMarkdown(options));\n');

// NodeNext resolves a dedicated declaration tree for each module format.
for (const file of await readdir("dist")) {
  if (!file.endsWith(".d.ts")) continue;
  const types = await readFile("dist/" + file, "utf8");
  // markdown-it 15 的 CJS 声明引用 ESM 时没有指定 resolution-mode。
  // 两种入口共享同一套解析器类型，避免 Node16/Node18 的 TS1542。
  const commonjs = types.replaceAll('.js"', '.cjs"')
    .replaceAll('from "markdown-it";', 'from "markdown-it" with { "resolution-mode": "import" };');
  await writeFile("dist/" + file.replace(/\.ts$/, ".cts"), commonjs);
}
await build({
  entryPoints: ["index", "editor", "history", "dom", "typewriter", "apidoc", "chart", "frontmatter"].map(id => "src/" + id + ".ts"),
  bundle: true, packages: "external", format: "cjs", platform: "neutral",
  outdir: "dist", outExtension: { ".js": ".cjs" }, target: "es2020",
});
