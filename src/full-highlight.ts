import type { Token } from "./index.js";
import {
  createBundledHighlighter, createSingletonShorthands, guessEmbeddedLanguages, type ShikiTransformer,
} from "shiki/core";
import { bundledLanguages } from "shiki/langs";
import { createOnigurumaEngine } from "shiki/engine/oniguruma";
import {
  transformerNotationDiff,
  transformerNotationHighlight,
  transformerNotationWordHighlight,
  transformerNotationFocus,
  transformerNotationErrorLevel,
  transformerMetaHighlight,
  transformerRenderWhitespace,
  transformerMetaWordHighlight,
  transformerRemoveNotationEscape,
} from "@shikijs/transformers";

// Share grammars between pages. Keep Shiki's language coverage but exclude the
// unused theme catalogue from client builds.
const createHighlighter = createBundledHighlighter({
  langs: bundledLanguages,
  themes: {
    "min-dark": () => import("@shikijs/themes/min-dark"),
    "min-light": () => import("@shikijs/themes/min-light"),
  },
  engine: () => createOnigurumaEngine(import("shiki/wasm")),
});
const { codeToHtml } = createSingletonShorthands(createHighlighter, { guessEmbeddedLanguages });

const trimLastLine: ShikiTransformer = {
  name: "docupress:trim-last-line",
  code(node) {
    const last = node.children[node.children.length - 1];
    if (last?.type === "element" && !last.children.length) node.children.pop();
  },
};

export async function highlight(token: Token) {
  const info = (typeof token.meta?.fenceInfo === "string" ? token.meta.fenceInfo : token.info).trim();
  const language = info.split(/[\s{]/, 1)[0]!;
  const lang = Object.prototype.hasOwnProperty.call(bundledLanguages, language) || language === "ansi" ? language : "text";
  const html = await codeToHtml(token.content, {
    lang,
    meta: { __raw: info.slice(language.length).trim() },
    themes: { dark: "min-dark", light: "min-light" },
    defaultColor: false,
    transformers: [
      trimLastLine,
      transformerNotationDiff(),
      transformerNotationHighlight(),
      transformerNotationWordHighlight(),
      transformerNotationFocus(),
      transformerNotationErrorLevel(),
      transformerMetaHighlight(),
      transformerRenderWhitespace(),
      transformerMetaWordHighlight(),
      transformerRemoveNotationEscape(),
    ],
  });
  // 仅替换已高亮的代码块，其余 Token 仍由核心渲染。
  token.type = "html_block";
  token.content = html + "\n";
}
