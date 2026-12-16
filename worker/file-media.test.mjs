import { assert, test } from "orca/testing";
import {
  link,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileMedia } from "./file-media.mjs";

const part = 512 * 1024;
const panel = "panel-a";
const source = { id: "chat-a", scope: "a".repeat(64), href: "문서.pdf", fromChange: true };
const key = "b".repeat(64);
const pdf = (size) => Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(size - 9, 49)]);

async function fixture(run) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "grid-file-media-")));
  try {
    const state = { path: join(root, source.href), calls: [], granted: true };
    const read = createFileMedia(async (ref, signal, caller) => {
      state.calls.push({ ref, caller });
      await state.onResolve?.();
      return {
        path: state.path,
        attachment: !!ref.key,
        check() {
          if (!state.granted) throw Object.assign(new Error("revoked"), { code: "not_permitted" });
        },
      };
    });
    const start = (ref = source, caller = panel, signal) => read({ source: ref }, signal, caller);
    const next = (ticket, offset, caller = panel, signal) =>
      read({ ticket, offset }, signal, caller);
    await run({ root, state, read, start, next });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("media tickets are sequential, panel-bound and released at EOF", () =>
  fixture(async ({ state, start, next }) => {
    const data = pdf(part * 2 + 13);
    data[part] = 50;
    data[part * 2] = 51;
    await writeFile(state.path, data);
    const first = await start();
    const { ticket } = first;
    assert.match(ticket, /^[0-9a-f]{64}$/);
    const expected = (offset) => ({
      ticket,
      offset,
      size: data.length,
      content: data.subarray(offset, offset + part).toString("base64"),
    });
    assert.deepEqual(first, expected(0));
    await assert.rejects(next(ticket, part, "another"), { code: "not_permitted" });
    await assert.rejects(next(ticket, part * 2));
    await assert.rejects(next(ticket, part - 1));
    const second = next(ticket, part);
    await assert.rejects(next(ticket, part));
    assert.deepEqual(await second, expected(part));
    await assert.rejects(next(ticket, part));
    assert.deepEqual(await next(ticket, part * 2), expected(part * 2));
    await assert.rejects(next(ticket, data.length), { code: "not_permitted" });
    assert.ok(state.calls.length >= 2);
    for (const call of state.calls) assert.deepEqual(call, { ref: source, caller: panel });
  }));

test("closing previews releases their capacity immediately, only for the requesting panel", () =>
  fixture(async ({ state, read, start, next }) => {
    await writeFile(state.path, pdf(part + 1));
    for (let i = 0; i < 15; i++) {
      const { ticket } = await start();
      await assert.rejects(read({ ticket, cancel: true }, undefined, "another"), {
        code: "not_permitted",
      });
      assert.deepEqual(await read({ ticket, cancel: true }, undefined, panel), { cancelled: true });
      await assert.rejects(next(ticket, part), { code: "not_permitted" });
    }
  }));

test("raw paths, mixed sources, arbitrary offsets and cancelled requests do not resolve files", () =>
  fixture(async ({ read, state, start }) => {
    for (const input of [
      null,
      {},
      { path: state.path },
      { source, offset: 0 },
      { source, path: state.path },
      { source: { path: state.path } },
      { source: { key, name: "test.pdf" } },
      { source: { ...source, key } },
      { source: { ...source, fromChange: false } },
      { source: { ...source, href: 42 } },
      { ticket: key, offset: -1 },
      { ticket: key, offset: 2, path: state.path },
    ])
      await assert.rejects(read(input, undefined, panel), { code: "invalid_params" });
    await assert.rejects(start(source, ""), { code: "not_permitted" });
    await assert.rejects(start(source, panel, AbortSignal.abort()), { code: "cancelled" });
    assert.deepEqual(state.calls, []);
  }));

test("a ticket expires after sixty seconds even if the panel is still authorized", (t) =>
  fixture(async ({ state, start, next }) => {
    await writeFile(state.path, pdf(part + 1));
    const first = await start();
    const future = Date.now() + 60_000;
    t.mock.method(Date, "now", () => future);
    await assert.rejects(next(first.ticket, part), { code: "not_permitted" });
  }));

test("revoked grants and a changed source discard pending bytes", () =>
  fixture(async ({ root, state, start, next }) => {
    await writeFile(state.path, pdf(part + 7));
    const first = await start();
    state.granted = false;
    await assert.rejects(next(first.ticket, part), { code: "not_permitted" });
    state.granted = true;
    await assert.rejects(next(first.ticket, part), { code: "not_permitted" });
    const again = await start();
    const other = join(root, "other.pdf");
    await writeFile(other, pdf(part + 7));
    state.onResolve = () => {
      state.path = other;
    };
    await assert.rejects(next(again.ticket, part), { code: "conflict" });
    state.onResolve = undefined;
    const aborted = await start();
    await assert.rejects(next(aborted.ticket, part, panel, AbortSignal.abort()), {
      code: "cancelled",
    });
  }));

test("each chunk verifies the same inode, length, timestamps, links and canonical path", () =>
  fixture(async ({ root, state, start, next }) => {
    for (const change of ["replace", "edit", "truncate", "link", "alias"]) {
      state.path = join(root, change + ".pdf");
      const data = pdf(part + 5);
      await writeFile(state.path, data);
      const { ticket } = await start();
      const other = state.path + ".other";
      if (change === "replace") {
        await writeFile(other, data);
        await rename(other, state.path);
      } else if (change === "edit") {
        data[part] = 65;
        await writeFile(state.path, data);
      } else if (change === "truncate") await truncate(state.path, part);
      else if (change === "link") await link(state.path, other);
      else {
        await rename(state.path, other);
        await symlink(other, state.path);
      }
      await assert.rejects(next(ticket, part));
      await assert.rejects(next(ticket, part), { code: "not_permitted" });
    }
  }));

test("the attachment exception permits the store only for a granted key", () =>
  fixture(async ({ root, state, start }) => {
    const folder = join(root, "agent-session-attachments", "sample");
    await mkdir(folder, { recursive: true });
    state.path = join(folder, "past.pdf");
    await writeFile(state.path, pdf(1024));
    await assert.rejects(start(), { code: "not_permitted" });
    assert.equal((await start({ key })).content, pdf(1024).toString("base64"));
    state.path = join(folder, "credentials.pdf");
    await writeFile(state.path, pdf(1024));
    await assert.rejects(start({ key }), { code: "not_permitted" });
  }));

test("media rejects hardlinks, symlinks, private data, empty files and files above 50 MiB", () =>
  fixture(async ({ root, state, start }) => {
    const original = state.path;
    await writeFile(original, pdf(1024));
    const alias = join(root, "alias.pdf");
    await symlink(original, alias);
    state.path = alias;
    await assert.rejects(start());
    state.path = original;
    await link(original, join(root, "copy.pdf"));
    await assert.rejects(start());
    state.path = join(root, "other.pdf");
    await writeFile(state.path, "");
    await assert.rejects(start());
    await writeFile(state.path, "%PDF-1.7\n-----BEGIN " + "OPENSSH PRIVATE KEY-----");
    await assert.rejects(start());
    await truncate(state.path, 50 * 1024 * 1024 + 1);
    await assert.rejects(start(), { code: "too_large" });
  }));

test("the worker bounds active tickets and frees a slot at EOF", () =>
  fixture(async ({ state, start, next }) => {
    await writeFile(state.path, pdf(part + 1));
    const tickets = new Set();
    for (let n = 0; n < 12; n++) tickets.add((await start()).ticket);
    assert.equal(tickets.size, 12);
    await assert.rejects(start(), { code: "rate_limited" });
    await next([...tickets][0], part);
    assert.ok(!tickets.has((await start()).ticket));
  }));

function png(width, height) {
  const image = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(image);
  image.writeUInt32BE(width, 16);
  image.writeUInt32BE(height, 20);
  return image;
}

function wave() {
  const wave = Buffer.alloc(48);
  wave.write("RIFF");
  wave.writeUInt32LE(40, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(8000, 24);
  wave.writeUInt32LE(16000, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(4, 40);
  return wave;
}

function box(type, ...payload) {
  const data = Buffer.concat([Buffer.alloc(8), ...payload]);
  data.writeUInt32BE(data.length);
  data.write(type, 4);
  return data;
}

function avif(width, height) {
  const size = Buffer.alloc(12);
  size.writeUInt32BE(width, 4);
  size.writeUInt32BE(height, 8);
  return Buffer.concat([
    box("ftyp", Buffer.from("avif\0\0\0\0mif1")),
    box("meta", Buffer.alloc(4), box("iprp", box("ipco", box("ispe", size)))),
    box("mdat", Buffer.alloc(20)),
  ]);
}

test("native container signatures cover audio, video and AVIF without a decoder", () =>
  fixture(async ({ root, state, start }) => {
    const ogg = Buffer.alloc(47);
    ogg.write("OggS");
    ogg[26] = 1;
    ogg[27] = 19;
    ogg.write("OpusHead", 28);
    const flac = Buffer.alloc(42);
    flac.write("fLaC");
    flac[7] = 34;
    const mp4 = (brand) =>
      Buffer.concat([box("ftyp", Buffer.from(brand + "\0\0\0\0")), box("mdat", Buffer.alloc(100))]);
    const webm = Buffer.from("1a45dfa3874282847765626d18538067ff", "hex");
    for (const [name, bytes] of [
      ["audio.ogg", ogg],
      ["audio.oga", ogg],
      ["audio.opus", ogg],
      ["audio.aac", Buffer.from("fff15080013ffc00ff", "hex")],
      ["audio.flac", flac],
      ["audio.m4a", mp4("M4A ")],
      ["clip.m4v", mp4("M4V ")],
      ["clip.mov", mp4("qt  ")],
      ["clip.webm", webm],
      ["photo.avif", avif(500, 400)],
    ]) {
      state.path = join(root, name);
      await writeFile(state.path, bytes);
      assert.equal((await start()).content, bytes.toString("base64"), name);
    }
    await writeFile(state.path, avif(40000, 1));
    await assert.rejects(start(), { code: "too_large" });
  }));

test("long image metadata and MP3 album tags do not hide the verified header", () =>
  fixture(async ({ root, state, start, next }) => {
    const segment = Buffer.alloc(65537);
    segment.writeUInt32BE(0xffe1ffff);
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      ...Array(8).fill(segment),
      Buffer.from("ffc0000b080020002001011100ffd9", "hex"),
    ]);
    const mp3 = Buffer.concat([
      Buffer.from("49443304000000200000", "hex"),
      Buffer.alloc(part),
      Buffer.from([0xff, 0xfb, 0x90, 0x64]),
      Buffer.alloc(413),
    ]);
    for (const [name, data] of [
      ["large.jpg", jpeg],
      ["screenshot.png", jpeg],
      ["cover.mp3", mp3],
    ]) {
      state.path = join(root, name);
      await writeFile(state.path, data);
      const result = await start();
      const last = await next(result.ticket, part);
      assert.equal(last.content, data.subarray(part).toString("base64"));
    }
  }));

test("native preview kinds require a matching media header and bounded raster dimensions", () =>
  fixture(async ({ root, state, start }) => {
    const mpeg = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x64]), Buffer.alloc(413)]);
    const movie = Buffer.concat([
      box("ftyp", Buffer.from("isom\0\0\0\0mp42")),
      box("mdat", Buffer.alloc(50)),
    ]);
    for (const [name, bytes] of [
      ["한글.PNG", png(640, 480)],
      ["song.wav", wave()],
      ["song.mp3", mpeg],
      ["video.mp4", movie],
    ]) {
      state.path = join(root, name);
      await writeFile(state.path, bytes);
      assert.equal((await start()).content, bytes.toString("base64"));
    }
    for (const name of [
      "x.mp3",
      "x.wav",
      "x.m4a",
      "x.aac",
      "x.ogg",
      "x.flac",
      "x.opus",
      "x.mp4",
      "x.m4v",
      "x.mov",
      "x.webm",
      "x.png",
      "x.pdf",
      "x.svg",
      "x.txt",
      "x.zip",
    ]) {
      state.path = join(root, name);
      await writeFile(state.path, "#!/bin/sh\nexit");
      await assert.rejects(start(), { code: "not_permitted" });
    }
    for (const [name, data] of [
      ["mismatch.jpg", png(10, 10)],
      ["mismatch.bmp", Buffer.concat([png(10, 10), Buffer.alloc(part)])],
      ["spoof.wav", movie],
      ["invalid.mp3", "ID3fake"],
      ["unsafe.svg", "<svg/>"],
      ["bad.png", png(0, 1)],
    ]) {
      state.path = join(root, name);
      await writeFile(state.path, data);
      await assert.rejects(start(), { code: "not_permitted" });
    }
    for (const bytes of [png(32769, 1), png(10000, 10000)]) {
      state.path = join(root, "too-big.png");
      await writeFile(state.path, bytes);
      await assert.rejects(start(), { code: "too_large" });
      state.path = join(root, "too-big.jpg");
      await writeFile(state.path, Buffer.concat([bytes, Buffer.alloc(part)]));
      await assert.rejects(start(), { code: "too_large" });
    }
  }));
