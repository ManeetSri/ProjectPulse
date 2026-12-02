export default function Loading() {
  return (
    <div className="animate-pulse space-y-4" role="status" aria-label="Loading">
      <div className="h-7 w-56 rounded bg-surface-2" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-xl bg-surface-2" />)}</div>
      <div className="h-64 rounded-xl bg-surface-2" />
    </div>
  );
}
