/** Placeholders shaped like the content that replaces them, so nothing jumps when it arrives. */
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="space-y-4" role="status"><span className="sr-only">Loading…</span>{children}</div>;
}
const Heading = () => <div className="flex items-end justify-between gap-4"><div className="space-y-2"><div className="skeleton h-6 w-40" /><div className="skeleton h-3.5 w-72 max-w-full" /></div><div className="skeleton h-8 w-28" /></div>;
const Controls = () => <><div className="flex gap-4 border-b border-line pb-2">{range(4).map((i) => <div key={i} className="skeleton h-4 w-16" />)}</div><div className="flex gap-2"><div className="skeleton h-8 w-56 max-w-full" /><div className="skeleton h-8 w-24" /></div></>;

const Rows = ({ count }: { count: number }) => (
  <div className="card divide-y divide-line overflow-hidden">
    <div className="h-8 bg-surface-2" />
    {range(count).map((i) => (
      <div key={i} className="flex h-11 items-center gap-4 px-3">
        <div className="skeleton hidden h-3 w-14 md:block" />
        <div className="skeleton h-3.5 flex-1" style={{ maxWidth: `${70 - (i % 4) * 9}%` }} />
        <div className="skeleton ml-auto h-4 w-20" />
        <div className="skeleton hidden h-4 w-24 lg:block" />
      </div>
    ))}
  </div>
);

export const TableSkeleton = () => <Frame><Heading /><Controls /><Rows count={8} /></Frame>;

export const BoardSkeleton = () => (
  <Frame>
    <Heading /><Controls />
    <div className="flex gap-2.5 overflow-hidden">
      {range(4).map((c) => (
        <div key={c} className="flex w-[17rem] shrink-0 flex-col gap-1.5 rounded-lg border border-line bg-surface-2 p-1.5 md:w-auto md:flex-1">
          <div className="skeleton h-5 w-24" />
          {range(3 - (c % 2)).map((i) => <div key={i} className="card space-y-2 p-2.5"><div className="skeleton h-3 w-20" /><div className="skeleton h-4" /><div className="skeleton h-3 w-2/3" /></div>)}
        </div>
      ))}
    </div>
  </Frame>
);

export const DashboardSkeleton = () => (
  <Frame>
    <div className="space-y-2"><div className="skeleton h-6 w-64 max-w-full" /><div className="skeleton h-3.5 w-48" /></div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{range(10).map((i) => <div key={i} className="card space-y-2 p-3"><div className="skeleton h-3 w-20" /><div className="skeleton h-6 w-12" /></div>)}</div>
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="xl:col-span-2"><Rows count={5} /></div>
      <div className="card space-y-3 p-4">{range(6).map((i) => <div key={i} className="skeleton h-4" style={{ width: `${95 - i * 11}%` }} />)}</div>
    </div>
  </Frame>
);
