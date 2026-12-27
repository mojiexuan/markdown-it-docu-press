import type { Env, MarkdownIt } from "markdown-it";
import { splitAt } from "./stream-boundary.js";
import { isClosedFence } from "./components.js";
import { resumeBlock, type BlockCursor, type BlockPatch } from "./stream-block.js";

export interface HtmlPatch {
  /** UTF-16 offset into the previous HTML string. Always a block boundary. */
  readonly start: number;
  /** Number of UTF-16 code units removed from start to the old end. */
  readonly deleteCount: number;
  readonly html: string;
}

export interface StreamUpdate {
  readonly html: string;
  readonly patch: HtmlPatch;
  /** A DOM sink can apply this edit instead of replacing the mutable block. */
  readonly blockPatch?: BlockPatch;
  /** End of the reusable HTML prefix. A late reference definition can invalidate it. */
  readonly stableLength: number;
  /** Number of source code units parsed in this update, including any fallback. */
  readonly parsedLength: number;
  readonly done: boolean;
}

export interface StreamOptions {
  /** Trailing debounce. Zero disables batching. Default 32 ms. */
  debounceMs?: number;
  /** Force an update during continuous input. Default 100 ms. */
  maxWaitMs?: number;
  /** Defaults to false for setup plugins or raw HTML. Enable only for block-local plugins. */
  incremental?: boolean;
  /** Render a standalone native code fence as plain text until it closes or end() is called. */
  deferHighlight?: boolean;
  /** With setup plugins, preview native Markdown and run the configured renderer once at end(). */
  deferPlugins?: boolean;
  onUpdate?: (update: StreamUpdate) => void;
  /** Handle failures from timer-driven updates. Synchronous calls still throw. */
  onError?: (error: unknown) => void;
}

export interface MarkdownStream {
  readonly html: string;
  /** Append a delta, not the whole message. */
  push(chunk: string): void;
  /** Synchronously deliver pending text and return the current HTML. */
  flush(): string;
  /** Flush the last optional delta and deliver done exactly once. */
  end(chunk?: string): string;
  /** Cancel outstanding timers and release buffered text without notifying. */
  dispose(): void;
}

function delay(value: number) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError("Expected a finite, non-negative delay");
  return value;
}

// Large renderer results can be ropes retaining thousands of string fragments,
// including slices of the input. Materialize only committed or full results.
function compact(html: string) {
  return html.length < 4096 ? html : (" " + html).slice(1);
}

interface References {
  entries: NonNullable<Env["references"]>;
  longest: number;
  remaining: number;
}

// markdown-it resets its reference expansion budget for each parse. Charge
// a conservative upper bound, including any partial block at a checkpoint.
// Fall back before a single expansion could be rejected in the full document.
function charge(env: Env, length: number, previous?: References): References {
  const entries = env.references!;
  let longest = previous?.longest ?? 0;
  if (!previous) {
    for (const { href, title } of Object.values(entries)) longest = Math.max(longest, href.length + title.length);
  }
  const used = Math.max(100000, length) - env.referenceBudget!;
  return { entries, longest, remaining: (previous?.remaining ?? 100000) - used };
}

export function createStream(parser: MarkdownIt, options: StreamOptions = {}, canCache: boolean,
  nativeFences: boolean, nativeContainers: boolean, finishWith?: MarkdownIt): MarkdownStream {
  const debounceMs = delay(options.debounceMs ?? 32);
  const maxWaitMs = delay(options.maxWaitMs ?? 100);
  let incremental = options.incremental ?? canCache;
  let { onUpdate, onError } = options;
  const deferHighlight = canCache && nativeFences && options.deferHighlight && parser.options.highlight;
  const plainOptions = deferHighlight ? { ...parser.options, highlight: null } : undefined;
  let deferred = false;
  let engine: MarkdownIt | undefined = parser;
  let cursor: BlockCursor | undefined;
  let references: References | undefined;
  let tableBudget: number | undefined;
  let prefix = "";
  let prefixHtml = "";
  let tail = "";
  let delta = "";
  let tailHtml = "";
  let dirty = false;
  let ended = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
    clearTimeout(deadline);
    timer = deadline = undefined;
  }

  function update(done: boolean) {
    cancel();
    if (!dirty && !done) return;
    const md = engine!;
    let blockPatch: BlockPatch | undefined;
    let start = prefixHtml.length;
    let removed = tailHtml;
    let stable = "";
    let pending = tailHtml;
    let offset = 0;
    let parsedLength = 0;
    const appended = delta;
    tail += appended;
    delta = "";
    if (done && finishWith) {
      // The final pass can rewrite any part of the preview. Commit only after
      // it succeeds, so a failing plugin can be retried without losing text.
      parsedLength = prefix.length + tail.length;
      cursor = undefined;
      pending = finishWith.render(prefix + tail);
      removed = prefixHtml + tailHtml;
      prefixHtml = "";
      start = 0;
    } else if (dirty || (done && deferred)) {
      parsedLength = tail.length;
      const continuation = done && deferred ? undefined : cursor?.advance(tail, appended);
      if (continuation) {
        pending = continuation.html;
        parsedLength = continuation.parsedLength;
        blockPatch = continuation.edit;
      } else if (incremental) {
        parsedLength += cursor?.attempted ?? 0;
        cursor = undefined;
        let env: Env = tableBudget === undefined ? {} : { tableCellBudget: tableBudget };
        // A new definition can change links in the committed prefix. Never
        // allow it to mutate the saved dictionary before the full reparse.
        if (references && !tail.includes("]:")) env.references = references.entries;
        let tokens = md.parse(tail, env);
        if (env.references && !(canCache && nativeContainers)) {
          incremental = false;
          parsedLength += prefix.length + tail.length;
        } else {
          let refs = env.references && charge(env, tail.length, references);
          if (prefix && (references && env.references !== references.entries
            || refs && (!references || refs.remaining < refs.longest))) {
            removed = prefixHtml + tailHtml;
            start = 0;
            tail = prefix + tail;
            prefix = prefixHtml = "";
            references = tableBudget = undefined;
            env = {};
            tokens = md.parse(tail, env);
            parsedLength += tail.length;
            refs = env.references && charge(env, tail.length);
          }
          let [cut, index] = splitAt(tail, tokens);
          if (refs && (refs.remaining < refs.longest || tail.includes("]:", cut))) cut = index = 0;
          offset = cut;
          // The parser charges missing cells against a document-wide budget.
          // A renderer may throw. Only charge cells once both parts succeed.
          let nextBudget = tableBudget;
          if (cut && env.tableCellBudget !== tableBudget) {
            if (index === tokens.length || (canCache && nativeContainers && env.tableCellBudget === 100000)) {
              nextBudget = env.tableCellBudget;
            }
            else {
              const committed: Env = tableBudget === undefined ? {} : { tableCellBudget: tableBudget };
              md.parse(tail.slice(0, cut), committed);
              parsedLength += cut;
              nextBudget = committed.tableCellBudget;
            }
          }
          if (index) stable = compact(md.renderer.render(tokens.slice(0, index), md.options, env));
          const active = index ? tokens.slice(index) : tokens;
          const plain = plainOptions && !done && active.length === 1 && active[0]!.type === "fence"
            && !isClosedFence(active[0]!);
          pending = md.renderer.render(active, plain ? plainOptions : md.options, env);
          deferred = !!plain;
          // Never bypass user plugins, even when block caching was explicitly enabled.
          if (!done && canCache && !refs && !index && tail.length >= 256) {
            cursor = resumeBlock(md, tail, tokens, env, pending, nativeFences && (!md.options.highlight || deferred),
              nativeContainers);
          }
          tableBudget = nextBudget;
          if (cut) references = refs;
        }
      }
      if (!incremental) {
        pending = md.render(prefix + tail);
        if (!done) pending = compact(pending);
        removed = prefixHtml + tailHtml;
        tail = prefix + tail;
        prefix = prefixHtml = "";
        start = 0;
      }
    }

    let inserted = stable + pending;
    // A previously rendered tail can become stable without changing its HTML.
    // Keep its actual DOM nodes (open details, selection, input state).
    if (removed === stable || removed === inserted) {
      start += removed.length;
      inserted = removed === stable ? pending : "";
      removed = "";
    }
    if (offset) {
      prefix += tail.slice(0, offset);
      prefixHtml += stable;
      tail = tail.slice(offset);
    }
    tailHtml = pending;
    if (done) {
      tailHtml = compact(prefixHtml + tailHtml);
      prefixHtml = "";
    }
    dirty = false;
    ended = done;
    const notify = onUpdate;
    if (done) release();
    const html = prefixHtml + tailHtml;
    notify?.({
      html, patch: { start, deleteCount: removed.length, html: inserted },
      ...(blockPatch && { blockPatch }),
      stableLength: done ? html.length : prefixHtml.length,
      parsedLength, done,
    });
  }

  // A retained, completed stream must not keep a detached message element
  // alive through the callback, nor a renderer and its plugin closures.
  function release() {
    prefix = tail = delta = "";
    references = cursor = engine = finishWith = onUpdate = onError = undefined;
  }

  function flush() {
    if (!disposed && !ended) update(false);
    return prefixHtml + tailHtml;
  }

  function scheduledFlush() {
    try {
      flush();
    } catch (error) {
      if (!onError) throw error;
      onError(error);
    }
  }

  return {
    get html() { return prefixHtml + tailHtml; },
    push(chunk) {
      if (disposed || ended) throw new Error("Stream is closed");
      if (!chunk) return;
      delta += chunk;
      dirty = true;
      if (!debounceMs || !maxWaitMs) {
        flush();
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(scheduledFlush, debounceMs);
      deadline ??= setTimeout(scheduledFlush, maxWaitMs);
    },
    flush,
    end(chunk = "") {
      if (disposed || ended) {
        if (chunk) throw new Error("Stream is closed");
        return prefixHtml + tailHtml;
      }
      if (chunk) {
        delta += chunk;
        dirty = true;
      }
      update(true);
      return prefixHtml + tailHtml;
    },
    dispose() {
      cancel();
      disposed = true;
      release();
      prefixHtml = tailHtml = "";
    },
  };
}
