import type { Session } from "./protocol";
import { byPin, workspaceGroup } from "./session-actions";

type Worktree = {
  kind: "worktree";
  key: string;
  name: string;
  current: boolean;
  children: Session[];
};
type Project = {
  kind: "project";
  key: string;
  name: string;
  current: boolean;
  children: Worktree[];
};
export type SessionBranch = Project | Worktree;

export function sessionTree(
  sessions: readonly Session[],
  current: string | null,
  pins: Set<string>,
) {
  const projects = new Map<string, Project>();
  const worktrees = new Map<string, Worktree>();
  function worktreeFor(s: Session) {
    const key = workspaceGroup(s);
    const known = worktrees.get(key);
    if (known) return known;
    const projectKey = JSON.stringify([s.projectId || s.project || ""]);
    let project = projects.get(projectKey);
    if (!project) {
      project = {
        kind: "project",
        key: projectKey,
        name: s.project || "기타 프로젝트",
        current: s.id === current,
        children: [],
      };
      projects.set(projectKey, project);
    }
    const worktree: Worktree = {
      kind: "worktree",
      key,
      name: (s.workspace || "기타 작업 공간") + (s.disambiguator ? " · " + s.disambiguator : ""),
      current: s.id === current,
      children: [],
    };
    worktrees.set(key, worktree);
    project.children.push(worktree);
    return worktree;
  }

  const active = sessions.find((s) => s.id === current);
  if (active) worktreeFor(active);
  const recent = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const s of byPin(recent, pins)) worktreeFor(s).children.push(s);
  return [...projects.values()];
}
