import type { MarkdownEngine, MarkdownStream, StreamOptions } from "./index.js";

export type FullStreamOptions = Pick<StreamOptions, "debounceMs" | "maxWaitMs" | "onUpdate" | "onError">;

export interface FullMarkdownStream extends Omit<MarkdownStream, "end"> {
  /** Finalize once. Resolves to "" if disposed before the full render completes. */
  end(chunk?: string): Promise<string>;
}

/** Keep the lightweight stream's block patches intact until the single full pass. */
export function createFullStream(
  preview: MarkdownEngine, render: (source: string) => Promise<string>, options: FullStreamOptions = {},
): FullMarkdownStream {
  let { onUpdate } = options;
  const stream = preview.createStream(options);
  let source = "";
  let html = "";
  let disposed = false;
  let pending: Promise<string> | undefined;
  let finalize: typeof render | undefined = render;

  async function finish() {
    try {
      if (disposed) return "";
      const parsedLength = source.length;
      const result = await finalize!(source);
      if (disposed) return "";
      const patch = result === html
        ? { start: result.length, deleteCount: 0, html: "" }
        : { start: 0, deleteCount: html.length, html: result };
      html = result;
      onUpdate?.({ html, patch, stableLength: html.length, parsedLength, done: true });
      return html;
    } finally {
      source = "";
      onUpdate = finalize = undefined;
      pending = undefined;
    }
  }

  return {
    get html() { return finalize && !pending ? stream.html : html; },
    push(chunk) {
      if (!finalize || pending) throw new Error("Stream is closed");
      source += chunk;
      stream.push(chunk);
    },
    flush() { return finalize && !pending ? stream.flush() : html; },
    end(chunk = "") {
      if (!finalize || pending) {
        if (chunk) return Promise.reject(new Error("Stream is closed"));
        return pending ?? Promise.resolve(html);
      }
      source += chunk;
      html = stream.html;
      stream.dispose();
      // Set the closed state before user-supplied hooks can re-enter.
      return pending = Promise.resolve().then(finish);
    },
    dispose() {
      disposed = true;
      stream.dispose();
      onUpdate = finalize = undefined;
      html = source = "";
    },
  };
}
