type Theme = { colorScheme: "light" | "dark"; tokens: Record<string, string> };
export const NATIVE_CHAT_VISUAL_THEME_TOKENS: readonly string[];
export const NATIVE_CHAT_VISUAL_PONG_TIMEOUT_MS: number;
export function newNativeChatVisualChannel(): string;
export function buildNativeChatVisualDocument(args: {
  channel: string;
  html: string;
  allowExternalOrigins: boolean;
  theme: Theme;
}): string;
export function readNativeChatVisualFrameMessage(
  data: unknown,
  channel: string,
):
  | { kind: "size"; height: number }
  | { kind: "open-link"; url: string }
  | { kind: "reader-scroll"; input: "wheel"; deltaY: number }
  | { kind: "reader-scroll"; input: "touch" | "press" }
  | null;
export function nativeChatVisualPingMessage(id: number, channel: string): object;
export function readNativeChatVisualPong(data: unknown, channel: string): number | null;
export function nativeChatVisualThemeMessage(theme: Theme, channel: string): object;
export function createNativeChatVisualHeightGovernor(): {
  decide(
    height: number,
    now: number,
  ): { kind: "apply"; height: number } | { kind: "ignore" } | { kind: "defer"; retryInMs: number };
};
