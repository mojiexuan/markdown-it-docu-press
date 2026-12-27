import type {
  BrowserRenderOptions, Exporter, ExportInput, ExportOptions,
} from "./export-types.js";

export type {
  BrowserAdapter, BrowserRenderOptions, ExportDocument, Exporter, ExportOptions, ImageResource, PageLayout,
} from "./export-types.js";

function range(value: number, min: number, max: number, name: string) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

function dimensions(options: ExportOptions): BrowserRenderOptions {
  const width = range(options.width ?? 896, 320, 4096, "width");
  const scale = range(options.scale ?? 2, 1, 4, "scale");
  if (!Number.isInteger(width) || !Number.isInteger(scale * 4)) {
    throw new RangeError("width must be an integer and scale must be a multiple of 0.25");
  }
  const page = {
    width: range(options.page?.width ?? 210, 60, 1200, "page.width"),
    height: range(options.page?.height ?? 297, 60, 1200, "page.height"),
    margin: range(options.page?.margin ?? 18, 0, 500, "page.margin"),
  };
  if (Math.min(page.width, page.height) - page.margin * 2 < 30) {
    throw new RangeError("The margins leave less than 30 mm for content");
  }
  return {
    page, width, scale, missingImage: options.missingImage ?? "error",
    timeout: range(options.timeout ?? 60000, 1, 600000, "timeout"),
    ...(options.executablePath && { executablePath: options.executablePath }),
  };
}

/** A document shares one rendering and one image resolution pass across all formats. */
export function createExporter(options: ExportOptions = {}): Exporter {
  const browser = dimensions(options);
  const settings = {
    ...options,
    contentWidth: range(options.contentWidth ?? 800, 160, 4096, "contentWidth"),
    fontSize: range(options.fontSize ?? 16, 8, 96, "fontSize"),
    lineHeight: range(options.lineHeight ?? 1.8, 1, 4, "lineHeight"),
    fontFamily: options.fontFamily ?? 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    page: browser.page,
  };
  if (/[;{}<>\\\n\r]/.test(settings.fontFamily)) throw new TypeError("Invalid fontFamily");
  if (options.full && options.engine) throw new TypeError("Choose full or engine, not both");

  return {
    parse(source) {
      let pending: Promise<ExportInput> | undefined;
      let html: Promise<string> | undefined;
      const render = () => pending ??= import("./export-document.js").then(m => m.prepare(source, settings));
      const toHTML = () => html ??= render().then(async input =>
        (await import("./export-html.js")).standalone(input, settings));
      async function capture(method: "renderPDF" | "renderPNG") {
        const markup = await toHTML();
        const adapter = settings.adapter?.[method] ? settings.adapter : await import("#dp-chromium");
        return adapter[method]!(markup, { ...browser, page: { ...browser.page } });
      }
      return {
        toHTML,
        toPDF: () => capture("renderPDF"),
        toPNG: () => capture("renderPNG"),
        async toDOCX() {
          const input = await render();
          return (await import("./export-docx.js")).toDOCX(input);
        },
      };
    },
  };
}
