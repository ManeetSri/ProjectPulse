"use client";
import clsx from "clsx";
import { Settings, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { mayUse } from "@/lib/ai/access";
import { featureOf, type FeatureKey } from "@/lib/ai/features";
import { can } from "@/lib/permissions";
import { AssistPanel } from "../ai/assist";
import { buttonClass, Card, Empty } from "../ui";
import { useLookups } from "../workspace-context";

/** Features that start from here. The others start from the record they are about. */
const MENU: [FeatureKey, string][] = [
  ["ask", "A question about a project, answered from its records"],
  ["progress", "Where a project stands, in plain language"],
  ["request_improve", "Word a request clearly before sending it"],
  ["bug_draft", "Turn a description of a problem into a bug report"],
  ["requirements_draft", "Requirements and user stories from an idea"],
  ["requirements_review", "Duplicates, gaps and dependencies"],
  ["breakdown", "Large goals, stories and tasks from a need"],
  ["sprint_plan", "A goal and a selection of unplanned work"],
  ["test_cases", "Positive, negative, edge and regression cases"],
  ["coverage_gaps", "What has no test yet"],
  ["report", "Status, sprint, release, risk and other documents"],
  ["project_proposal", "A new project from a product idea"],
];

export function Assistant({ projectId }: { projectId?: string }) {
  const { ws } = useLookups();
  const offered = MENU.filter(([k]) => mayUse(ws, k, featureOf(k).scope === "project" ? projectId : undefined));
  const [picked, setPicked] = useState<FeatureKey | null>(null);
  const current = picked && offered.some(([k]) => k === picked) ? picked : offered[0]?.[0];
  const manage = can(ws, "ai.manage");
  const settings = manage && <Link className={buttonClass("primary")} href={`/w/${ws.workspace.id}/settings?tab=ai`}><Settings size={14} aria-hidden />AI settings</Link>;
  if (!ws.ai.configured) return <Card><Empty icon={Sparkles} title="AI needs to be set up" hint={manage ? "No AI provider key is configured for this deployment. The settings page says what is missing." : "AI is not configured for this deployment yet. Everything else works as usual."} action={settings || undefined} /></Card>;
  if (!ws.ai.enabled) return <Card><Empty icon={Sparkles} title="AI is off for this workspace" hint={manage ? "Read how content is processed, then switch it on in the settings." : "A workspace owner or admin can switch it on."} action={settings || undefined} /></Card>;
  if (!current) return <Card><Empty icon={Sparkles} title="Nothing to offer yet" hint="AI help appears once you are on a project." /></Card>;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      {/* On a narrow screen a list this long would push the form out of sight. */}
      <label className="block text-xs font-medium lg:hidden">What do you need?
        <select className="control mt-1" value={current} onChange={(e) => setPicked(e.target.value as FeatureKey)}>{offered.map(([k]) => <option key={k} value={k}>{featureOf(k).title}</option>)}</select>
      </label>
      <Card title="What do you need?" flush className="hidden lg:block">
        <ul className="p-1.5">
          {offered.map(([k, hint]) => (
            <li key={k}>
              <button type="button" aria-pressed={k === current} onClick={() => setPicked(k)} className={clsx("btn block w-full rounded-md px-2.5 py-2 text-left", k === current ? "bg-selected" : "hover:bg-hover")}>
                <span className="block text-[13px] font-medium">{featureOf(k).title}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Card title={featureOf(current).title}>
        <AssistPanel key={current} feature={current} projectId={featureOf(current).scope === "project" && projectId && mayUse(ws, current, projectId) ? projectId : undefined} />
      </Card>
    </div>
  );
}
