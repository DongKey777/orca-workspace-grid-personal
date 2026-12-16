declare const KOREAN: Record<string, string>;
declare const FAILURE: string;
import { formatAgentTypeLabel } from "@shared/agent-status/presentation/agent-type-label";
import type {
  AgentPickerEntry,
  AgentPickerDraftOwner,
} from "@shared/agent-launch/picker/agent-launch-picker";
import { useEffect, useState, lazy } from "react";
import { retireAgentPickerDrafts } from "@/components/agent/agent-launch-picker-drafts";
import { TUI_AGENT_CONFIG } from "@shared/agent-launch/catalog/tui-agent-config";
import openClaudeLogoUrl from "@resources/openclaude-logo.png?url";

export const lazyWithRetry = lazy;
export const useAppStore = { getState: () => ({}) };
export const useAppStateValue = <T>(select: (state: object) => T) => select({});
export const useRuntimeHostStatusViewSelector = () => null;
export function useNativeChatViewGuard<T>(key: string, initial: T) {
  return useState(initial);
}
export function useRetiredAgentPickerDrafts(
  entries: AgentPickerEntry[],
  scope: AgentPickerDraftOwner,
) {
  useEffect(() => {
    retireAgentPickerDrafts(entries, scope, undefined, "select");
  }, [entries, scope]);
}
export const AgentLaunchPromptComposer = () => null;
export const AgentLaunchInstallPrompt = () => null;
export const terminalPendingLabel = () => "";
export const nativeChatLaunchPromptDraftScopeKey = () => "";
export const launchDraftSources = () => [];
export const launchDraftSource = () => undefined;
export const subscribeToNativeChatComposerDraft = () => () => {};
export const writeLaunchSetupOptions = () => {};
export const readHostModelCatalogSnapshot = () => undefined;
export const forgetHostModelCatalogSnapshots = () => {};
export const structuredAgentSessionTargetForHost = () => undefined;
export const runtimeEnvironmentById = () => undefined;
export const useNativeChatCliUpdate = () => undefined;
export const sessionOptionsCliUpdateFromView = () => undefined;
export const resolveModelCliUpdatePrompt = () => null;
export const NativeChatModelCliUpdatePrompt = () => null;
export type CatalogDemand = (agent: string, model?: string) => void;
const demands = new Map<string, CatalogDemand>();
let nextOwner = 0;
export function bindCatalog(demand?: CatalogDemand) {
  const key = String(++nextOwner);
  if (demand) demands.set(key, demand);
  return { ownerKey: demand ? key : undefined, dispose: () => demands.delete(key) };
}
export const retryAgentPickerCatalog = (key: string, agent: string) => demands.get(key)?.(agent);
export const demandAgentPickerModelEfforts = (key: string, agent: string, model: string) =>
  demands.get(key)?.(agent, model);
export const useHarnessSwitcherEntries = () => [];
const catalog = Object.keys(TUI_AGENT_CONFIG).map((id) => ({
  id,
  label: formatAgentTypeLabel(id),
  iconUrl: id === "openclaude" ? openClaudeLogoUrl : undefined,
}));
export const getAgentCatalog = () => catalog;
export const getAgentLabel = (agent: string) =>
  getAgentCatalog().find((e) => e.id === agent)?.label ?? agent;
export const translate = (key: string, fallback: string, opts: Record<string, unknown> = {}) =>
  ((getIntlLocale().startsWith("ko") && KOREAN[key]) || fallback).replace(
    /{{(\w+)}}/g,
    (_, key: string) => String(opts[key] ?? ""),
  );
export const getIntlLocale = () => document.documentElement.lang || "en";
export const getTranslationScope = getIntlLocale;
export function runSessionOptionSurfaceCall<T>(
  pending: T,
  setPending: (pending: T | null) => void,
  call: () => Promise<unknown>,
) {
  setPending(pending);
  void call().finally(() => setPending(null));
}
export const i18n = {
  get language() {
    return getIntlLocale();
  },
};
export const RepoBadgeMark = () => null;
export const WslHostMark = () => null;
export const useWslHostDistro = () => undefined;
export const sayAgentSessionFailureTranslated = (key: string, options: { agent: string }) =>
  translate("components.native-chat.failureWords.agentCommandNotRunnable", FAILURE, options);
