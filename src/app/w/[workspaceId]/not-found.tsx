import { FileQuestion } from "lucide-react";
import { Card, Empty } from "@/components/ui";

export default function NotFound() {
  return <Card><Empty icon={FileQuestion} title="Not found" hint="It may have been deleted, or you don't have access to it." /></Card>;
}
