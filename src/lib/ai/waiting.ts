import type { FeatureKey } from "./features";

/** What is being asked for while a person waits. The provider reports no progress, so none is shown. */
export const AI_WAITING: Record<FeatureKey, string> = {
  workspace_plan: "Preparing a workspace plan…",
  project_proposal: "Preparing project structure…",
  requirements_draft: "Understanding your requirements…",
  requirement_refine: "Improving the requirement…",
  requirements_review: "Checking the requirements…",
  breakdown: "Generating user stories and tasks…",
  sprint_plan: "Preparing your sprint plan…",
  bug_draft: "Structuring the bug report…",
  bug_analysis: "Analysing the bug report…",
  test_cases: "Creating suggested test cases…",
  coverage_gaps: "Looking for gaps in test coverage…",
  report: "Writing the report…",
  progress: "Summarising progress…",
  task_help: "Reading the work item…",
  request_improve: "Improving the wording of your request…",
  ask: "Looking through the project…",
};
