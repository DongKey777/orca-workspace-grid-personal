type PreviewKind = "image" | "audio" | "video" | "pdf";
export function detectImageFileSignature(bytes: Uint8Array): {
  mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp";
  extension: "png" | "jpg" | "gif" | "webp";
} | null;
export function sanitizeAgentSessionAttachmentName(name: string): string;
export function filePreviewForPath(path: string): { kind: PreviewKind; mimeType: string } | null;
export function playableBrowserMediaMimeType(type: string): string;
export function nativeChatAttachmentPreviewKind(
  path: string,
): PreviewKind | "csv" | "text" | "none";
export function textOnlyLabelsCopiedFiles(text: string, files: readonly string[]): boolean;
export type LinkNode = {
  type: string;
  value?: string;
  url?: string;
  data?: unknown;
  children?: LinkNode[];
};
export type DetectedFile = {
  displayText: string;
  pathText: string;
  line: number | null;
  column: number | null;
  startIndex: number;
  endIndex: number;
};
export function linkNativeChatFilePaths(
  tree: LinkNode,
  exists: (link: DetectedFile) => boolean,
  windowsHost?: boolean,
  rootName?: string,
): void;
export function routeNativeChatHref(
  href?: string | null,
):
  | { kind: "file"; pathText: string; line: number | null; column: number | null; pathKind?: "literal" }
  | { kind: "web"; url: string }
  | { kind: "none" };
export function assertRasterImagePreviewWithinLimits(
  bytes: Uint8Array,
  mimeType: string | undefined,
): { width: number; height: number } | undefined;
export const RASTER_IMAGE_PREVIEW_HEADER_MAX_BYTES: number;
