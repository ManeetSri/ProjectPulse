"use client";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { Button, Card, Empty } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  const denied = /permission denied|row-level security/i.test(error.message);
  return (
    <Card>
      <Empty icon={denied ? ShieldAlert : AlertTriangle} title={denied ? "You don't have permission to view this" : "Something went wrong"}
        hint={denied ? "Ask a workspace admin if you need access." : process.env.NODE_ENV === "development" ? error.message : "This page could not be loaded. Please try again."}
        action={<Button variant="primary" onClick={reset}>Try again</Button>} />
    </Card>
  );
}
