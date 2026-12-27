import type { MarkdownEngine } from "./index.js";
import type { FullMarkdownEngine, FullMarkdownOptions } from "./full.js";

/** Physical paper dimensions and equal margins in millimetres. */
export interface PageLayout {
  width: number;
  height: number;
  margin: number;
}

export interface BrowserRenderOptions {
  page: PageLayout;
  /** PNG viewport in CSS pixels, including the article's padding. */
  width: number;
  scale: number;
  executablePath?: string;
  missingImage?: "error" | "alt";
  /** Milliseconds. */
  timeout: number;
}

/** An embedder such as a WebView can supply its own native print / capture backend. */
export interface BrowserAdapter {
  renderPDF(html: string, options: BrowserRenderOptions): Promise<Uint8Array>;
  renderPNG(html: string, options: BrowserRenderOptions): Promise<Uint8Array>;
}

export type ImageResource = string | { data: Uint8Array; mime: string };

export interface ExportOptions {
  /** Uses the full DocuPress renderer by default. */
  full?: FullMarkdownOptions;
  /** Supply an existing engine to reuse its syntax, plugins and rendering rules. */
  engine?: Pick<MarkdownEngine, "parse" | "renderTokens"> | Pick<FullMarkdownEngine, "renderPage">;
  title?: string;
  lang?: string;
  theme?: "docupress" | "light" | "dark";
  /** CSS pixels. */
  fontSize?: number;
  fontFamily?: string;
  lineHeight?: number;
  /** Width of the article on screen in CSS pixels. */
  contentWidth?: number;
  /** Additional trusted print / screen CSS, applied after the built-in theme. */
  css?: string;
  page?: Partial<PageLayout>;
  width?: number;
  scale?: number;
  executablePath?: string;
  timeout?: number;
  adapter?: Partial<BrowserAdapter>;
  /** Image bytes or a data URI. Only the host can grant access to files or the network. */
  resolveImage?: (src: string) => ImageResource | undefined | Promise<ImageResource | undefined>;
  /** Default is to fail rather than silently produce an incomplete export. */
  missingImage?: "error" | "alt";
  /** Set false to preserve a leading YAML block as ordinary Markdown. */
  frontmatter?: boolean;
}

export interface ExportInput {
  body: string;
  missingImage: "error" | "alt";
  title: string;
  fontSize: number;
  fontFamily: string;
  lineHeight: number;
  page: PageLayout;
}

export interface ExportDocument {
  toHTML(): Promise<string>;
  toPDF(): Promise<Uint8Array>;
  toDOCX(): Promise<Uint8Array>;
  toPNG(): Promise<Uint8Array>;
}

export interface Exporter {
  /** Rendering starts lazily and is shared by all outputs of this document. */
  parse(source: string): ExportDocument;
}
