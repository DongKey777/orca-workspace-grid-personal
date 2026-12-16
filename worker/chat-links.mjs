import { createHash } from "node:crypto";
import { chatScope } from "./native-chat.mjs";
import { linkNativeChatFilePaths, routeNativeChatHref } from "./file-policy.mjs";
import { splitFiles } from "./file-refs.mjs";
import { stripSentImagePromptMarkers } from "./image-markers.mjs";

const hash = (text) => createHash("sha256").update(text).digest("base64url");
const validId = (id) => typeof id === "string" && !!id && id.length <= 512 && !id.includes("\0");
const readName = /^(?:read|read_file|view_file)$/i;
const location = /(?:#L(\d+)(?:C(\d+))?(?:-L?(\d+)(?:C(\d+))?)?|:(\d+)(?::(\d+))?)$/i;
const namedFile =
  /^(?:README|LICENSE|NOTICE|Dockerfile|Containerfile|Makefile|Gemfile|Rakefile|Procfile|Jenkinsfile|CMakeLists\.txt|\.gitignore|\.gitattributes|\.editorconfig)$/i;
const command =
  /^\s*(?:[$%]\s|#!|(?:sudo\s+)?(?:bash|sh|zsh|cat|cp|mv|rm|ls|chmod|grep|sed|awk|rg)\s+)/;

function pathKey(href) {
  if (typeof href !== "string" || !href || href.length > 8192 || href !== href.trim()) return;
  const raw = href.replace(/^(?:file:\/\/|sandbox:)\/(?!\/)/i, "/");
  const suffix = location.exec(raw);
  if (suffix) {
    const [, line, column, end, last] = suffix;
    if (suffix.slice(1).some((n) => n && (n[0] === "0" || !Number.isSafeInteger(+n)))) return;
    if (end && (+end < +line || (+end === +line && last && +last < +(column ?? 1)))) return;
  }
  const encoded = suffix ? raw.slice(0, suffix.index) : raw;
  if (!encoded || /[?#]|%2f/i.test(encoded)) return;
  let path;
  try {
    path = decodeURIComponent(encoded);
  } catch {
    return;
  }
  if (
    /[:\\\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]|\/\/|\/$/.test(path) ||
    path.includes("/agent-session-attachments/")
  )
    return;
  const parents = /^(?:\.\.\/)+/.exec(encoded)?.[0] ?? "";
  if (path.slice(parents.length).split("/").includes("..")) return;
  return hash(path);
}

function prose(text, add) {
  if (!text.includes("/")) return;
  const tree = { type: "root", children: [{ type: "text", value: text }] };
  linkNativeChatFilePaths(
    tree,
    ({ pathText }) =>
      !/\s/.test(pathText) ||
      /\.[\p{L}\p{N}][\p{L}\p{N}\p{M}_+-]{0,63}$/u.test(pathText) ||
      namedFile.test(pathText.split("/").at(-1)),
  );
  for (const part of tree.children) {
    if (part.type === "link" && routeNativeChatHref(part.url).kind === "file")
      add(part.children[0].value);
  }
}

function inline(line, add) {
  const tokens =
    /!?\[[^[\]\n]{0,300}\]\(|\x60+|\b(?:(?:https?|mailto|data|javascript):|(?!file:)[a-z][\w+.-]*:\/\/)[^\s<>"'\x60]+|<[a-z][\w-]*\s[^>]*>|:codex-file-citation\{[^}]*\}/gi;
  let cursor = 0,
    match;
  while ((match = tokens.exec(line))) {
    prose(line.slice(cursor, match.index), add);
    const token = match[0];
    const start = tokens.lastIndex;
    if (token[0] === ":") {
      for (const [, attribute, , value] of token.matchAll(/(\w+)\s*=\s*(["'])(.*?)\2/g)) {
        if (attribute === "path") add(value);
      }
    } else if (token[0] === "\x60") {
      const end = line.indexOf(token, start);
      if (end < 0) return;
      add(
        line
          .slice(start, end)
          .trim()
          .replace(/^(["'])(.*)\1$/, "$2"),
      );
      tokens.lastIndex = end + token.length;
    } else if (token[0] === "[" || token[0] === "!") {
      let depth = 1;
      let end = start;
      for (; end < line.length; end++) {
        if (line[end] === "\\") end++;
        else if (line[end] === "(") depth++;
        else if (line[end] === ")" && --depth === 0) break;
      }
      if (depth) return;
      const prefix = line.slice(0, match.index);
      if (prefix.lastIndexOf("[") <= prefix.lastIndexOf("]") && !prefix.endsWith("\\")) {
        let url = line
          .slice(start, end)
          .trim()
          .replace(/\s+(?:"[^"]*"|'[^']*')$/, "");
        if (url.startsWith("<") && url.endsWith(">")) url = url.slice(1, -1);
        add(url.replace(/\\([()])/g, "$1"));
      }
      tokens.lastIndex = end + 1;
    }
    cursor = tokens.lastIndex;
  }
  prose(line.slice(cursor), add);
}

function referencedPaths(text) {
  const paths = new Set();
  const add = (href) => {
    const key = pathKey(href);
    if (key && paths.size < 128) paths.add(key);
  };
  let fence;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const content = line.replace(/^(?: {0,3}>[ \t]?)+/, "");
    if (fence) {
      if (content.trimStart().startsWith(fence)) fence = undefined;
      continue;
    }
    fence = /^ {0,3}(\x60{3,}|~{3,})/.exec(content)?.[1];
    if (fence || line.length > 10000 || command.test(content)) continue;
    inline(content, add);
    if (paths.size >= 128) break;
  }
  return paths;
}

function published(entry, previous) {
  const { role, kind, revision, file, text } = entry;
  if (entry.agentKey != null || entry.deleted || !Number.isSafeInteger(revision) || revision < 1)
    return;
  if (kind === "tool") {
    if (
      (entry.name != null && !readName.test(entry.name)) ||
      (entry.state != null && entry.state !== "completed")
    )
      return;
    const key = pathKey(file);
    if (key) return { role: "read", revision, paths: new Set([key]) };
  }
  if (kind !== "message" || !["assistant", "user"].includes(role) || typeof text !== "string")
    return;
  const digest = hash(text);
  const paths = previous?.digest === digest ? previous.paths : referencedPaths(text);
  return { role, revision, digest, paths };
}

function stillLinked(item, role, key) {
  const body = item.body;
  if (role === "read") {
    const input = body?.input;
    return (
      body?.kind === "tool-call" &&
      readName.test(body.name) &&
      body.state === "completed" &&
      !body.endedAs &&
      !body.mcpIdentity &&
      input &&
      !input.command &&
      !input.cmd &&
      pathKey(input.file_path ?? input.filePath ?? input.path ?? input.absolute_path) === key
    );
  }
  if (body?.kind !== "message" || body.role !== role || !Array.isArray(body.blocks)) return false;
  const images = body.blocks.filter((block) => block.type === "image-ref").length;
  const text = body.blocks
    .filter((block) => block.type === "text")
    .map((block) =>
      role === "user" && images ? stripSentImagePromptMarkers(block.text, images) : block.text,
    )
    .join("\n")
    .trim();
  return referencedPaths(role === "user" ? splitFiles(text, images).text : text).has(key);
}

export function createChatLinks(native, confirmedFrame) {
  const slots = new Map();

  function grant(panel, page, earlier = false, retained) {
    if (!validId(panel) || !validId(page?.id)) return;
    const slot = JSON.stringify([panel, page.id]);
    const old = slots.get(slot);
    if (earlier && old?.scope !== page.scope) return;
    slots.delete(slot);
    if (!validId(page.scope) || !Array.isArray(page.entries)) return;
    const previous = old?.scope === page.scope ? old.items : new Map();
    const items = new Map();
    for (const [id, item] of previous)
      if (earlier || (retained?.has(id) ?? item.older)) items.set(id, item);
    for (const entry of page.entries) {
      if (!validId(entry?.itemId)) continue;
      const before = previous.get(entry.itemId);
      if (earlier && before?.revision > entry.revision) continue;
      items.delete(entry.itemId);
      const record = published(entry, before);
      if (record) items.set(entry.itemId, { ...record, older: earlier || !!before?.older });
    }
    let count = 0;
    for (const item of items.values()) count += item.paths.size;
    for (const [key, item] of items) {
      if (items.size <= 1024 && count <= 2048) break;
      count -= item.paths.size;
      items.delete(key);
    }
    slots.set(slot, { scope: page.scope, items });
    if (slots.size > 64) slots.delete(slots.keys().next().value);
  }

  async function verify(panel, input, target, signal) {
    const { id, scope, fromMessage: itemId, href } = input ?? {};
    if (
      !native ||
      !validId(panel) ||
      !validId(id) ||
      !validId(scope) ||
      !validId(itemId) ||
      !target?.runtimeId ||
      !target.sessionId ||
      input.fromChange != null
    )
      return false;
    const slot = JSON.stringify([panel, id]);
    const key = pathKey(href);
    if (!key) return false;
    function current() {
      const page = slots.get(slot);
      const record = page?.items.get(itemId);
      if (signal?.aborted || page?.scope !== scope || !record) return;
      if (record.paths.has(key)) return record;
      if (record.role !== "assistant") return;
      const frame = confirmedFrame?.(id, target, panel);
      if (
        frame?.sessionId !== target.sessionId ||
        !frame.epoch ||
        chatScope(target, frame.epoch) !== scope
      )
        return;
      const latest = frame.items.find((row) => row.itemId === itemId);
      if (
        latest &&
        !latest.agentId &&
        !latest.shortened &&
        !latest.deleted &&
        latest.revision >= record.revision &&
        stillLinked(latest, record.role, key)
      )
        return record;
    }
    const record = current();
    if (!record) return false;
    try {
      const reply = await native(
        target.runtimeId,
        "agentSession.item",
        { sessionId: target.sessionId, itemId },
        signal,
      );
      const item = reply?.item;
      const active = current();
      return !!(
        active &&
        active.role === record.role &&
        reply?.ok !== false &&
        (reply?.sessionId == null || reply.sessionId === target.sessionId) &&
        item?.itemId === itemId &&
        !item.deleted &&
        item.agentId == null &&
        (item.sessionId == null || item.sessionId === target.sessionId) &&
        Number.isSafeInteger(item.revision) &&
        item.revision >= Math.max(record.revision, active.revision) &&
        stillLinked(item, record.role, key)
      );
    } catch {
      return false;
    }
  }

  return { grant, verify };
}
