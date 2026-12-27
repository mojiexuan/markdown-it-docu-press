import type { Browser, Page } from "playwright-core";
import type { BrowserRenderOptions } from "./export-types.js";

// Only import Playwright on the Node export path. Do not connect to an existing
// desktop browser, its storage or its user profile.
async function launch({ executablePath, timeout }: BrowserRenderOptions): Promise<Browser> {
  const { chromium } = await import("playwright-core");
  const options = { headless: true, timeout, chromiumSandbox: process.platform !== "linux" || process.getuid?.() !== 0 };
  if (executablePath) return chromium.launch({ ...options, executablePath });
  const errors: string[] = [];
  for (const channel of [undefined, "msedge", "chrome", "chromium"]) {
    try {
      return await chromium.launch({ ...options, ...(channel && { channel }) });
    } catch (error) {
      errors.push(String(error).split("\n")[0]!);
    }
  }
  throw new Error("Install Chromium with npx playwright-core install chromium or set executablePath. " + errors.join("; "));
}

// The regular theme intentionally scrolls wide content. In a static output
// everything must fit the available width, including code inside table cells.
const outputStyles = `
  *, *::before, *::after { animation: none !important; transition: none !important; }
  html, body { min-height: 0 !important; margin: 0; }
  .dp-markdown { overflow-wrap: anywhere; }
  .dp-markdown pre, .dp-markdown pre code, .dp-markdown pre span {
    white-space: pre-wrap !important; overflow-wrap: anywhere; overflow: visible !important;
    max-width: 100%; box-sizing: border-box;
  }
  .dp-markdown pre span.line { display: inline; }
  .dp-markdown table { display: table; table-layout: fixed; width: 100%; overflow: visible; }
  .dp-markdown th, .dp-markdown td { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
  .dp-markdown table[data-dp-compact] :is(th,td) { padding-inline: .25em; }
  .dp-markdown img, .dp-markdown .chart svg { max-width: 100%; height: auto; object-fit: contain; }
  .dp-markdown .katex-display { overflow: visible; }
  .dp-markdown .katex-display > .katex { white-space: normal; }
  .dp-markdown .spoiler { color: inherit !important; }
  .dp-markdown .shiki.has-focused .line { opacity: 1 !important; }
`;

function printStyles({ width, height, margin }: BrowserRenderOptions["page"]) {
  return `
    @page { size: ${width}mm ${height}mm; margin: ${margin}mm; }
    html { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    main.dp-markdown { max-width: none; width: auto; padding: 0; margin: 0; }
    .dp-markdown :is(h1,h2,h3,h4,h5,h6,summary,.dp-container-title,.custom-container-title,.apidoc-tab,.markdown-alert-title) {
      break-inside: avoid; break-after: avoid;
    }
    .dp-markdown p, .dp-markdown li, .dp-markdown pre { orphans: 2; widows: 2; }
    .dp-markdown :is(img,.chart svg) { max-height: ${(height - margin * 2) * .8}mm; break-inside: avoid; }
    .dp-markdown table, .dp-markdown tbody { break-inside: auto; }
    .dp-markdown thead { display: table-header-group; break-inside: avoid; break-after: avoid; }
    .dp-markdown tfoot { display: table-footer-group; break-inside: avoid; }
    .dp-markdown tr, .dp-markdown .katex-display { break-inside: avoid; }
    .dp-markdown figcaption { break-before: avoid; }
  `;
}

async function layout(page: Page, html: string, print: boolean, options: BrowserRenderOptions) {
  const url = "https://export.invalid/";
  // Set the policy in response headers, before any document node is parsed.
  // Never resolve relative assets against the user's filesystem or a server.
  await page.route("**/*", route => route.request().url() === url ? route.fulfill({
    contentType: "text/html; charset=UTF-8", body: html,
    headers: {
      "Content-Security-Policy": "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    },
  }) : route.abort());
  await page.emulateMedia({ media: print ? "print" : "screen" });
  await page.goto(url);
  const css = outputStyles + (print ? printStyles(options.page) : "");
  const sheetHeight = print ? (options.page.height - options.page.margin * 2) * 96 / 25.4 : 0;
  await page.evaluate(async ({ css, sheetHeight, missingImage }) => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);
    for (const details of Array.from(document.querySelectorAll("details"))) details.open = true;
    await Promise.all(Array.from(document.images, async image => {
      image.loading = "eager";
      if (!image.getAttribute("src")) return;
      try {
        await image.decode();
      } catch {
        if (missingImage !== "alt") throw new Error("Cannot decode image: " + image.alt);
        const alt = image.alt || "[image]";
        const caption = image.closest("figure")?.querySelector("figcaption");
        image.replaceWith(caption?.textContent?.trim() === alt ? "" : alt);
      }
    }));
    // Fixed columns on a narrow page can leave more room for padding than
    // text. Compact only dense tables, keeping normal tables at theme size.
    for (const table of Array.from(document.querySelectorAll("table"))) {
      const first = table.rows[0];
      const parent = table.parentElement;
      if (!first || !parent) continue;
      const columns = Array.from(first.cells).reduce((sum, cell) => sum + cell.colSpan, 0);
      const style = getComputedStyle(parent);
      const space = (parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / columns;
      const size = parseFloat(getComputedStyle(table).fontSize);
      if (space > 0 && space < size * 5) {
        table.dataset.dpCompact = "";
        table.style.fontSize = Math.min(size, Math.max(10, space / 4)) + "px";
      }
    }
    await document.fonts.ready;
    for (const math of Array.from(document.querySelectorAll<HTMLElement>(".katex"))) {
      const container = math.parentElement;
      if (!container) continue;
      const width = Math.max(math.scrollWidth, math.getBoundingClientRect().width);
      const available = container.clientWidth;
      if (available && width > available) {
        math.style.fontSize = parseFloat(getComputedStyle(math).fontSize) * (available - 1) / width + "px";
      }
    }
    if (!sheetHeight) return;

    // Keep short examples together. A taller example or table row must be
    // allowed to fragment, or Chromium may print a blank page then clip it.
    const blocks = "pre,blockquote,figure,ul,ol,.dp-container,.custom-container,.markdown-alert,.apidoc";
    document.querySelectorAll<HTMLElement>(blocks).forEach(block => {
      const fraction = block.matches("ul,ol") ? .33 : .92;
      block.style.breakInside = block.offsetHeight < sheetHeight * fraction ? "avoid" : "auto";
    });
    document.querySelectorAll("table").forEach(table => {
      const head = table.tHead;
      if (head && head.offsetHeight > sheetHeight / 2) {
        head.style.display = "table-row-group";
        head.style.breakInside = "auto";
      }
      const usable = sheetHeight - (head?.offsetHeight ?? 0) - 4;
      for (const row of Array.from(table.rows)) {
        if (row.offsetHeight >= usable) row.style.breakInside = "auto";
      }
    });
  }, { css, sheetHeight, missingImage: options.missingImage });
}

async function render(
  html: string, options: BrowserRenderOptions, print: boolean, output: (page: Page) => Promise<Uint8Array>,
) {
  const browser = await launch(options);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const width = print ? Math.floor((options.page.width - options.page.margin * 2) * 96 / 25.4) : options.width;
    const page = await browser.newPage({
      viewport: { width, height: print ? 800 : 1 }, deviceScaleFactor: print ? 1 : options.scale,
      offline: true, javaScriptEnabled: false, serviceWorkers: "block", reducedMotion: "reduce",
    });
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Chromium export timed out")), options.timeout);
    });
    return await Promise.race([layout(page, html, print, options).then(() => output(page)), deadline]);
  } finally {
    clearTimeout(timer);
    await browser.close();
  }
}

export function renderPDF(html: string, options: BrowserRenderOptions): Promise<Uint8Array> {
  return render(html, options, true, page => page.pdf({
    preferCSSPageSize: true, printBackground: true, tagged: true, outline: true,
  }));
}

export function renderPNG(html: string, options: BrowserRenderOptions): Promise<Uint8Array> {
  return render(html, options, false, async page => {
    const height = await page.evaluate(() => Math.max(1, document.documentElement.scrollHeight));
    const { width, scale } = options;
    const pixels = Math.ceil(width * scale) * Math.ceil(height * scale);
    if (pixels > 128_000_000 || height * scale > 512_000) {
      throw new RangeError("PNG exceeds 128 megapixels or 512000 pixels in height. Reduce scale or split the document.");
    }
    // Start each tile on an integral device-pixel boundary, including 1.25x
    // and 1.5x. Capturing clipped full-page regions avoids scroll snapping.
    const step = Math.max(4, Math.floor(Math.min(8192, 8_000_000 / (width * scale)) / scale / 4) * 4);
    const capture = (y: number) => page.screenshot({
      type: "png", fullPage: true, clip: { x: 0, y, width, height: Math.min(step, height - y) },
    });
    if (height <= step) return capture(0);
    const { stitch } = await import("./export-print-png.js");
    return stitch(capture, step, height, scale);
  });
}
