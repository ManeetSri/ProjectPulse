import { RecordDrawer } from "@/components/record-drawer";

export default function Loading() {
  return (
    <RecordDrawer title="Loading task…">
      <div className="space-y-3" role="status">
      <span className="sr-only">Loading…</span><div className="skeleton h-6 w-2/3" /><div className="skeleton h-28" /><div className="skeleton h-40" /></div>
    </RecordDrawer>
  );
}
