import { initials } from "@/lib/format";

export function WorkspaceLogo({ workspace, size = 28 }: { workspace: { id: string; name: string; logo_path: string }; size?: number }) {
  if (!workspace.logo_path) {
    return (
      <span aria-hidden className="flex shrink-0 items-center justify-center rounded-lg bg-accent font-bold text-white" style={{ width: size, height: size, fontSize: size * 0.38 }}>
        {initials(workspace.name.replace(/\[.*?\]/g, ""))}
      </span>
    );
  }
  // A plain <img>: the source is a permission-checked redirect to a short-lived link.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" src={`/api/workspaces/${workspace.id}/logo?v=${encodeURIComponent(workspace.logo_path.split("/").pop() ?? "")}`} width={size} height={size} className="shrink-0 rounded-lg object-cover" style={{ width: size, height: size }} />;
}
