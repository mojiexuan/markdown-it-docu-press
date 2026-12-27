import { build } from "esbuild";

await build({
  entryPoints: ["examples/main.ts"],
  outfile: "examples/bundle.js",
  bundle: true,
  target: "es2020",
});
console.log("Open examples/index.html in a browser.");
