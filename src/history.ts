import type { MarkdownEngine } from "./index.js";

export interface HistoryMessage {
  /** Stable string or finite number. Must be unique within the requested window. */
  readonly id: string | number;
  readonly source: string;
}

export interface RenderedMessage {
  readonly id: string | number;
  readonly html: string;
}

export interface HistoryRenderer {
  /** Render only [start, end). Both indices must be integers within 0..messages.length. */
  render(messages: readonly HistoryMessage[], start: number, end: number): readonly RenderedMessage[];
  /** Drop cached results when leaving a conversation or changing rendering dependencies. */
  clear(): void;
}

interface Entry {
  source: string;
  result?: RenderedMessage;
}

/**
 * The host chooses the window. Only the last successful window is cached.
 * Matching IDs and source strings keep their result identity even after a reorder.
 * No input array or message object is retained.
 */
export function createHistoryRenderer(md: Pick<MarkdownEngine, "render">): HistoryRenderer {
  if (typeof md?.render !== "function") throw new TypeError("Expected a Markdown renderer");
  let visible = new Map<HistoryMessage["id"], Entry>();

  return {
    render(messages, start, end) {
      if (!Array.isArray(messages)) throw new TypeError("Expected a message array");
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || end > messages.length) {
        throw new RangeError("Expected 0 <= start <= end <= messages.length with integer indices");
      }

      // Validate and snapshot only the requested rows before calling user code.
      const next = new Map<HistoryMessage["id"], Entry>();
      for (let i = start; i < end; i++) {
        const message = messages[i];
        if (!message) throw new TypeError(`Missing message at index ${i}`);
        const { id, source } = message;
        if ((typeof id !== "string" && !Number.isFinite(id)) || typeof source !== "string") {
          throw new TypeError(`Invalid message id or source at index ${i}`);
        }
        if (next.has(id)) throw new RangeError(`Duplicate message id at index ${i}`);
        const cached = visible.get(id);
        next.set(id, cached?.source === source ? cached : { source });
      }

      const results: RenderedMessage[] = [];
      for (const [id, entry] of next) {
        if (!entry.result) {
          const html = md.render(entry.source);
          if (typeof html !== "string") throw new TypeError("Expected the renderer to return HTML text");
          entry.result = Object.freeze({ id, html });
        }
        results.push(entry.result);
      }
      // A failed render leaves the previous window intact for a retry.
      visible = next;
      return results;
    },
    clear() {
      visible.clear();
    },
  };
}
