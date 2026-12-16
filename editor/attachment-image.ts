import {
  assertRasterImagePreviewWithinLimits,
  detectImageFileSignature,
  RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES,
  sanitizeAgentSessionAttachmentName,
} from "./native-file-links.mjs";

const inlineTypes = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
]);
export const inlineImageAccept = Array.from(new Set(inlineTypes.values())).join(",");

export function imageType(file: File) {
  return inlineTypes.get(file.name.match(/\.([a-z]+)$/i)?.[1].toLowerCase() ?? "");
}

type ImageInfo = { mimeType: string; name: string };
const checkedImages = new WeakMap<File, Promise<ImageInfo | undefined>>();

export function checkImage(file: File, type: string) {
  const checked = checkedImages.get(file);
  if (checked) return checked;
  const result = file
    .slice(0, RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES)
    .arrayBuffer()
    .then((buffer) => {
      const bytes = new Uint8Array(buffer);
      const valid = assertRasterImagePreviewWithinLimits(bytes, type);
      const signature = valid && imageType(file) && detectImageFileSignature(bytes);
      if (!signature || signature.mimeType === type) return { mimeType: type, name: file.name };
      const name = file.name.slice(0, file.name.lastIndexOf(".") + 1) + signature.extension;
      return { mimeType: signature.mimeType, name: sanitizeAgentSessionAttachmentName(name) };
    })
    .catch(() => undefined);
  checkedImages.set(file, result);
  return result;
}
