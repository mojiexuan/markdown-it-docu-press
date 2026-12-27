import type { Token } from "./index.js";
import { codeInfo } from "./code-blocks.js";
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
  const { language, meta } = codeInfo(token);
  const lang = Object.prototype.hasOwnProperty.call(bundledLanguages, language) || language === "ansi" ? language : "text";
  const html = await codeToHtml(token.content, {
    lang,
    meta: { __raw: meta },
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
  // Keep the original fence and its metadata available for groups and captions.
  token.meta = { ...token.meta, dpHighlighted: html + "\n" };
}
