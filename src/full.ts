import { createMarkdown, type MarkdownEngine, type MarkdownOptions, type Token } from "./index.js";
import { createFullStream, type FullMarkdownStream, type FullStreamOptions } from "./full-stream.js";

export type { FullMarkdownStream, FullStreamOptions } from "./full-stream.js";

export interface FullMarkdownOptions extends MarkdownOptions {
  /** Language for built-in notices and API documentation. Defaults to Chinese. */
  language?: string;
  /** Decorate standard fences with captions, language badges and code group support. */
  codeBlocks?: boolean;
  /** Set false to render native fences without loading Shiki. Custom fences take precedence. */
  shiki?: boolean;
}

export interface RenderPageOptions {
  /** Edit source tokens before highlighting and rendering, e.g. to resolve local URLs. */
  transformTokens?: (tokens: Token[]) => void;
}

export interface RenderedPage {
  content: string;
  outline: string;
}

export interface FullMarkdownEngine {
  render(source: string): Promise<string>;
  renderPage(source: string, options?: RenderPageOptions): Promise<RenderedPage>;
  renderInline(source: string): string;
  /** Incremental native preview, followed by one complete render at end(). */
  createStream(options?: FullStreamOptions): FullMarkdownStream;
}

/**
 * Full DocuPress syntax. Each document owns its plugin state (TOC, footnotes,
 * macros, custom setup). Heavy backends are imported only for matching blocks.
 */
export async function createFullMarkdown(options: FullMarkdownOptions = {}): Promise<FullMarkdownEngine> {
  const { documentRenderer } = await import("./full-renderer.js");
  let preview: MarkdownEngine | undefined;
  const renderPage = (source: string, page?: RenderPageOptions) =>
    documentRenderer(options).renderPage(source, page);
  const render = async (source: string) => (await renderPage(source)).content;
  return {
    renderPage, render,
    renderInline: source => documentRenderer(options).renderInline(source),
    createStream(settings) {
      // Keep native block cursors available, including for long tables and
      // paragraphs. Never run user callbacks or allow raw HTML in the preview.
      preview ??= createMarkdown({
        markdown: { breaks: options.markdown?.breaks ?? true, xhtmlOut: options.markdown?.xhtmlOut ?? true },
        ...(options.classes && { classes: options.classes }),
        defaultComponents: options.defaultComponents !== false,
      });
      return createFullStream(preview, render, settings);
    },
  };
}
