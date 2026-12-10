import { initials } from "@/lib/format";

export function WorkspaceLogo({ workspace, size = 28 }: { workspace: { id: string; name: string; logo_path: string }; size?: number }) {
  if (!workspace.logo_path) {
    return (
      <span aria-hidden className="flex shrink-0 items-center justify-center rounded-md border border-accent-line bg-accent-soft font-semibold text-accent-text" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.4)) }}>
        {initials(workspace.name.replace(/\[.*?\]/g, ""))}
      </span>
    );
  }
  // A plain <img>: the source is a permission-checked redirect to a short-lived link.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" src={`/api/workspaces/${workspace.id}/logo?v=${encodeURIComponent(workspace.logo_path.split("/").pop() ?? "")}`} width={size} height={size} className="shrink-0 rounded-md object-cover" style={{ width: size, height: size }} />;
}
