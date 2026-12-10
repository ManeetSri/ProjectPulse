/**
 * A project's pages, gathered into a few groups. Each page keeps its own `?tab=` address, so links
 * made before the grouping still open the same thing.
 */
import { canManageProject, canp, isClient, type Viewer } from "./permissions";

export type ProjectView = { key: string; label: string };

/** The board used to be a page of its own; its address now opens Tasks, which is the board. */
export const viewFor = (key: string) => (key === "board" ? "tasks" : key);
export type ProjectGroup = { label: string; views: ProjectView[] };

export type ProjectAbilities = { client: boolean; requirements: boolean; documents: boolean; tests: boolean; manages: boolean };

export function projectGroups({ client, requirements, documents, tests, manages }: ProjectAbilities): ProjectGroup[] {
  const view = (key: string, label: string, show = true): ProjectView[] => (show ? [{ key, label }] : []);
  const group = (label: string, ...views: ProjectView[][]): ProjectGroup => ({ label, views: views.flat() });
  const files = group("Files and docs", view("files", client ? "Shared files" : "Files"), view("requirements", "Requirements", requirements), view("documents", "Documents", documents));
  if (client) {
    return [
      group("Overview", view("overview", "Summary"), view("meetings", "Meetings")),
      group("Shared work", view("work", "Shared work")),
      group("Problems", view("bugs", "Problems")),
      files,
    ];
  }
  return [
    group("Overview", view("overview", "Summary"), view("meetings", "Meetings"), view("activity", "Activity")),
    group("Work", view("tasks", "Tasks"), view("backlog", "Planning"), view("sprints", "Sprints"), view("milestones", "Milestones")),
    group(tests ? "Bugs and tests" : "Bugs", view("bugs", "Bugs"), view("tests", "Test cases", tests)),
    files,
    group(manages ? "Team and settings" : "Team", view("members", "Team"), view("settings", "Settings", manages)),
  ];
}

/** The groups this person may open on one project. The page and the menu both ask here. */
export const projectGroupsFor = (viewer: Viewer, projectId: string): ProjectGroup[] =>
  projectGroups({
    client: isClient(viewer),
    manages: canManageProject(viewer, projectId) || canp(viewer, projectId, "project.manage_access") || canp(viewer, projectId, "project.delete"),
    requirements: canp(viewer, projectId, "requirement.view"),
    documents: canp(viewer, projectId, "document.view"),
    tests: canp(viewer, projectId, "test.view"),
  });
