import { randomBytes } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { filePreviewForPath } from "./file-policy.mjs";
import { readRasterImageDimensions } from "./raster.mjs";
import { matchesRasterType, rasterMimeType } from "./raster-type.mjs";
import {
  containsPrivateKey,
  maxBytes as sideFileLimit,
  privatePaths,
  readVerifiedBytes,
  sameFile,
} from "./side-file.mjs";

const part = 512 * 1024;
const maxBytes = 50 * 1024 * 1024;
const lifetime = 60_000;

function fail(code = "not_permitted") {
  throw Object.assign(Error(code), { code });
}

function fields(value, names) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((name) => Object.hasOwn(value, name))
  );
}

function validSource(source) {
  if (fields(source, ["key"])) return typeof source.key === "string" && !!source.key;
  const keys = ["id", "scope", "href"];
  return (
    (fields(source, keys) ||
      (fields(source, [...keys, "fromMessage"]) &&
        typeof source.fromMessage === "string" &&
        source.fromMessage.length > 0) ||
      (fields(source, [...keys, "fromChange"]) && source.fromChange === true)) &&
    keys.every((key) => typeof source[key] === "string" && source[key].length > 0)
  );
}

function dimensions({ width, height }) {
  if (!width || !height) fail();
  if (width > 32768 || height > 32768 || width * height > 32 * 1024 * 1024) fail("too_large");
}

function* boxes(data, start, end) {
  for (let at = start, count = 0; at < end; count++) {
    if (count >= 4096 || at + 8 > end || at + 8 > data.length) fail();
    const short = data.readUInt32BE(at);
    const header = short === 1 ? 16 : 8;
    if (at + header > data.length) fail();
    const size = short === 1 ? Number(data.readBigUInt64BE(at + 8)) : short || end - at;
    if (size < header || size > end - at) fail();
    yield { type: data.toString("latin1", at + 4, at + 8), body: at + header, end: at + size };
    at += size;
  }
}

function checkIsoMedia(data, size, mimeType) {
  const entries = boxes(data, 0, size);
  const first = entries.next().value;
  if (
    first.type !== "ftyp" ||
    first.end < first.body + 8 ||
    first.end > Math.min(4096, data.length)
  )
    fail();
  const brands = [];
  for (let at = first.body; at + 4 <= first.end; at += 4) {
    if (at !== first.body + 4) brands.push(data.toString("latin1", at, at + 4));
  }
  if (mimeType !== "image/avif") {
    if (
      !brands.some((brand) =>
        /^(?:isom|iso[2-9]|mp4[12]|M4[AV] |qt  |avc1|dash|MSNV|cmf[asv])$/.test(brand),
      )
    )
      fail();
    for (const box of entries)
      if (["moov", "moof", "mdat"].includes(box.type) && box.end > box.body) return;
    fail();
  }
  if (!brands.some((brand) => brand === "avif" || brand === "avis")) fail();
  let children = entries;
  for (const name of ["meta", "iprp", "ipco"]) {
    let box;
    for (const child of children) {
      if (child.type === name) {
        box = child;
        break;
      }
    }
    if (!box || box.end > data.length) fail();
    children = boxes(data, box.body + (name === "meta" ? 4 : 0), box.end);
  }
  let found = false;
  for (const { type, body, end } of children) {
    if (type !== "ispe") continue;
    if (end < body + 12) fail();
    dimensions({ width: data.readUInt32BE(body + 4), height: data.readUInt32BE(body + 8) });
    found = true;
  }
  if (!found) fail();
}

async function checkHeader(data, { path, before, preview }, signal) {
  const { mimeType } = preview;
  const size = Number(before.size);
  const at = (pos, text) => data.toString("latin1", pos, pos + text.length) === text;
  if (mimeType === "application/pdf" && /^%PDF-\d\.\d/.test(data.toString("latin1", 0, 8))) return;
  if (["video/mp4", "audio/mp4", "video/quicktime", "image/avif"].includes(mimeType))
    return checkIsoMedia(data, size, mimeType);
  if (mimeType.startsWith("image/")) {
    const rasterType = rasterMimeType(data);
    if (!matchesRasterType(rasterType, mimeType, size > sideFileLimit)) fail();
    let image = readRasterImageDimensions(data);
    if (!image && size > data.length && ["image/jpeg", "image/x-icon"].includes(rasterType)) {
      const header = await readVerifiedBytes(path, before, signal, 8 * 1024 * 1024);
      image = readRasterImageDimensions(header);
    }
    if (!image) fail();
    return dimensions(image);
  }
  if (
    mimeType === "video/webm" &&
    at(0, "\x1a\x45\xdf\xa3") &&
    data.subarray(0, 4096).includes(Buffer.from("\x42\x82\x84webm", "latin1"))
  )
    return;
  if (mimeType === "audio/wav" && at(0, "RIFF") && at(8, "WAVE")) {
    for (let pos = 12; pos + 8 <= data.length;) {
      const length = data.readUInt32LE(pos + 4);
      if (pos + 8 + length > size) fail();
      if (
        at(pos, "fmt ") &&
        length >= 16 &&
        pos + 24 <= data.length &&
        data.readUInt16LE(pos + 10) &&
        data.readUInt32LE(pos + 12)
      )
        return;
      pos += 8 + length + (length & 1);
    }
  }
  if (mimeType === "audio/ogg" && at(0, "OggS\0") && data[26]) {
    const start = 27 + data[26];
    if (["OpusHead", "\x01vorbis", "\x7fFLAC", "Speex   "].some((tag) => at(start, tag))) return;
  }
  if (
    mimeType === "audio/flac" &&
    at(0, "fLaC") &&
    data.length >= 42 &&
    (data[4] & 127) === 0 &&
    data.readUIntBE(5, 3) === 34
  )
    return;
  if (mimeType === "audio/mpeg" || mimeType === "audio/aac") {
    let pos = 0;
    if (at(0, "ID3")) {
      if (data.length < 10 || data[3] < 2 || data[3] > 4) fail();
      for (const byte of data.subarray(6, 10)) {
        if (byte > 127) fail();
        pos = pos * 128 + byte;
      }
      pos += 10;
    }
    if (pos + 4 > size) fail();
    const frame =
      pos + 7 <= data.length
        ? data.subarray(pos)
        : await readVerifiedBytes(path, before, signal, 7, pos);
    if (frame[0] !== 0xff) fail();
    const flags = frame[1];
    const rate = frame[2];
    if (
      mimeType === "audio/mpeg" &&
      (flags & 0xe6) === 0xe2 &&
      (flags & 24) !== 8 &&
      (rate & 12) !== 12 &&
      rate >> 4 !== 15
    )
      return;
    if (
      mimeType === "audio/aac" &&
      frame.length >= 7 &&
      (flags & 0xf6) === 0xf0 &&
      ((rate >> 2) & 15) < 13
    ) {
      const length = ((frame[3] & 3) << 11) | (frame[4] << 3) | (frame[5] >> 5);
      if (length >= 7 && length <= size - pos) return;
    }
  }
  fail();
}

export function createFileMedia(resolveSource) {
  const leases = new Map();

  function release(ticket) {
    clearTimeout(leases.get(ticket)?.timer);
    leases.delete(ticket);
  }

  function start(source, caller) {
    if (!validSource(source)) fail("invalid_params");
    if (leases.size >= 12) fail("rate_limited");
    const ticket = randomBytes(32).toString("hex");
    const timer = setTimeout(() => release(ticket), lifetime);
    timer.unref?.();
    leases.set(ticket, {
      source: { ...source },
      caller,
      offset: 0,
      expires: Date.now() + lifetime,
      timer,
    });
    return ticket;
  }

  async function authorize(lease, signal) {
    const target = await resolveSource(lease.source, signal, lease.caller);
    const { path, attachment, check } = target ?? {};
    if (typeof path !== "string" || !isAbsolute(path) || attachment !== !!lease.source.key) fail();
    const preview = filePreviewForPath(path);
    if (!preview || preview.mimeType === "image/svg+xml") fail();
    if ((await privatePaths([path], attachment)) || (await realpath(path)) !== path) fail();
    const before = await lstat(path, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n || !before.size) fail();
    if (before.size > maxBytes) fail("too_large");
    check?.();
    if (lease.before && (lease.path !== path || !sameFile(lease.before, before))) fail("conflict");
    return { path, before, check, preview };
  }

  return async function read(input, signal, caller) {
    if (typeof caller !== "string" || !caller) fail();
    if (signal?.aborted) fail("cancelled");
    if (
      fields(input, ["ticket", "cancel"]) &&
      input.cancel === true &&
      typeof input.ticket === "string"
    ) {
      if (leases.get(input.ticket)?.caller !== caller) fail();
      release(input.ticket);
      return { cancelled: true };
    }
    const first = fields(input, ["source"]);
    if (
      !first &&
      !(
        fields(input, ["ticket", "offset"]) &&
        typeof input.ticket === "string" &&
        Number.isSafeInteger(input.offset) &&
        input.offset >= 0
      )
    )
      fail("invalid_params");
    const ticket = first ? start(input.source, caller) : input.ticket;
    const lease = leases.get(ticket);
    if (!lease || lease.caller !== caller) fail();
    const offset = first ? 0 : input.offset;
    if (lease.busy || offset !== lease.offset) fail("conflict");
    lease.busy = true;
    try {
      if (first) Object.assign(lease, await authorize(lease, signal));
      const { path, before } = lease;
      const size = Number(before.size);
      if (Date.now() >= lease.expires) fail();
      lease.check?.();
      const data = await readVerifiedBytes(path, before, signal, part, offset);
      if (data.includes("-----BEGIN ") && containsPrivateKey(data.toString("latin1"))) fail();
      if (first) await checkHeader(data, lease, signal);
      const next = offset + data.length;
      if (next === size) await authorize(lease, signal);
      if (leases.get(ticket) !== lease || Date.now() >= lease.expires) fail();
      if (signal?.aborted) fail("cancelled");
      lease.check?.();
      if (next === size) release(ticket);
      else lease.offset = next;
      return { ticket, offset, size, content: data.toString("base64") };
    } catch (error) {
      release(ticket);
      if (signal?.aborted || error?.code === "cancelled") fail("cancelled");
      if (error?.message === "file_changed") fail("conflict");
      if (["conflict", "too_large", "invalid_params", "unavailable"].includes(error?.code))
        fail(error.code);
      fail();
    } finally {
      lease.busy = false;
    }
  };
}
