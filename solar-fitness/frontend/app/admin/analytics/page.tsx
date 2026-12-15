import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/Primitives";
import { UserAnalyticsClient } from "./UserAnalyticsClient";

export const metadata: Metadata = {
  title: "User analytics",
  description: "Sign-ups, activity, and how far visitors get.",
};

export default function AdminUserAnalyticsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="User analytics" description="Who is using the app, and how far they get." />
      <UserAnalyticsClient />
    </div>
  );
}
