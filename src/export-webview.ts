// Browser bundlers resolve this tiny fallback instead of packaging Playwright or Node builtins.
import type { BrowserAdapter } from "./export-types.js";

export const renderPDF: BrowserAdapter["renderPDF"] = async () => {
  throw new Error("PDF export in a WebView requires adapter.renderPDF, or export from Node.js.");
};
export const renderPNG: BrowserAdapter["renderPNG"] = async () => {
  throw new Error("PNG export in a WebView requires adapter.renderPNG, or export from Node.js.");
};
