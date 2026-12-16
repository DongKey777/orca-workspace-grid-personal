import { detectImageFileSignature } from "./file-policy.mjs";

const inline = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function rasterMimeType(bytes) {
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return "image/bmp";
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return "image/x-icon";
  return detectImageFileSignature(bytes)?.mimeType;
}

export function matchesRasterType(actual, declared, allowCorrection) {
  return (
    !!actual &&
    (actual === declared || (allowCorrection && inline.has(actual) && inline.has(declared)))
  );
}
