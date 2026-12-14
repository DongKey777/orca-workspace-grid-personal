import { readWithRetry, requestSlot } from "./requests";
import type { HistoryContext } from "./transcript-details";
import {
  buildNativeChatVisualDocument,
  createNativeChatVisualHeightGovernor,
  nativeChatVisualPingMessage,
  nativeChatVisualThemeMessage,
  newNativeChatVisualChannel,
  NATIVE_CHAT_VISUAL_PONG_TIMEOUT_MS,
  NATIVE_CHAT_VISUAL_THEME_TOKENS,
  readNativeChatVisualFrameMessage,
  readNativeChatVisualPong,
} from "./native-visual.mjs";

export type Visual = { line: number; file: string; title: string | null };
type Owner = HistoryContext & { itemId: string; file: string };
type Chunk = { offset: number; total: number; revision: string; content: string; isolated?: true };
type VisualPage = { html: string; isolated: boolean };

declare module "orca" {
  interface PluginRequests {
    "grid.visual": {
      input: Owner & { offset: number; revision?: string };
      output: Chunk;
    };
  }
}

async function readDocument(owner: Owner, signal: AbortSignal): Promise<VisualPage> {
  let html = "";
  let total = 0;
  let revision: string | undefined;
  let isolated = false;
  do {
    const offset = html.length;
    const part: Chunk = await readWithRetry(async () => {
      signal.throwIfAborted();
      await requestSlot();
      signal.throwIfAborted();
      return orca.plugin.request(
        "grid.visual",
        { ...owner, offset, ...(revision ? { revision } : {}) },
        { signal, timeoutMs: 16000 },
      );
    });
    signal.throwIfAborted();
    if (
      part.offset !== offset ||
      !Number.isSafeInteger(part.total) ||
      (part.isolated !== undefined && part.isolated !== true) ||
      part.total > (part.isolated ? 24 * 1024 * 1024 : 512 * 1024) ||
      typeof part.content !== "string" ||
      !part.content ||
      offset + part.content.length > part.total ||
      !/^[a-f0-9]{32}$/.test(part.revision) ||
      (offset > 0 &&
        (part.total !== total || part.revision !== revision || !!part.isolated !== isolated))
    )
      throw Error("conflict");
    total = part.total;
    isolated = part.isolated === true;
    revision = part.revision;
    html += part.content;
  } while (html.length < total);
  return { html, isolated };
}

function theme() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const colorScheme =
    root.classList.contains("dark") || style.colorScheme === "dark"
      ? ("dark" as const)
      : ("light" as const);
  const tokens: Record<string, string> = {};
  const colors = ["#8ec5ff", "#2b7fff", "#155dfc", "#1447e6", "#193cb8"];
  for (const name of NATIVE_CHAT_VISUAL_THEME_TOKENS) {
    const value = style.getPropertyValue("--orca-" + name.slice(2)).trim();
    if (value) tokens[name] = value;
    else if (name.startsWith("--chart-")) tokens[name] = colors[Number(name.slice(8)) - 1];
  }
  return { colorScheme, tokens };
}

const localPolicy =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; " +
  "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; " +
  "base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'\"/>";

function visualPage({ html, isolated }: VisualPage, channel: string) {
  const document = buildNativeChatVisualDocument({
    html,
    channel,
    theme: theme(),
    allowExternalOrigins: !isolated,
  });
  return document.replace('<base href="about:srcdoc">', localPolicy);
}

function showFrame(host: HTMLElement, page: VisualPage, signal: AbortSignal, failed: () => void) {
  const frame = document.createElement("iframe");
  frame.title = host.getAttribute("aria-label")!;
  frame.sandbox.add("allow-scripts");
  frame.referrerPolicy = "no-referrer";
  if (host.style.height === "auto") host.style.height = "";
  frame.height = host.style.height.replace("px", "") || "160";
  const channel = newNativeChatVisualChannel();
  const governor = createNativeChatVisualHeightGovernor();
  let deferred: number | undefined;
  let timeout: number | undefined;
  let ping = 0;
  function resize(height: number) {
    window.clearTimeout(deferred);
    const change = governor.decide(height, performance.now());
    if (change.kind === "defer")
      deferred = window.setTimeout(() => resize(height), change.retryInMs);
    if (change.kind !== "apply") return;
    host.style.height = change.height + "px";
    frame.height = String(change.height);
    host.dispatchEvent(new Event("grid-image-size", { bubbles: true }));
  }
  window.addEventListener(
    "message",
    (event) => {
      if (event.source !== frame.contentWindow || event.origin !== "null" || !host.isConnected)
        return;
      if (readNativeChatVisualPong(event.data, channel) === ping && ping > 0) {
        window.clearTimeout(timeout);
        host.removeAttribute("aria-busy");
        return;
      }
      const message = readNativeChatVisualFrameMessage(event.data, channel);
      if (message?.kind === "size") resize(message.height);
    },
    { signal },
  );
  const update = () =>
    frame.contentWindow?.postMessage(nativeChatVisualThemeMessage(theme(), channel), "*");
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["style", "class"],
  });
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      window.clearTimeout(deferred);
      window.clearTimeout(timeout);
      frame.remove();
    },
    { once: true },
  );
  frame.addEventListener(
    "load",
    () => {
      window.clearTimeout(timeout);
      frame.contentWindow?.postMessage(nativeChatVisualPingMessage(++ping, channel), "*");
      timeout = window.setTimeout(failed, NATIVE_CHAT_VISUAL_PONG_TIMEOUT_MS);
      update();
    },
    { signal },
  );
  frame.srcdoc = visualPage(page, channel);
  host.replaceChildren(frame);
}

const tag = "workspace-grid-visual";
const owners = new WeakMap<HTMLElement, Owner>();
const offscreen = new Set<() => void>();

function connect(host: HTMLElement) {
  let pending: AbortController | undefined;
  const owner = owners.get(host)!;
  function release() {
    offscreen.delete(release);
    pending?.abort();
    pending = undefined;
  }
  function start() {
    if (pending || !host.isConnected || document.hidden) return;
    const request = new AbortController();
    pending = request;
    host.setAttribute("aria-busy", "true");
    host.replaceChildren();
    function failed() {
      if (request.signal.aborted || !host.isConnected) return;
      request.abort();
      host.removeAttribute("aria-busy");
      host.style.height = "auto";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.textContent = "시각 자료를 불러오지 못했어요. 다시 시도";
      retry.onclick = () => {
        pending = undefined;
        start();
      };
      host.replaceChildren(retry);
      host.dispatchEvent(new Event("grid-image-size", { bubbles: true }));
    }
    void readDocument(owner, request.signal)
      .then((page) => {
        if (!request.signal.aborted && host.isConnected)
          showFrame(host, page, request.signal, failed);
      })
      .catch(failed);
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!host.isConnected) return;
      if (entries.at(-1)?.isIntersecting) {
        offscreen.delete(release);
        start();
      } else if (pending && !pending.signal.aborted) {
        offscreen.add(release);
        if (offscreen.size > 8) offscreen.values().next().value?.();
      }
    },
    { rootMargin: "420px 0px" },
  );
  observer.observe(host);
  const onVisibility = () => {
    if (!document.hidden && !pending) {
      observer.unobserve(host);
      observer.observe(host);
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    release();
    observer.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

export function visualBlocks(context: HistoryContext, itemId: string, visuals: Visual[]) {
  if (!customElements.get(tag))
    customElements.define(
      tag,
      class extends HTMLElement {
        release?: () => void;
        connectedCallback() {
          this.release = connect(this);
        }
        disconnectedCallback() {
          this.release?.();
          this.release = undefined;
        }
      },
    );
  const nodes = new Map<number, HTMLElement>();
  for (const { line, file, title } of visuals.slice(0, 8)) {
    const node = document.createElement(tag);
    owners.set(node, { ...context, itemId, file });
    node.setAttribute("aria-label", title || file);
    node.setAttribute("role", "group");
    nodes.set(line, node);
  }
  return nodes;
}

export const visualCss = `
.prose workspace-grid-visual{display:block;min-width:0;width:100%;margin:12px 0;height:160px}
.prose workspace-grid-visual[aria-busy=true]{border-radius:var(--orca-radius,8px);background:color-mix(in srgb,var(--orca-muted,var(--hover)) 30%,transparent)}
.prose workspace-grid-visual iframe{display:block;width:100%;border:0}
.prose workspace-grid-visual button{color:var(--muted);cursor:pointer;font-size:12px}
.prose workspace-grid-visual button:hover{color:var(--fg)}
`;
