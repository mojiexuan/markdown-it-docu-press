import type { MarkdownEngine, MarkdownStream, StreamOptions } from "./index.js";
import { createSurface } from "./typewriter-dom.js";

export type TypewriterOptions = Pick<StreamOptions,
  "incremental" | "deferHighlight" | "deferPlugins" | "onUpdate" | "onError">;

export interface Typewriter {
  /** Buffer decoded Markdown deltas. The writer owns the target's children. */
  push(chunk: string): void;
  /** Drain all buffered text and resolve after the last fade. Resolves to "" on cancellation. */
  end(chunk?: string): Promise<string>;
  /** Immediately reveal the whole response and return final HTML. */
  finish(): string;
  /** Cancel without showing the rest of the buffered response. */
  dispose(): void;
}

const interval = 24;
const batch = 512;

// Keep a short unfinished Markdown construct in the network buffer. This
// avoids flashing e.g. the URL between receiving "[label](" and its ")". The
// parser, not these look-ahead hints, always decides the actual markup.
function safeEnd(text: string, lineStart: boolean) {
  const line = text.lastIndexOf("\n") + 1;
  const last = text.slice(line);
  if ((line || lineStart) && /^ {0,3}(?:[#]{1,6}|[-+*~>]|\d{1,9}[.)]?|:{1,2}|:{3,}.*|[`~]{2,}.*|[|].*|[-: |]+)$/.test(last)) {
    return line;
  }
  for (let i = 0; i < last.length; i++) {
    const ch = last[i]!;
    if (ch === "\\") {
      if (++i === last.length) return line + i - 1;
    } else if (ch === "!" && i === last.length - 1) {
      return line + i;
    } else if (ch === "[") {
      const end = last.indexOf("]", i + 1);
      const start = line + (last[i - 1] === "!" ? i - 1 : i);
      if (end < 0 || end === last.length - 1 || last[end + 1] === ":") return start;
      i = end;
      if (last[end + 1] === "(") {
        i = last.indexOf(")", end + 2);
        if (i < 0) return start;
      }
    } else if (ch === "`" || ch === "*" || ch === "_" || ch === "~") {
      if (ch === "_" && i && /\w/.test(last[i - 1]!)) continue;
      let end = i + 1;
      while (last[end] === ch) end++;
      if (end === last.length) return line + i;
      if (/\s/.test(last[end]!)) { i = end; continue; }
      const close = last.indexOf(last.slice(i, end), end);
      if (close < 0) return line + i;
      i = close + end - i - 1;
    }
  }
  return text.length;
}

// Do not cut a surrogate pair, and prefer line boundaries for long bursts.
function take(input: string, closed: boolean, lineStart: boolean, timedOut: boolean) {
  let end = Math.min(input.length, batch);
  if (end < input.length) {
    const line = input.lastIndexOf("\n", end - 1);
    if (line >= batch / 2) end = line + 1;
  }
  if (!timedOut && (!closed || end < input.length)) {
    const safe = safeEnd(input.slice(0, end), lineStart);
    if (safe || input.length < batch) end = safe;
  }
  if ((!closed || end < input.length) && /[\uD800-\uDBFF]/.test(input[end - 1]!)) end--;
  return input.slice(0, end);
}

/** A buffered, grapheme-paced Markdown stream for one browser element. */
export function createTypewriter(md: MarkdownEngine, target: Element, options: TypewriterOptions = {}): Typewriter {
  const view = target.ownerDocument.defaultView;
  if (!view?.requestAnimationFrame) throw new TypeError("Expected a browser element with requestAnimationFrame");
  const win = view;
  const reduced = win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let surface: ReturnType<typeof createSurface> | undefined = createSurface(target, new win.MutationObserver(() => {}));
  let raw = "", result = "";
  let frame: number | undefined;
  let due = 0;
  let lineStart = true;
  let heldSince: number | undefined;
  let closed = false, rendered = false, instant = !!reduced;
  let { onUpdate, onError } = options;
  let resolve: (html: string) => void;
  let reject: (reason: unknown) => void;
  const completed = new Promise<string>((ok, fail) => { resolve = ok; reject = fail; });
  // A frame may fail before the caller has had a chance to await end().
  void completed.catch(() => {});
  let stream: MarkdownStream | undefined = md.createStream({
    ...options, debounceMs: 0, onUpdate(event) {
      if (instant) surface!.apply(event);
      else surface!.update(event);
      onUpdate?.(event);
    },
  });
  target.replaceChildren();

  function release() {
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    frame = undefined;
    stream?.dispose();
    stream = surface = onUpdate = onError = undefined;
    raw = "";
    closed = true;
  }

  function stop(error: unknown) {
    const notify = onError;
    surface?.clear(false);
    release();
    reject(error);
    notify?.(error);
  }

  function schedule() {
    if (frame === undefined && stream) frame = win.requestAnimationFrame(tick);
  }

  function tick(now: number) {
    frame = undefined;
    try {
      if (!surface || !stream) return;
      let moving = surface.paint(now);
      let waiting = true;
      if (now >= due || instant) {
        const start = due && now - due < interval ? due : now;
        let emitted = !instant && surface.reveal(start);
        if (!emitted && !rendered && (raw || closed)) {
          const timedOut = heldSince !== undefined && now - heldSince >= 720;
          const chunk = instant ? raw : take(raw, closed, lineStart, timedOut);
          raw = raw.slice(chunk.length);
          if (chunk) {
            heldSince = undefined;
            lineStart = /[\r\n]$/.test(chunk);
          }
          if (closed && !raw) {
            rendered = true;
            result = stream.end(chunk);
          } else if (chunk) {
            stream.push(chunk);
          } else {
            heldSince ??= now;
            waiting = !timedOut && !/^[\uD800-\uDBFF]$/.test(raw);
          }
          if (!surface) return;
          emitted = !instant && surface.reveal(start);
        }
        if (emitted) {
          due = start + interval;
          moving = surface.paint(now);
        } else {
          due = 0;
          if (!raw || instant) waiting = false;
          if (rendered && !moving) {
            release();
            resolve(result);
            return;
          }
        }
      }
      if (moving || waiting) schedule();
    } catch (error) {
      stop(error);
    }
  }

  function enqueue(chunk: string) {
    if (closed) throw new Error("Typewriter is closed");
    if (!chunk) return;
    raw += chunk;
    schedule();
  }

  return {
    push: enqueue,
    end(chunk = "") {
      if (chunk) enqueue(chunk);
      if (!closed) {
        closed = true;
        schedule();
      }
      return completed;
    },
    finish() {
      if (!stream) return result;
      try {
        instant = closed = true;
        surface!.clear(true);
        if (!rendered) result = stream.end(raw);
        release();
        resolve(result);
        return result;
      } catch (error) {
        stop(error);
        throw error;
      }
    },
    dispose() {
      surface?.clear(false);
      release();
      result = "";
      resolve("");
    },
  };
}
