"use client";

import { CloudSun } from "lucide-react";
import { ExpandableSection } from "@/components/ui/ExpandableSection";
import { ShadingCard } from "./ShadingCard";

/** The result page's section. Nothing is calculated until it is opened. */
export function ShadingSection({ checkId, defaultOpen = false }: { checkId: string; defaultOpen?: boolean }) {
  return (
    <ExpandableSection
      icon={CloudSun}
      title="Shade on Your Roof"
      summary="How much sunlight shadows take, and from what"
      tone="amber"
      defaultOpen={defaultOpen}
    >
      <ShadingCard checkId={checkId} />
    </ExpandableSection>
  );
}
