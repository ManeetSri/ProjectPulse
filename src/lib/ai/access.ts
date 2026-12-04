/** Whether to offer an AI feature. The service and database check again on every request. Pure. */
import { can, canp, isWritable, type Viewer } from "../permissions";
import { featureOf, type FeatureKey } from "./features";

export function mayUse(v: Viewer, feature: FeatureKey, projectId?: string): boolean {
  const f = featureOf(feature);
  if (f.scope === "new_workspace") return true;
  if (!can(v, "ai.use") || !isWritable(v)) return false;
  if (f.scope === "workspace") return f.needs.every((p) => can(v, p));
  const on = (id: string) => f.needs.every((p) => canp(v, id, p));
  return projectId ? on(projectId) : v.projects.some((p) => on(p.id));
}
