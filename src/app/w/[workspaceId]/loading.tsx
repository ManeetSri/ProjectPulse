import { ProjectPulseLoader } from "@/components/loader";

/** For pages without a placeholder shaped like their content. */
export default function Loading() {
  return <ProjectPulseLoader variant="inline" className="min-h-[50vh]" />;
}
