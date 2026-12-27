import core from "highlight.js/lib/core";
import json from "highlight.js/lib/languages/json";

// Avoid importing the entire language registry for ordinary JSON API examples.
export const jsonHighlighter = core.newInstance();
jsonHighlighter.registerLanguage("json", json);
