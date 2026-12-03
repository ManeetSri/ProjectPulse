"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { pushConfigured, syncPush } from "@/lib/push";
import { useFeedback } from "./feedback";
import { useWorkspace } from "./workspace-context";

/** Connects the service worker to the open app: keeps the registration current and shows arriving messages. */
export function PushBridge() {
  const { userId } = useWorkspace();
  const { toast } = useFeedback();
  const router = useRouter();
  useEffect(() => { if (pushConfigured) void syncPush(userId).catch(() => {}); }, [userId]);
  useEffect(() => {
    if (!pushConfigured || !("serviceWorker" in navigator)) return;
    const arrived = (event: MessageEvent) => {
      if (event.data?.type !== "pp-push") return;
      toast([event.data.title, event.data.body].filter(Boolean).join(": "));
      router.refresh();
    };
    navigator.serviceWorker.addEventListener("message", arrived);
    return () => navigator.serviceWorker.removeEventListener("message", arrived);
  }, [toast, router]);
  return null;
}
