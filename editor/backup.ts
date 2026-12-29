import { errorCode, frameBudget, requestSlot } from "./requests";
import { newId } from "./sync";
import { base64 } from "./upload";

type Kind = "chat" | "file";
type Location = { kind: Kind; identity: string };
type Request =
  | { action: "list"; kind: Kind }
  | (Location & { action: "read" })
  | (Location & { action: "clear"; revision: string })
  | (Location & {
      action: "splice";
      revision: string;
      start: number;
      end: number;
      content: string;
      metadata?: string;
    })
  | (Location & {
      action: "write";
      revision: string;
      nonce: string;
      size: number;
      offset: number;
      metadata?: string;
      content: string;
    });
type Reply = {
  persistent?: boolean;
  revision?: string;
  metadata?: string;
  identities?: string[];
  received?: number;
  content?: string;
};
declare module "orca" {
  interface PluginRequests {
    "grid.backup": { input: Request; output: Reply };
  }
}

function fail(code = "unavailable"): never {
  throw Object.assign(Error(code), { code });
}
async function request(input: Request, slot = requestSlot): Promise<Reply> {
  try {
    await slot();
    const result = await orca.plugin.request("grid.backup", input);
    return result ?? fail();
  } catch (error) {
    const code = (error as { code?: string })?.code;
    fail(
      code === "conflict" || code === "too_large" || code === "not_permitted" ? code : undefined,
    );
  }
}

export async function listBackups(kind: Kind): Promise<string[]> {
  const { identities } = await request({ action: "list", kind });
  if (!Array.isArray(identities) || !identities.every((v) => typeof v === "string")) fail();
  return identities;
}

type Draft = { value: string | undefined; metadata?: string };
type Queued = Draft | { build: () => Promise<string>; metadata?: string };
type Stored = Draft & { revision: string; persistent: boolean };
function sameDraft(a: Draft, b: Draft) {
  return a.value === b.value && a.metadata === b.metadata;
}
type Admission = "send" | "reserved" | undefined;
type Batch = {
  admission?: Admission;
  promise: Promise<void>;
  resolve: () => void;
  reject: (e: unknown) => void;
};
function batch(): Batch {
  let resolve!: () => void, reject!: (e: unknown) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { resolve, reject, promise };
}

export const maxBackupBytes = 512 * 1024;
const chunkBytes = 30 * 1024;
const autosaveMs = 180;
async function store(location: Location, before: Stored, draft: Draft, admission: Admission) {
  const { revision } = before;
  if (draft.value === undefined) return request({ ...location, action: "clear", revision });
  const bytes = new TextEncoder().encode(draft.value);
  if (bytes.byteLength > maxBackupBytes) fail("too_large");
  if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== draft.value) fail();
  const priority =
    location.kind !== "chat"
      ? undefined
      : admission === "reserved"
        ? () => Promise.resolve()
        : () => frameBudget.draftSlot(admission === "send");
  // An ordinary keystroke in a large document should consume one frame request.
  // Count bytes, not JS characters: a splice boundary can fall inside a codepoint.
  if (bytes.length > chunkBytes && before.value !== undefined) {
    const old = new TextEncoder().encode(before.value);
    let start = 0,
      end = old.length,
      stop = bytes.length;
    while (start < end && start < stop && old[start] === bytes[start]) start++;
    while (end > start && stop > start && old[end - 1] === bytes[stop - 1]) {
      end--;
      stop--;
    }
    if (stop - start <= chunkBytes) {
      return request(
        {
          ...location,
          action: "splice",
          revision,
          start,
          end,
          content: base64(bytes.slice(start, stop).buffer),
          ...(draft.metadata !== undefined ? { metadata: draft.metadata } : {}),
        },
        priority,
      );
    }
  }
  const nonce = newId();
  const slot = priority && bytes.length <= chunkBytes ? priority : frameBudget.requestSeries();
  for (let offset = 0; offset <= bytes.length; offset += chunkBytes) {
    const chunk = bytes.slice(offset, offset + chunkBytes);
    const reply = await request(
      {
        ...location,
        action: "write",
        revision,
        nonce,
        size: bytes.length,
        offset,
        content: base64(chunk.buffer),
        ...(draft.metadata !== undefined ? { metadata: draft.metadata } : {}),
      },
      slot,
    );
    if (reply.received !== offset + chunk.length) fail();
    if (reply.received === bytes.length) return reply;
  }
  fail();
}

// Keep only timers here. A closed pane has no global reference to its plaintext.
const dirty = new Set<() => Promise<void>>();
function flushVisibleDrafts() {
  for (const flush of dirty) void flush().catch(() => {});
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushVisibleDrafts);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushVisibleDrafts();
  });
}

export function backupFor(kind: Kind, identity: string) {
  const location = { kind, identity };
  let disk: Stored | undefined;
  let unconfirmed: Draft | undefined;
  let conflicted = false;
  let reading: Promise<Stored> | undefined;
  let latest: Queued | undefined;
  let pending: Batch | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastEdit = 0;
  let writing: Promise<void> | undefined;
  let last = Promise.resolve();

  async function load(): Promise<Stored> {
    const { revision, content, metadata, persistent } = await request({ ...location, action: "read" });
    if (
      typeof revision !== "string" || !revision ||
      (content !== undefined && typeof content !== "string") ||
      (metadata !== undefined && (typeof metadata !== "string" || content === undefined))
    ) fail();
    const value =
      content === undefined
        ? undefined
        : new TextDecoder("utf-8", { ignoreBOM: true, fatal: true }).decode(
            Uint8Array.from(atob(content), (c) => c.charCodeAt(0)),
          );
    return { revision, value, metadata, persistent: persistent === true };
  }
  function initial() {
    return (reading ??= load().finally(() => {
      reading = undefined;
    }));
  }
  function conflict(): never {
    conflicted = true;
    fail("conflict");
  }
  async function confirmPendingWrite(attempted: Draft) {
    const saved = await load();
    unconfirmed = undefined;
    if (sameDraft(saved, attempted) && (!disk?.persistent || saved.persistent)) {
      disk = saved;
      return true;
    }
    if (saved.revision !== disk?.revision) conflict();
    return false;
  }
  async function commit(queued: Queued, admission: Admission) {
    if (conflicted) fail("conflict");
    if (unconfirmed) await confirmPendingWrite(unconfirmed);
    if (!disk) {
      const saved = await initial();
      // A read from the write path cannot authorize replacing unseen data.
      if (saved.value !== undefined) conflict();
      disk = saved;
    }
    const draft =
      "build" in queued ? { value: await queued.build(), metadata: queued.metadata } : queued;
    if (latest === queued) latest = draft;
    if (sameDraft(disk, draft)) return;
    for (let retry = false; ; retry = true) {
      try {
        const { revision, persistent } = await store(location, disk, draft, admission);
        if (typeof revision !== "string" || !revision) fail();
        disk = { ...draft, revision, persistent: persistent === true };
        return;
      } catch (error) {
        if (errorCode(error) === "conflict") {
          // Empty revisions live only in the worker. After a restart, retry
          // this edit once with the new revision if the slot is still empty.
          if (retry || kind !== "chat" || disk.value !== undefined) conflict();
          const saved = await load();
          if (
            saved.value !== undefined ||
            saved.persistent !== disk.persistent ||
            saved.revision === disk.revision
          ) conflict();
          disk = saved;
          if (latest !== draft) fail("conflict");
          if (admission === "reserved") admission = undefined;
          continue;
        }
        if (errorCode(error) !== "unavailable") throw error;
        unconfirmed = draft;
        if (!(await confirmPendingWrite(draft))) throw error;
        return;
      }
    }
  }
  function flush() {
    const job = pending,
      draft = latest;
    if (!job || !draft) return last;
    clearTimeout(timer);
    dirty.delete(flush);
    pending = undefined;
    const save = () => commit(draft, job.admission);
    const work = writing ? writing.then(save, save) : save();
    writing = work;
    last = job.promise;
    work.then(job.resolve, job.reject).finally(() => {
      if (writing === work) writing = undefined;
    });
    return last;
  }
  function write(
    value: string | undefined | (() => Promise<string>),
    metadata?: string,
    pendingSend = false,
  ) {
    if (typeof value === "function") {
      let result: Promise<string> | undefined;
      latest = { build: () => (result ??= Promise.resolve().then(value)), metadata };
    } else latest = { value, metadata: value === undefined ? undefined : metadata };
    // The final input event can repeat a composition that has already landed.
    // Never short-circuit a pending revision check or an explicit delivery.
    if (
      kind === "chat" && disk && !pending && !writing && !unconfirmed && !conflicted &&
      !pendingSend && "value" in latest && sameDraft(latest, disk)
    ) {
      last = Promise.resolve();
      return last;
    }
    lastEdit = performance.now();
    if (!pending) {
      const job = batch();
      pending = job;
      dirty.add(flush);
      // A queued autosave can still absorb edits until its slot is ready.
      // An explicit flush, send or clear takes the job and cancels the reservation.
      const save = async () => {
        if (pending !== job) return;
        const small = () =>
          !!disk?.value &&
          !!latest &&
          "value" in latest &&
          !!latest.value &&
          latest.value.length * 3 <= chunkBytes &&
          !sameDraft(latest, disk);
        if (kind === "chat" && !unconfirmed && !conflicted && small()) {
          let reserved = false;
          await requestSlot(() => {
            reserved = pending === job && small();
            return reserved;
          });
          if (pending !== job) return;
          if (reserved && small()) job.admission = "reserved";
        }
        void flush().catch(() => {});
      };
      const first = lastEdit;
      const due = () => {
        // Chat composition often changes the same syllable in several steps.
        // Save after one quiet interval, or two intervals even under continuous typing.
        if (kind === "chat" && lastEdit > first && frameBudget.canBatchDraft()) {
          const wait = Math.min(first + 2 * autosaveMs, lastEdit + autosaveMs) - performance.now();
          if (wait > 0) {
            timer = setTimeout(due, Math.ceil(wait));
            return;
          }
        }
        if (writing) void writing.then(save, save);
        else save();
      };
      timer = setTimeout(due, autosaveMs);
    }
    if (pendingSend) pending.admission = "send";
    // A clear must follow an in-flight write even if the panel is closing.
    if (pendingSend || value === undefined || (!disk?.value && !writing)) return flush();
    return pending.promise;
  }
  return {
    get persistent() {
      return disk?.persistent ?? false;
    },
    get metadata() {
      return (latest ?? disk)?.metadata;
    },
    async read(restore?: (value: string) => void) {
      const original = disk ?? (await initial());
      // A malformed payload or a concurrent edit must leave the baseline unset.
      if (!disk && !latest) {
        if (original.value !== undefined) restore?.(original.value);
        disk = original;
      }
      const current = latest ?? original;
      return "build" in current ? current.build() : current.value;
    },
    write,
    flush,
  };
}
