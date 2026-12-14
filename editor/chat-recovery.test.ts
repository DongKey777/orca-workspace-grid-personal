import { assert, test } from "orca/testing";
import type { PluginRequests } from "orca";
import { backUpChat, flushChat, restoreChat } from "./chat-recovery";
import type { Draft } from "./drafts";

class Paste extends File {
  reads = 0;
  constructor(text: string) {
    super([text], "붙여넣은 텍스트.txt");
  }
  text() {
    this.reads++;
    return super.text();
  }
}
function pasted(file: File) {
  return { kind: "new", file, pastedText: true } as const;
}

async function withBackup(
  run: (
    draft: Draft,
    warnings: string[],
    host: {
      revision: string;
      persistent: boolean;
      content?: string;
    },
  ) => Promise<void>,
) {
  const host = { revision: "initial", persistent: true, content: undefined as string | undefined };
  let batch = "";
  const request = async (name: string, input: PluginRequests["grid.backup"]["input"]) => {
    assert.equal(name, "grid.backup");
    if (input.action === "read") return { ...host };
    if (input.action === "list") throw Error("unexpected list");
    if (input.revision !== host.revision) throw { code: "conflict" };
    if (input.action === "clear") host.content = undefined;
    else if (input.action === "splice") {
      const before = atob(host.content!);
      host.content = btoa(
        before.slice(0, input.start) + atob(input.content) + before.slice(input.end),
      );
    } else {
      assert.equal(batch.length, input.offset);
      batch += atob(input.content);
      if (batch.length < input.size) return { received: batch.length };
      assert.equal(batch.length, input.size);
      host.content = btoa(batch);
      batch = "";
    }
    host.revision += ".";
    return {
      revision: host.revision,
      persistent: host.persistent,
      received: input.action === "write" ? input.size : undefined,
    };
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "orca");
  Object.defineProperty(globalThis, "orca", { configurable: true, value: { plugin: { request } } });
  try {
    await run(await restored(), [], host);
  } finally {
    if (original) Object.defineProperty(globalThis, "orca", original);
    else Reflect.deleteProperty(globalThis, "orca");
  }
}

async function restored() {
  const draft: Draft = { text: "", files: [] };
  await restoreChat(draft, "sample");
  return draft;
}

test("pastes over the combined byte budget never need a file read", () =>
  withBackup(async (draft, warnings) => {
    const first = new Paste("가".repeat(100000)),
      second = new Paste("b".repeat(230000));
    draft.files = [pasted(first), pasted(second)];
    draft.text = "한 줄";
    backUpChat(draft, (m) => warnings.push(m));
    await flushChat(draft);
    assert.equal(first.reads + second.reads, 0);
    assert.equal(warnings.at(-1), "붙여넣은 파일이 커서 초안에는 본문만 저장돼요.");
    const reopened = await restored();
    assert.equal(reopened.text, draft.text);
    assert.equal(reopened.files.length, 0);
    assert.equal(reopened.note, "초안을 복원했어요. 첨부 파일을 다시 선택하세요.");
    draft.files = [];
    backUpChat(draft, (m) => warnings.push(m));
    await flushChat(draft);
    assert.equal(warnings.at(-1), "");
    assert.equal((await restored()).note, undefined);
  }));

test("one pending backup keeps the latest keystroke and skips discarded pasted files", () =>
  withBackup(async (draft, warnings) => {
    const save = () => backUpChat(draft, (m) => warnings.push(m));
    draft.text = "first";
    save();
    await flushChat(draft);
    const dropped = new Paste("discard"),
      kept = new Paste("남겨둔 글\r\n😀");
    draft.files = [pasted(dropped)];
    save();
    draft.files = [pasted(kept)];
    draft.reply = { author: "user", text: "답장" };
    for (let i = 0; i < 60; i++) {
      draft.text += "글";
      draft.position = [i + 6, i + 6];
      save();
      await Promise.resolve();
    }
    await flushChat(draft);
    const reopened = await restored();
    assert.equal(dropped.reads, 0);
    assert.equal(kept.reads, 1);
    assert.deepEqual(reopened.position, [65, 65]);
    assert.deepEqual(reopened.reply, draft.reply);
    assert.equal(reopened.text, draft.text);
    const [file] = reopened.files;
    assert.equal(file.kind === "new" && (await file.file.text()), "남겨둔 글\r\n😀");
    assert.ok(warnings.every((warning) => !warning));
  }));

test("escaped JSON and Unicode count toward the 512 KiB limit including the last keystroke", () =>
  withBackup(async (draft, warnings, host) => {
    const prefix = '한글😀\r\n"\\';
    const limit = 512 * 1024;
    draft.text = "입력";
    const size = new TextEncoder().encode(
      JSON.stringify({ text: draft.text, pasted: [prefix] }),
    ).length;
    const file = new Paste(prefix + "a".repeat(limit - size));
    draft.files = [pasted(file)];
    backUpChat(draft, (m) => warnings.push(m));
    await flushChat(draft);
    assert.equal(atob(host.content!).length, limit);
    draft.text += "x";
    backUpChat(draft, (m) => warnings.push(m));
    await flushChat(draft);
    assert.equal(file.reads, 1);
    assert.equal(warnings.at(-1), "붙여넣은 파일이 커서 초안에는 본문만 저장돼요.");
    const reopened = await restored();
    assert.equal(reopened.text, draft.text);
    assert.equal(reopened.files.length, 0);
    draft.text = "입력";
    backUpChat(draft, (m) => warnings.push(m));
    await flushChat(draft);
    assert.equal(warnings.at(-1), "");
    assert.equal((await restored()).files.length, 1);
  }));

test("a clear follows an in-flight paste and an older window cannot overwrite a newer revision", () =>
  withBackup(async (draft, warnings, host) => {
    const stale = await restored();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const file = new Paste("temp");
    file.text = async () => {
      await gate;
      return "temp";
    };
    draft.files = [pasted(file)];
    backUpChat(draft, (m) => warnings.push(m));
    draft.files = [];
    backUpChat(draft, (m) => warnings.push(m));
    release();
    await flushChat(draft);
    assert.equal(host.content, undefined);
    host.persistent = false;
    draft.text = "ok";
    backUpChat(draft, (m) => warnings.push(m));
    await flushChat(draft);
    assert.equal(
      warnings.at(-1),
      "암호화 저장소를 사용할 수 없어 초안은 현재 실행 중에만 유지돼요.",
    );
    stale.text = "other";
    backUpChat(stale, (m) => warnings.push(m));
    await flushChat(stale);
    assert.equal(warnings.at(-1), "다른 창에서 초안이 바뀌어 이 창의 내용을 저장하지 못했어요.");
    assert.equal((await restored()).text, "ok");
  }));
