"use client";
import { Button, Card } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <Card title="Something went wrong">
      <p className="text-sm text-muted">This page could not be loaded. {process.env.NODE_ENV === "development" ? error.message : "Please try again."}</p>
      <Button variant="primary" className="mt-4" onClick={reset}>Try again</Button>
    </Card>
  );
}
