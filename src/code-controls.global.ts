import { mountCodeBlocks } from "./code-controls.js";

// A classic script can be loaded before the article, after it, or from a bundle.
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => mountCodeBlocks(document), { once: true });
  } else {
    mountCodeBlocks(document);
  }
}
