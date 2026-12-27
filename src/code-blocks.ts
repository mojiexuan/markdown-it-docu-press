import type { Component, MarkdownIt, Token } from "./index.js";

// Fence decorations are metadata, never HTML, class names or remote image URLs.
export function codeInfo(token: Token) {
  const info = (typeof token.meta?.fenceInfo === "string" ? token.meta.fenceInfo : token.info).trim();
  const language = info.split(/[\s{\[]/, 1)[0]!;
  let title = "", file = "", icon = "";
  const rawMeta = info.slice(language.length).trimStart();
  const meta = rawMeta
    .replace(/(?:^|\s)(?:\[((?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])+)\]|(icon|file|title)=(?:"([^"]*)"|'([^']*)'|([^\s]+)))(?=\s|$)/g,
      (original, caption, key, quoted, single, value) => {
        const text = (caption ?? quoted ?? single ?? value).trim();
        if (key === "file") file = text;
        else if (key === "icon") icon = text;
        else if (!title) title = text;
        else return original;
        return " ";
      }).trim();
  return { language, title, icon, file, meta, rawMeta };
}

const icons = new Map(Object.entries({
  ts: "TS", typescript: "TS", js: "JS", javascript: "JS", react: "⚛", tsx: "⚛",
  bun: "🥟", css: "#", html: "<>", json: "{}", md: "M↓",
}));

// Only built-in icons can emit SVG. User-defined labels are escaped text.
const glyphs = new Map(Object.entries({
  vue: '<path fill="#42b883" d="M0 2h4.8L9 9l4.2-7H18L9 17z"/><path fill="#34495e" d="M4 2h3l2 3.4L11 2h3L9 10.5z"/>',
  npm: '<path fill="#cb2727" d="M0 0h18v18H0z"/><path fill="white" d="M4 4h10v10h-3V7H9v7H4z"/>',
  pnpm: '<path fill="#f6a800" d="M0 0h5v5H0zm6 0h5v5H6zm6 0h5v5h-5zm0 6h5v5h-5z"/>'
    + '<path fill="currentColor" d="M6 6h5v5H6zm-6 6h5v5H0zm6 0h5v5H6zm6 0h5v5h-5z"/>',
  yarn: '<circle fill="#2188b5" cx="8" cy="9" r="7.5"/>'
    + '<path fill="none" stroke="white" d="M2 6q7 0 11 8M4 4q7 0 11 8M4 15q1-4 5-7m-3 8q1-3 5-6"/>'
    + '<path fill="none" stroke="#2188b5" stroke-width="1.5" d="M9 16q6 1 8-2"/>',
}));

function iconHtml(name: string, escape: (s: string) => string) {
  if (!name) return "";
  const id = name.toLowerCase();
  const paths = glyphs.get(id);
  if (paths) return `<svg aria-hidden="true" class="dp-code-icon" data-icon="${id}" viewBox="0 0 18 18" width="16" height="16">${paths}</svg>`;
  const label = icons.get(id);
  const type = label ? id : "text";
  return `<span aria-hidden="true" class="dp-code-icon" data-icon="${type}">${escape(label ?? name)}</span>`;
}

/** Invalid groups keep their entire body, including prose and custom renderers. */
export const codeGroup: Component = ({ html, tokens, title, escapeHtml }) => {
  if (!tokens.length || !tokens.every(t => t.type === "fence" && t.meta?.dpCode)) return html;
  return `<div class="dp-code-group" data-title="${escapeHtml(title)}">${html}</div>`;
};

export function installCodeBlocks(md: MarkdownIt, decorate: boolean, custom?: Readonly<Record<string, unknown>>) {
  const render = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, index, options, env, renderer) => {
    const token = tokens[index]!;
    const { language, title, icon, file, rawMeta } = codeInfo(token);
    const highlighted = token.meta?.dpHighlighted;
    let output: string;
    if (typeof highlighted === "string") {
      output = highlighted;
    } else {
      // Native and user fences split on whitespace. Keep all source metadata,
      // including ranges removed by the attributes plugin, for these callbacks.
      const original = token.info;
      if (rawMeta) token.info = language ? language + " " + rawMeta : "";
      try {
        output = render(tokens, index, options, env, renderer);
      } finally {
        token.info = original;
      }
    }
    if (!decorate || !output.startsWith("<pre")) return output;
    if (custom && Object.prototype.hasOwnProperty.call(custom, language)) return output;
    const escape = md.utils.escapeHtml;
    const name = file || title;
    const caption = name ? `<div class="dp-code-name">${iconHtml(icon, escape)}${escape(name)}</div>` : "";
    const attributes = ` data-tab="${escape(title || file || language)}" data-icon="${escape(icon)}"`
      + (file ? ' data-file=""' : "");
    const lang = language ? `<span class="dp-code-lang">${escape(language)}</span>` : "";
    token.meta = { ...token.meta, dpCode: true };
    return `<div class="dp-code"${attributes}>${caption}<div class="dp-code-body">${lang}${output.trimEnd()}</div></div>\n`;
  };
}
