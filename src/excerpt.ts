import { createMarkdown, type MarkdownEngine, type MarkdownOptions, type Token } from "./index.js";
import { parseYaml } from "./frontmatter.js";

const defaults: MarkdownOptions = {};
const engines = new WeakMap<MarkdownOptions, MarkdownEngine>();

function excerptEngine(options: MarkdownOptions) {
  let engine = engines.get(options);
  if (!engine) {
    // Recognize HTML as separate tokens to discard it. This parser never renders.
    engine = createMarkdown({ ...options, markdown: { ...options.markdown, html: true } });
    engines.set(options, engine);
  }
  return engine;
}

/** Extract plain text from a bounded note preview, never invoking HTML renderers. */
export function extractExcerpt(source: string, title: string, options: MarkdownOptions = defaults): string {
  const engine = excerptEngine(options);
  let body = source.slice(0, 1536).replace(/^\uFEFF/, "");
  try {
    body = parseYaml(body).content;
  } catch {
    // Keep malformed front matter visible as ordinary Markdown, as in the editor.
  }
  const parts: string[] = [];
  // Inline scripts and styles can span paragraph boundaries.
  let hidden = "";
  function inlineText(tokens: readonly Token[]) {
    let text = "";
    for (const token of tokens) {
      if (token.type === "html_inline") {
        const match = /^<(\/?)(script|style|iframe|template|noscript)\b/i.exec(token.content);
        if (!match) continue;
        const tag = match[2]!.toLowerCase();
        if (!hidden && !match[1]) hidden = tag;
        else if (hidden === tag && match[1]) hidden = "";
      } else if (!hidden) {
        if (token.type === "text") {
          // An incomplete image or HTML tag at the read boundary may remain
          // plain text. Do not strip this syntax from actual code examples.
          const end = token.content.search(/!\[[^\]\n]*\]\(|<\/?[a-z][\w:-]*(?=[\s/>])/i);
          if (end >= 0) return (text + token.content.slice(0, end)).trim();
          text += token.content;
        } else if (token.type === "code_inline" || token.type === "math_inline") {
          text += token.content;
        } else if (token.type === "softbreak" || token.type === "hardbreak") {
          text += " ";
        }
      }
    }
    return text.trim();
  }

  function collect(tokens: readonly Token[]) {
    for (const [index, token] of tokens.entries()) {
      if (token.type === "dp_component") {
        // Titles are stored as raw strings, not as children of the body.
        if (token.content) collect(engine.parse(token.content));
        collect(token.children ?? []);
      } else if (token.type === "inline") {
        const text = inlineText(token.children ?? []);
        if (tokens[index - 1]?.type === "heading_open" && text.toLowerCase() === title.toLowerCase()) continue;
        if (text) parts.push(text);
      } else if (hidden && token.type === "html_block") {
        if (/<\/(\w+)\s*>/i.exec(token.content)?.[1]?.toLowerCase() === hidden) hidden = "";
      } else if (!hidden && (token.type === "fence" || token.type === "code_block" || token.type === "math_block")) {
        parts.push(token.content);
      }
    }
  }
  collect(engine.parse(body));
  const text = parts.join(" ");
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 180).join("");
}
