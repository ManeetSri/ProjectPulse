import { ProjectPulseLoader } from "@/components/loader";

/** Shown while a workspace is first opened. Moving between its pages keeps the layout and uses the pages' own placeholders. */
export default function Loading() {
  return <ProjectPulseLoader variant="fullscreen" message="Getting your workspace ready…" />;
}
