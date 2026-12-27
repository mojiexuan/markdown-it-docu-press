import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createFullMarkdown } from "markdown-it-docu-press/full";

const theme = import.meta.resolve("markdown-it-docu-press/theme.css");
const full = import.meta.resolve("markdown-it-docu-press/full.css");

function fixture(t, html) {
  const { window } = new JSDOM(html, { url: full });
  t.after(() => window.close());
  return window;
}

function apply(window, url) {
  const style = window.document.createElement("style");
  style.textContent = readFileSync(new URL(url), "utf8");
  window.document.head.append(style);
  return [...style.sheet.cssRules];
}

test("ESM and CommonJS expose the same styles and full mode reuses the standalone theme", t => {
  const require = createRequire(import.meta.url);
  for (const [name, url] of [["theme", theme], ["full", full]]) {
    assert.equal(require.resolve("markdown-it-docu-press/" + name + ".css"), fileURLToPath(url));
  }
  const window = fixture(t, "");
  const imports = rules => rules.filter(rule => rule.href).map(rule => rule.href);
  assert.deepEqual(imports(apply(window, theme)), []);
  const dependencies = imports(apply(window, full));
  assert.ok(dependencies.some(href => new URL(href, full).href === theme));
  assert.ok(dependencies.includes("katex/dist/katex.min.css"));
});

test("loading either stylesheet leaves host typography and similarly named components alone", t => {
  const window = fixture(t, `
    <main><h1>Host</h1><p><a href="/">Link</a></p><pre class="shiki"><code>Text</code></pre>
    <table><tr><th>Cell</th></tr></table><aside class="markdown-alert">Notice</aside>
    <div class="chart-mobile">Chart</div></main>`);
  const nodes = [...window.document.querySelectorAll("html, body, main, main *")];
  const snapshot = () => nodes.map(node => {
    const style = window.getComputedStyle(node);
    return [style.color, style.backgroundColor, style.fontFamily, style.fontSize, style.lineHeight,
      style.margin, style.padding, style.border, style.display, style.getPropertyValue("--dp-accent")];
  });
  const original = snapshot();
  for (const url of [theme, full]) {
    apply(window, url);
    assert.deepEqual(snapshot(), original);
  }
});

test("long text wraps while code and wide tables can scroll inside the Markdown column", t => {
  const window = fixture(t, `
    <article class="dp-markdown"><p>Text</p><img alt="Cover">
      <pre><code>Source</code></pre><table><tr><td>Data</td></tr></table>
    </article>`);
  apply(window, theme);
  const style = selector => window.getComputedStyle(window.document.querySelector(selector));
  assert.equal(style("p").overflowWrap, "anywhere");
  for (const selector of ["img", "pre", "table"]) {
    assert.equal(style(selector).maxWidth, "100%", selector);
  }
  for (const selector of ["pre", "table"]) {
    assert.match(style(selector).overflowX, /^(auto|scroll)$/, selector);
  }
});

test("read-only tasks use the theme accent and only completed labels are muted and struck through", async t => {
  const md = await createFullMarkdown();
  const html = await md.render("- [x] Parent\n  - [ ] Pending child");
  const window = fixture(t, `<article class="dp-markdown">${html}
    <span style="color: var(--dp-muted); accent-color: var(--dp-accent)"></span></article>`);
  apply(window, theme);
  apply(window, full);
  const article = window.document.querySelector("article");
  const [done, pending] = article.querySelectorAll("label");
  const boxes = [...article.querySelectorAll('input[type="checkbox"]')];
  assert.deepEqual(boxes.map(box => [box.checked, box.disabled]), [[true, true], [false, true]]);
  const style = node => window.getComputedStyle(node);
  for (const mode of ["light", "dark"]) {
    article.dataset.theme = mode;
    const reference = style(article.lastElementChild);
    for (const box of boxes) assert.equal(style(box).accentColor, reference.accentColor);
    assert.equal(style(done).color, reference.color);
    assert.equal(style(done).textDecorationLine, "line-through");
    assert.equal(style(pending).color, style(article).color);
    assert.equal(style(pending).textDecorationLine, "none");
  }
});

test("alerts, nested containers and quotes have no accent stripe on either side", t => {
  const window = fixture(t, `
    <article class="dp-markdown">
      <blockquote>Quote</blockquote>
      <aside class="dp-container" data-type="info">Info</aside>
      <details open class="custom-container custom-container-details">
        <summary>Details</summary>
        <div class="markdown-alert markdown-alert-tip">Tip</div>
      </details>
    </article>`);
  apply(window, theme);
  apply(window, full);
  const article = window.document.querySelector("article");
  for (const mode of ["light", "dark"]) {
    article.dataset.theme = mode;
    for (const el of article.querySelectorAll("blockquote, aside, details, div")) {
      const style = window.getComputedStyle(el);
      assert.equal(style.borderInlineStart, style.borderInlineEnd, el.tagName);
      assert.equal(style.borderLeft, style.borderRight, el.tagName);
      assert.equal(style.borderLeft, style.borderTop, el.tagName);
    }
  }
});

test("a single wrapper class customizes colors and typography across light and dark modes", t => {
  // Load the consumer's class first to exercise the specificity of the shipped defaults.
  const window = fixture(t, `
    <style>
      .reader {
        --dp-text: sienna;
        --dp-heading: indigo;
        --dp-accent: teal;
        --dp-font: serif;
        --dp-font-size: 125%;
        --dp-line-height: 2;
      }
      .reference {
        color: var(--dp-text);
        font-family: var(--dp-font);
        font-size: var(--dp-font-size);
        line-height: var(--dp-line-height);
      }
    </style>
    <article class="dp-markdown reader"><h2>Title</h2><a href="/">Link</a></article>
    <article class="dp-markdown">Default</article>
    <div class="reader reference">
      <span style="color: var(--dp-heading)"></span><span style="color: var(--dp-accent)"></span>
    </div>`);
  const [custom, standard] = window.document.querySelectorAll("article");
  const reference = window.document.querySelector("div");
  const style = node => window.getComputedStyle(node);
  apply(window, theme);
  apply(window, full);
  const backgrounds = new Set();
  for (const mode of ["light", "dark", "light"]) {
    custom.dataset.theme = standard.dataset.theme = mode;
    backgrounds.add(style(standard).backgroundColor);
    assert.equal(style(standard).colorScheme, mode);
    for (const key of ["color", "fontFamily", "fontSize", "lineHeight"]) {
      assert.equal(style(custom)[key], style(reference)[key], mode + " " + key);
    }
    assert.equal(style(custom.querySelector("h2")).color, style(reference.firstElementChild).color);
    assert.equal(style(custom.querySelector("a")).color, style(reference.lastElementChild).color);
  }
  assert.equal(backgrounds.size, 2);
});
