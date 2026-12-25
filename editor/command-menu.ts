import { readCatalog } from "./catalog-pages";
import { errorCode } from "./requests";
import type {
  CommandTarget,
  ScanPart,
  SessionPart,
  SkillMark,
  SlashItem,
  SlashView,
} from "./command-data";
import {
  applyPickerSuggestion,
  deriveComposerAutocomplete,
  editReplacesTriggerToken,
  expandCompactSkillDiscovery,
  getNativeChatAgentProfile,
  isSkillPickerTriggered,
  nativeChatPickerCommands,
  preferredNativeChatPickerIndex,
  prepareQueuedMessageEditText,
  startAgentSessionCommandMenuQuery,
} from "./native-commands.mjs";
import { mountSlashMenu } from "./native-picker.mjs";
import { gridKeysHeld } from "./shortcuts";
import { editedSkillMarks } from "./skill-marks";

const slashOnly = { skillPrefix: "/" as const };
type ScanError = "timeout" | "host";

export function commandFilter(
  target: CommandTarget,
  session?: SessionPart | null,
  scan?: ScanPart,
  error?: ScanError,
) {
  const agent = target.pickedAgent ?? target.agent;
  // Some providers only report skills through the session. A mid-prompt slash needs
  // that first read before the native matcher can decide whether the menu belongs here.
  const profile = getNativeChatAgentProfile(agent) ?? (session ? null : slashOnly);
  const skills = expandCompactSkillDiscovery([], session && scan ? scan.skills : []);
  const errorKind = session === null ? "host" : session ? error : undefined;
  const status = errorKind ? "error" : session && scan ? "ready" : "loading";
  const commands = nativeChatPickerCommands(agent, session?.commands ?? [], skills);
  const reports = new Map(session?.sessionSkills?.map((item) => [item.path, item]));
  const accepts =
    target.editing && session
      ? prepareQueuedMessageEditText(
          target.agent,
          session.commands,
          session.goals,
          session.modes,
          session.mcpPanel,
        )
      : undefined;
  return (text: string, caret: number): SlashView | undefined => {
    const view = deriveComposerAutocomplete(
      text,
      caret,
      commands,
      skills,
      profile,
      { skills, status, errorKind },
      null,
      session?.sessionSkills,
      accepts && ((name) => accepts("/" + name)),
    );
    if (view.mode !== "slash") return;
    for (const item of view.items) {
      if (item.kind !== "skill" || !item.path) continue;
      const report = reports.get(item.path);
      if (item.location) item.location = report?.locationLabel;
      if (report?.unavailableReason) item.unavailableReason = report.unavailableReason;
    }
    if (session === undefined || session?.commandsPending) view.skillsChecking = true;
    return view;
  };
}

type Callbacks = {
  target: () => CommandTarget | undefined;
  marks: () => SkillMark[];
  setMarks: (marks: SkillMark[]) => void;
  dispatch?: (session: SessionPart) => void;
};

type Popup = {
  target: CommandTarget;
  controller: AbortController;
  picker: ReturnType<typeof mountSlashMenu>;
  query?: ReturnType<typeof startAgentSessionCommandMenuQuery>;
  pending?: Promise<SessionPart>;
  // Undefined while waiting for the first answer, null after the native retries run out.
  session?: SessionPart | null;
  scan?: ScanPart;
  error?: ScanError;
  filter: ReturnType<typeof commandFilter>;
  view: SlashView;
  active: number;
  navigated?: string;
};

type Gesture = "pointer" | "Enter" | "Tab";

export function pickAction(
  { view, target, session, navigated }: Pick<Popup, "view" | "target" | "session" | "navigated">,
  item: SlashItem,
  action: Gesture,
) {
  if (!session) return "ignore";
  if (item.kind === "skill") return item.unavailableReason ? "ignore" : "complete";
  if (!view.dispatchable || target.editing) return "complete";
  if (item.orcaOwned && (item.name === "side" || item.name === "btw"))
    return session.sideUnavailable ? "ignore" : "complete";
  if (action === "Tab" || (item.name === "goal" && (session.goals || item.builtin)))
    return "complete";
  if (action === "pointer") {
    const panel =
      item.orcaOwned && ["resume", "usage", "mcp", "fork", "plan", "default"].includes(item.name);
    return panel ? "dispatch" : "complete";
  }
  // A pending exact skill may outrank a fuzzy command as soon as discovery finishes.
  if (
    (view.skillsChecking || view.skillStatus === "loading") &&
    !navigated &&
    item.name !== view.query.toLowerCase()
  )
    return "ignore";
  return "dispatch";
}

function sameTarget(a: CommandTarget, b?: CommandTarget) {
  return (
    a.id === b?.id &&
    a.scope === b.scope &&
    a.agent === b.agent &&
    a.pickedAgent === b.pickedAgent &&
    a.editing === b.editing
  );
}

function catalogTarget({ id, scope, agent, pickedAgent }: CommandTarget) {
  return { id, scope, agent, ...(pickedAgent && { pickedAgent }) };
}

async function readSession(target: CommandTarget, signal: AbortSignal) {
  const result = await readCatalog({ ...catalogTarget(target), part: "session" }, signal);
  if (result.part !== "session") throw Error("Invalid command catalog");
  return result;
}

let nextMenu = 0;
export function createCommandMenu(
  input: HTMLTextAreaElement,
  anchor: HTMLElement,
  callbacks: Callbacks,
) {
  const life = new AbortController();
  const { signal } = life;
  const listbox = "native-chat-picker-grid-" + ++nextMenu;
  let popup: Popup | undefined;
  let manual: AbortController | undefined;
  let composing = false;
  let dismissed: string | undefined;
  let previous = input.value;
  let caret = input.selectionStart;
  let selection: [number, number] | undefined;

  function close() {
    if (!popup) return;
    const old = popup;
    popup = undefined;
    old.query?.dispose();
    old.controller.abort();
    old.picker.dispose();
    input.removeAttribute("aria-controls");
    input.removeAttribute("aria-activedescendant");
  }

  function reset() {
    close();
    manual?.abort();
    previous = input.value;
    caret = input.selectionStart;
    selection = undefined;
    dismissed = undefined;
    composing = false;
  }

  async function session(): Promise<SessionPart | undefined> {
    const target = callbacks.target();
    if (!target || signal.aborted) return;
    const active = popup && sameTarget(popup.target, target) ? popup : undefined;
    if (active?.session) return active.session;
    manual?.abort();
    const request = new AbortController();
    manual = request;
    try {
      const answer = await (active?.pending ?? readSession(target, request.signal));
      if (!request.signal.aborted && sameTarget(target, callbacks.target())) return answer;
    } catch {
      return undefined;
    }
  }

  function paint(menu: Popup) {
    menu.picker.update(menu.view, menu.active, listbox);
    input.setAttribute("aria-controls", listbox);
    if (menu.view.items.length)
      input.setAttribute("aria-activedescendant", listbox + "-option-" + menu.active);
    else input.removeAttribute("aria-activedescendant");
  }

  function refresh(menu: Popup) {
    if (popup !== menu) return;
    if (!sameTarget(menu.target, callbacks.target())) return close();
    menu.filter = commandFilter(menu.target, menu.session, menu.scan, menu.error);
    update();
  }

  async function scan(menu: Popup, refreshScan = false) {
    const { signal } = menu.controller;
    try {
      const result = await readCatalog(
        {
          ...catalogTarget(menu.target),
          part: "scan",
          ...(refreshScan && { refresh: true as const }),
        },
        signal,
      );
      if (result.part !== "scan") throw Error("Invalid skill catalog");
      menu.scan = result;
    } catch (error) {
      if (signal.aborted) return;
      menu.error = errorCode(error) === "timeout" ? "timeout" : "host";
    }
    refresh(menu);
  }

  function open(target: CommandTarget, filter: Popup["filter"], view: SlashView) {
    const menu: Popup = {
      target,
      filter,
      view,
      active: 0,
      controller: new AbortController(),
      picker: mountSlashMenu(anchor, {
        choose: (index) => {
          if (popup === menu) choose(menu, index, "pointer");
        },
        retry: () => {
          if (popup !== menu) return;
          if (menu.session === null) {
            menu.session = undefined;
            menu.query?.invalidate();
          } else if (menu.error) {
            menu.error = undefined;
            void scan(menu, true);
          }
          refresh(menu);
        },
      }),
    };
    popup = menu;
    menu.query = startAgentSessionCommandMenuQuery(
      () => {
        menu.pending = readSession(target, menu.controller.signal);
        return menu.pending.finally(() => {
          menu.pending = undefined;
        });
      },
      (answer) => {
        menu.session = answer;
        refresh(menu);
      },
      () => {
        menu.session = null;
        refresh(menu);
      },
    );
    if (getNativeChatAgentProfile(target.pickedAgent ?? target.agent)) void scan(menu);
    return menu;
  }

  function ready() {
    return (
      !signal.aborted &&
      !input.disabled &&
      !input.readOnly &&
      document.activeElement === input &&
      input.selectionStart === input.selectionEnd
    );
  }

  function update() {
    const moved = caret !== input.selectionStart || previous !== input.value;
    caret = input.selectionStart === input.selectionEnd ? input.selectionStart : -1;
    previous = input.value;
    if (!ready()) return close();
    const target = callbacks.target();
    if (!target) return close();
    if (popup && !sameTarget(popup.target, target)) close();
    const profile = getNativeChatAgentProfile(target.pickedAgent ?? target.agent);
    if (!popup && !isSkillPickerTriggered(previous.slice(0, caret), profile ?? slashOnly)) {
      dismissed = undefined;
      return;
    }
    const filter = popup?.filter ?? commandFilter(target);
    const view = filter(previous, caret);
    if (!view) {
      dismissed = moved ? undefined : popup?.view.triggerKey;
      return close();
    }
    if (view.triggerKey === dismissed) return close();
    dismissed = undefined;
    const menu = popup ?? open(target, filter, view);
    menu.view = view;
    const pinned =
      !moved && menu.navigated ? view.items.findIndex((item) => item.id === menu.navigated) : -1;
    if (pinned < 0) menu.navigated = undefined;
    menu.active = pinned < 0 ? preferredNativeChatPickerIndex(view.items, view.query) : pinned;
    paint(menu);
  }

  function choose(menu: Popup, index: number, action: Gesture) {
    const item = menu.view.items[index];
    if (!item || !menu.session || composing) return;
    const intent = pickAction(menu, item, action);
    if (intent === "ignore") return;
    if (
      !ready() ||
      previous !== input.value ||
      caret !== input.selectionStart ||
      !sameTarget(menu.target, callbacks.target())
    )
      return close();
    const result = applyPickerSuggestion(previous, caret, item);
    if (!result.insertedToken) return;
    const at = result.caret - result.insertedToken.length - 1;
    const marks = editedSkillMarks(callbacks.marks(), previous, result.draft, result.caret, [
      at,
      result.replacedEnd,
    ]);
    if (item.kind === "skill") {
      const mark = {
        name: item.name,
        token: item.token,
        at,
        ...(item.path && { file: item.path }),
      };
      callbacks.setMarks([...marks, mark].sort((a, b) => a.at - b.at));
    } else callbacks.setMarks(marks);
    close();
    selection = undefined;
    dismissed = undefined;
    const bare = intent === "dispatch" && result.draft.trimEnd() === item.token;
    const draft = bare ? item.token : result.draft;
    previous = draft;
    caret = bare ? draft.length : result.caret;
    input.value = draft;
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    if (
      intent === "dispatch" &&
      (action !== "pointer" || bare) &&
      input.value === draft &&
      sameTarget(menu.target, callbacks.target())
    )
      callbacks.dispatch?.(menu.session);
  }

  function keydown(e: KeyboardEvent) {
    // Let the IME commit the syllable. Grid must not handle that same Enter.
    if (composing || e.isComposing || e.keyCode === 229) return true;
    if (!popup || gridKeysHeld(e)) return false;
    const pick = !e.shiftKey && (e.key === "Tab" || e.key === "Enter");
    if (!ready() || !sameTarget(popup.target, callbacks.target())) {
      close();
      if (pick) e.preventDefault();
      return pick;
    }
    if (previous !== input.value || caret !== input.selectionStart) update();
    const menu = popup;
    if (!menu) return false;
    const count = menu.view.items.length;
    if (e.key === "Escape") {
      dismissed = menu.view.triggerKey;
      close();
    } else if (count && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      menu.active = (menu.active + (e.key === "ArrowDown" ? 1 : -1) + count) % count;
      menu.navigated = menu.view.items[menu.active].id;
      paint(menu);
    } else if (pick) {
      if (!count && menu.view.skillStatus === "ready" && !menu.view.skillsChecking) return false;
      if (count && e.isTrusted && !e.repeat)
        choose(menu, menu.active, e.key === "Enter" ? "Enter" : "Tab");
    } else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  function beforeInput() {
    selection = [input.selectionStart, input.selectionEnd];
  }
  function onInput() {
    if (!selection && previous === input.value && caret === input.selectionStart) return;
    const marks = callbacks.marks();
    const next = editedSkillMarks(marks, previous, input.value, input.selectionStart, selection);
    if (next !== marks) callbacks.setMarks(next);
    if (
      dismissed &&
      (editReplacesTriggerToken(previous, input.value, dismissed) ||
        (selection?.[0] === 0 && selection[1] === previous.length))
    )
      dismissed = undefined;
    selection = undefined;
    update();
  }
  function selectionChanged() {
    if (
      previous === input.value &&
      (caret !== input.selectionStart || input.selectionEnd !== caret)
    )
      update();
  }
  function composition(e: Event) {
    composing = e.type === "compositionstart";
    if (e.type === "blur") close();
  }
  input.addEventListener("beforeinput", beforeInput, { signal });
  input.addEventListener("input", onInput, { capture: true, signal });
  input.addEventListener("selectionchange", selectionChanged, { signal });
  input.addEventListener("compositionstart", composition, { signal });
  input.addEventListener("compositionend", composition, { signal });
  input.addEventListener("focus", update, { signal });
  input.addEventListener("blur", composition, { signal });
  document.addEventListener("visibilitychange", close, { signal });
  return {
    keydown,
    session,
    close,
    reset,
    dispose() {
      life.abort();
      reset();
    },
  };
}
