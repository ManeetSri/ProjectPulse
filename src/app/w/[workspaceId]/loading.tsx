export default function Loading() {
  return (
    <div className="space-y-4" role="status">
      <span className="sr-only">Loading…</span>
      <div className="skeleton h-7 w-56" />
      <div className="skeleton h-4 w-80 max-w-full" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-20" />)}</div>
      <div className="card divide-y divide-line">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="px-4 py-3"><div className="skeleton h-4" style={{ width: `${88 - i * 9}%` }} /></div>)}</div>
    </div>
  );
}
