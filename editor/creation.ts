import { glyph } from "./glyph";
import { element as el } from "./markdown";
import { agentGlyph } from "./native-picker.mjs";
import type { WorkspaceInfo } from "./protocol";
import { frameBudget } from "./requests";
import { button, keepFocus } from "./view";

type Project =
  | { mode: "existing"; path: string }
  | { mode: "new"; parentPath: string; name: string; kind: "git" | "folder" }
  | { mode: "clone"; parentPath: string; name: string; url: string };
type Input =
  | { action: "projectInfo" }
  | { action: "chooseFolder"; token: string }
  | { action: "project"; token: string; project: Project }
  | { action: "worktreeInfo"; workspaceId: string; token?: string }
  | { action: "worktree"; token: string; workspaceId: string; name: string; baseBranch?: string; child: boolean }
  | { action: "agents"; workspaceId: string; token?: string }
  | { action: "chat"; token: string; workspaceId: string; agent: string };
type Agent = { id: string; name: string; default: boolean };
type Workspace = { projectId?: string; workspaceId?: string; selection?: string; name: string };
type Output =
  | { token: string; parentPath: string; git: boolean }
  | { path: string | null }
  | { token: string; branch?: string; retry?: string }
  | { token: string; agents: Agent[] }
  | { created: string }
  | Workspace;
declare module "orca" {
  interface PluginRequests {
    "grid.creation": { input: Input; output: Output };
  }
}

export type CreationIntent =
  | { kind: "project" }
  | { kind: "chat" | "worktree" | "child"; workspace: WorkspaceInfo };
type Events = {
  canRun: () => boolean;
  refresh: (workspaceId?: string) => Promise<void>;
  created: (id: string) => Promise<void>;
  notify: (message: string) => void;
};

const errors = new Map([
  ["invalid_params", "입력한 이름과 설정을 확인하세요."],
  ["invalid_path", "폴더 경로와 접근 권한을 확인하세요."],
  ["invalid_url", "저장소의 Git URL을 확인하세요. 비밀번호나 토큰은 넣을 수 없어요."],
  ["already_exists", "같은 이름이나 경로가 이미 있어요. 다른 이름이나 폴더를 선택하세요."],
  ["git_identity", "Git 사용자 이름과 이메일을 설정한 뒤 다시 시도하세요."],
  ["git_init", "Git 저장소를 초기화하지 못했어요. 생성된 폴더를 확인하세요."],
  ["conflict", "대상이 바뀌었거나 시간이 지났어요. 목록에서 다시 선택하세요."],
  ["not_permitted", "이 작업을 사용할 수 없어요. 프로젝트와 Orca의 플러그인 권한을 확인하세요."],
  ["rate_limited", "요청이 많아요. 잠시 뒤 다시 시도하세요."],
  ["unavailable", "Orca에 연결할 수 없어요. 잠시 뒤 다시 시도하세요."],
  ["timeout", "응답 시간이 지났어요. 목록에서 결과를 확인하세요."],
]);

const folderIcon = "M3 6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z";

export function openCreation(anchor: HTMLElement, intent: CreationIntent, events: Events) {
  if (!events.canRun() || document.querySelector("dialog[open]")) return;
  const dialog = el("dialog", "creation-dialog");
  const restore = keepFocus(anchor);
  const header = el("header");
  const title = el("strong");
  title.id = "creation-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const close = button("닫기", "icon", "close");
  const context = el("div", "creation-target");
  const body = el("div", "creation-body");
  const status = el("div", "creation-status");
  const error = el("div", "creation-error");
  status.setAttribute("role", "status");
  error.setAttribute("role", "alert");
  const done = button("완료", "creation-done");
  done.hidden = true;
  header.append(title, close);
  dialog.append(header, context, body, status, error, done);
  const controller = new AbortController();
  let pending = false;
  let composing = false;
  function dismiss(focus = true) {
    if (!dialog.open) return;
    controller.abort();
    dialog.close();
    dialog.remove();
    if (focus) restore();
  }
  close.onclick = done.onclick = () => dismiss();
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (!composing && !close.disabled) dismiss();
  };
  dialog.addEventListener("compositionstart", () => (composing = true));
  dialog.addEventListener("compositionend", () => (composing = false));
  dialog.onkeydown = (e) => {
    e.stopPropagation();
    if (e.defaultPrevented || e.isComposing || composing || e.keyCode === 229) return;
    if (e.repeat && e.key === "Enter") return e.preventDefault();
    const choices = body.querySelector(".creation-projects,.creation-agents");
    if (!choices || pending) return;
    const rows = Array.from(choices.querySelectorAll<HTMLButtonElement>("button:not([hidden])"));
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const search = e.target instanceof HTMLInputElement;
    if (!rows.length || (index === -1 && !search)) return;
    const down = e.key === "ArrowDown" || (search && e.key === "Enter");
    if (!down && e.key !== "ArrowUp") return;
    e.preventDefault();
    const field = body.querySelector("input");
    if (index === 0 && !down && field) return field.focus();
    const next = index + (down ? 1 : -1);
    rows[search && !down ? rows.length - 1 : (next + rows.length) % rows.length].focus();
  };
  dialog.onpointerdown = (e) => {
    if (e.target !== dialog || close.disabled || e.button !== 0) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      dismiss();
  };

  function action(name: string, fn: () => void, css = "") {
    const b = button(name, css);
    b.onclick = (e) => {
      if (e.isTrusted && e.detail < 2 && !pending && dialog.open && b.isConnected) fn();
    };
    return b;
  }

  function show(heading: string, target = "") {
    title.textContent = heading;
    context.textContent = target;
    body.onkeydown = null;
    body.replaceChildren();
    error.textContent = "";
    dialog.scrollTop = 0;
  }

  function current() {
    if (dialog.open && dialog.isConnected && events.canRun()) return true;
    dismiss(false);
    return false;
  }

  async function request(input: Input) {
    if (!current()) throw { code: "conflict" };
    const long = input.action === "chooseFolder" || (input.action === "project" && input.project.mode === "clone");
    const write = input.action === "project" || input.action === "worktree" || input.action === "chat";
    close.disabled = done.disabled = write;
    frameBudget.spend();
    const answer = await orca.plugin.request("grid.creation", input, {
      signal: controller.signal,
      timeoutMs: long ? 120000 : write ? 90000 : 25000,
    });
    // The launcher may have been replaced while a native action was in flight.
    if (!current()) throw { code: "conflict" };
    return answer;
  }

  async function run(message: string, task: () => Promise<void>) {
    if (pending || !dialog.open) return;
    const prior = document.activeElement;
    pending = body.inert = true;
    status.textContent = message;
    error.textContent = "";
    try {
      await task();
    } catch (reason) {
      if (!current()) return;
      const code = (reason as { code?: string })?.code ?? "";
      const uncertain = close.disabled && (!errors.has(code) || code === "timeout" || code === "unavailable");
      // A fresh token must not silently rebind a stale form to a new owner.
      if (uncertain || code === "conflict" || body.querySelector(".creation-agents")) {
        body.onkeydown = null;
        body.replaceChildren();
        done.hidden = false;
        if (uncertain || code === "conflict") void events.refresh().catch(() => {});
      }
      error.textContent = uncertain
        ? "결과를 확인하지 못했어요. 다시 만들기 전에 목록을 확인하세요."
        : errors.get(code) ?? "작업을 완료하지 못했어요. 대상과 설정을 확인하세요.";
    } finally {
      pending = body.inert = close.disabled = done.disabled = false;
      status.textContent = "";
      if (current()) {
        const first = body.querySelector<HTMLElement>("input:not(:disabled),button:not(:disabled)");
        const target = prior instanceof HTMLElement && body.contains(prior) ? prior : first;
        (target ?? (done.hidden ? close : done)).focus({ preventScroll: true });
      }
    }
  }

  async function agents(workspaceId: string, token?: string) {
    const result = await request({ action: "agents", workspaceId, ...(token ? { token } : {}) });
    if (!("agents" in result)) throw { code: "unavailable" };
    if (!dialog.open) return;
    const choices = result.agents.slice().sort((a, b) => Number(b.default) - Number(a.default));
    if (!choices.length) {
      body.append(el("p", "", "이 작업 공간에서 새 채팅을 시작할 수 있는 에이전트가 없어요."));
      return;
    }
    const list = el("div", "creation-agents");
    for (const agent of choices) {
      const row = action(agent.name, () => {
        void run("새 채팅을 여는 중…", async () => {
          const answer = await request({ action: "chat", workspaceId, token: result.token, agent: agent.id });
          if (!("created" in answer)) throw { code: "action_failed" };
          dismiss(false);
          await events.created(answer.created).catch(() => events.notify("세션 목록에서 새 채팅을 선택하세요."));
        });
      });
      row.dataset.agent = agent.id;
      row.replaceChildren(agentGlyph(agent.id), el("span", "clip", agent.name));
      if (agent.default) row.append(el("small", "", "기본"));
      list.append(row);
    }
    if (choices.length > 5) {
      const search = el("input");
      search.placeholder = "에이전트 검색";
      search.ariaLabel = search.placeholder;
      const empty = el("p", "", "검색 결과가 없습니다.");
      empty.hidden = true;
      search.oninput = () => {
        const query = search.value.trim().toLowerCase();
        for (const row of list.querySelectorAll("button"))
          row.hidden = !(row.title + " " + row.dataset.agent).toLowerCase().includes(query);
        empty.hidden = !!list.querySelector("button:not([hidden])");
      };
      body.append(search);
      list.append(empty);
    }
    body.append(list);
  }

  async function created(result: Output) {
    if (!("name" in result)) throw { code: "action_failed" };
    if (!dialog.open) return;
    show("새 채팅", result.name);
    done.hidden = close.disabled = done.disabled = false;
    status.textContent = "작업 공간을 불러오는 중…";
    // The worker already confirmed this workspace. A slow sidebar refresh
    // should not hold up the agent list or the dialog's Done button.
    void events.refresh(result.workspaceId).catch(() => {});
    if (result.workspaceId) {
      context.textContent = result.name + " · 생성 완료";
      await agents(result.workspaceId, result.selection);
    } else {
      title.textContent = "생성 완료";
      body.append(el("p", "", "세션 목록에서 작업 공간을 선택하세요."));
    }
  }

  function field(name: string, label: string, value = "") {
    const group = el("div", "creation-field");
    const input = el("input");
    input.id = "creation-" + name;
    input.name = name;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = value;
    const caption = el("label", "", label);
    caption.htmlFor = input.id;
    group.append(caption, input);
    body.append(group);
    return input;
  }

  function submit(label: string, fields: HTMLInputElement[], create: () => Promise<void>) {
    const commit = () => {
      if (!apply.disabled && !composing) void run(label + " 중…", create);
    };
    const apply = action(label, commit, "creation-submit");
    const update = () => { apply.disabled = fields.some((f) => !f.value.trim()); };
    for (const input of fields) input.addEventListener("input", update);
    body.onkeydown = (e) => {
      if (e.target instanceof HTMLInputElement && e.target.type === "text" && e.key === "Enter" &&
          e.isTrusted && !composing && !e.isComposing && !e.repeat && e.keyCode !== 229) {
        e.preventDefault();
        commit();
      }
    };
    const actions = el("div", "creation-actions");
    actions.append(action("취소", () => dismiss()), apply);
    body.append(actions);
    update();
    return update;
  }

  function project(mode: Project["mode"], choose = false) {
    const label = mode === "new" ? "새 프로젝트 만들기" : mode === "clone" ? "URL에서 복제" : "폴더 추가";
    show(label);
    void run("프로젝트 설정을 불러오는 중…", async () => {
      const defaults = await request({ action: "projectInfo" });
      if (!("parentPath" in defaults)) throw { code: "unavailable" };
      if (!dialog.open) return;
      let token = defaults.token;
      async function grant() {
        if (token) return token;
        const result = await request({ action: "projectInfo" });
        if (!("parentPath" in result)) throw { code: "unavailable" };
        return (token = result.token);
      }
      if (!defaults.git && mode === "clone") {
        body.append(el("p", "", "저장소를 복제하려면 Git을 설치하세요."));
        return;
      }
      const url = mode === "clone" ? field("url", "Git URL") : undefined;
      if (url) url.placeholder = "https://github.com/owner/repo.git";
      const name = mode === "existing" ? undefined : field("name", mode === "new" ? "프로젝트 이름" : "폴더 이름");
      if (name) name.maxLength = 128;
      if (url && name) {
        let suggestion = "";
        url.oninput = () => {
          if (!name.value || name.value === suggestion) {
            suggestion = url.value.trim().replace(/\/+$/, "").split(/[/:]/).pop()!.replace(/\.git$/i, "");
            name.value = suggestion;
          }
        };
      }
      const git = el("input");
      if (mode === "new") {
        const kinds = el("div", "creation-kinds");
        kinds.ariaLabel = "프로젝트 유형";
        kinds.setAttribute("role", "radiogroup");
        for (const value of ["git", "folder"]) {
          const item = el("label");
          const radio = value === "git" ? git : el("input");
          radio.type = "radio";
          radio.name = "kind";
          radio.value = value;
          radio.checked = defaults.git === (value === "git");
          radio.disabled = value === "git" && !defaults.git;
          item.append(radio, value === "git" ? "Git 저장소" : "폴더");
          kinds.append(item);
        }
        body.append(kinds);
      }
      const existing = mode === "existing";
      const path = existing ? field("path", "폴더 경로") : field("parentPath", "상위 폴더", defaults.parentPath);
      path.placeholder = "~/Projects";
      const browse = action("폴더 선택", () => void run("폴더를 선택하세요.", pick), "creation-browse");
      browse.replaceChildren(glyph(folderIcon));
      path.parentElement!.append(browse);
      async function pick() {
        const result = await request({ action: "chooseFolder", token: await grant() });
        if ("path" in result && result.path) {
          path.value = result.path;
          update();
        }
      }
      const fields = [path];
      if (name) fields.push(name);
      if (url) fields.push(url);
      const update = submit(mode === "new" ? "프로젝트 생성" : mode === "clone" ? "복제" : "프로젝트 추가", fields, async () => {
        const project: Project = mode === "existing" ? { mode, path: path.value.trim() }
          : mode === "clone" ? { mode, url: url!.value.trim(), parentPath: path.value.trim(), name: name!.value.trim() }
          : { mode, name: name!.value.trim(), kind: git.checked ? "git" : "folder", parentPath: path.value.trim() };
        const current = await grant();
        token = "";
        await created(await request({ action: "project", token: current, project }));
      });
      if (choose) await pick();
    });
  }

  async function worktree({ kind, workspace }: Exclude<CreationIntent, { kind: "project" }>) {
    const { workspaceId } = workspace;
    const folder = workspace.creation === "folder";
    const child = kind === "child";
    const noun = folder ? "워크스페이스" : "워크트리";
    show("새 " + (child ? "하위 " : "") + noun, caption(workspace));
    async function grant(token?: string) {
      const result = await request({ action: "worktreeInfo", workspaceId, ...(token ? { token } : {}) });
      if (!("token" in result)) throw { code: "unavailable" };
      return result;
    }
    let permit = await grant();
    let used = false;
    if (!dialog.open) return;
    const name = field("name", noun + " 이름");
    name.maxLength = 128;
    const base = folder ? undefined : field("baseBranch", "기준 브랜치");
    if (base) base.placeholder = (child && "branch" in permit && permit.branch) || "기본 브랜치";
    submit(noun + " 생성", [name], async () => {
      if (used) {
        if (!("retry" in permit) || !permit.retry) throw { code: "conflict" };
        permit = await grant(permit.retry);
      }
      used = true;
      const branch = base?.value.trim();
      await created(await request({
        action: "worktree", token: permit.token, workspaceId, child, name: name.value.trim(),
        ...(branch ? { baseBranch: branch } : {}),
      }));
    });
  }

  function caption(workspace: WorkspaceInfo) {
    return [...new Set([workspace.project, workspace.workspace])].filter(Boolean).join(" / ");
  }

  document.body.append(dialog);
  dialog.showModal();
  if (intent.kind === "project") {
    show("프로젝트 추가");
    const menu = el("div", "creation-projects");
    for (const [mode, name, path] of [
      ["existing", "폴더 찾아보기…", folderIcon],
      ["clone", "URL에서 복제…", "M8 14l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0M16 10l2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0M7 17 17 7"],
      ["new", "새 프로젝트 만들기…", "M12 5v14M5 12h14"],
    ] as const) {
      const row = action(name, () => project(mode, mode === "existing"));
      row.prepend(glyph(path));
      menu.append(row);
    }
    const direct = action("경로 직접 입력", () => project("existing"), "creation-direct");
    body.append(menu, direct);
    menu.querySelector("button")!.focus();
  } else if (intent.kind === "chat") {
    show("새 채팅", caption(intent.workspace));
    void run("에이전트를 불러오는 중…", () => agents(intent.workspace.workspaceId));
  } else {
    void run("작업 공간을 불러오는 중…", () => worktree(intent));
  }
}

export const creationCss = `
.creation-dialog{width:min(398px,calc(100vw - 20px));max-width:none;max-height:calc(100vh - 20px);overflow:auto;margin:auto;padding:14px;border:1px solid var(--line);color:var(--fg);background:var(--orca-popover,var(--bg));border-radius:12px;box-shadow:0 8px 36px #0002;word-break:keep-all;overflow-wrap:anywhere}
.creation-dialog::backdrop{background:rgb(0 0 0/.25)}
.creation-dialog header,.creation-actions,.creation-kinds,.creation-kinds label{display:flex;align-items:center;gap:8px}
.creation-dialog header{justify-content:space-between;font-size:14px}
.creation-dialog .creation-target:not(:empty),.creation-dialog small,.creation-dialog p,.creation-direct,.creation-status,.creation-error{font-size:12px;color:var(--muted);line-height:1.5}
.creation-target:not(:empty){margin-top:3px}
.creation-body,.creation-projects,.creation-agents{display:flex;flex-direction:column;gap:4px}
.creation-body:not(:empty),.creation-error:not(:empty),.creation-status:not(:empty){margin-top:12px}
.creation-body[inert]{opacity:.62}
.creation-dialog .creation-error{color:var(--danger)}
.creation-dialog :is(.creation-projects,.creation-agents) button{justify-content:flex-start;gap:9px;min-height:32px;padding-inline:8px}
.creation-dialog .creation-direct{align-self:flex-start}
.creation-agents small{margin-left:auto}
.creation-agents>button>svg{width:16px;height:16px}
.creation-dialog input:not([type=radio]){width:100%;min-width:0;height:32px;padding:5px 9px;border:1px solid var(--line);border-radius:7px;background:var(--bg)}
.creation-dialog input:focus-visible{outline:1px solid var(--accent);outline-offset:1px}
.creation-field{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px;margin-bottom:6px}
.creation-field input:last-child{grid-column:1/-1}
.creation-field label{grid-column:1/-1;font-size:12px;font-weight:500}
.creation-dialog .creation-browse{width:32px;border:1px solid var(--line);color:var(--muted)}
.creation-kinds{flex-wrap:wrap;gap:16px;margin:0 0 8px}
.creation-kinds label{gap:5px;cursor:pointer}
.creation-kinds input[type=radio]{appearance:auto;margin:0;accent-color:var(--accent)}
.creation-kinds label:has(:disabled){opacity:.5;cursor:default}
.creation-actions{margin-top:6px;justify-content:flex-end;flex-wrap:wrap}
.creation-dialog .creation-done{float:right;margin-top:10px}
.creation-dialog :is(.creation-submit,.creation-done){padding:6px 14px;background:var(--accent);color:var(--orca-primary-foreground,var(--bg));font-weight:500}
.creation-dialog :is(.creation-submit,.creation-done):enabled:hover{color:var(--orca-primary-foreground,var(--bg));background:color-mix(in srgb,var(--accent) 90%,var(--bg))}
`;
