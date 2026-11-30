"use client";

import { useQuery } from "@tanstack/react-query";
import { getShadingReport } from "./api";

/** Its own query: working out a year of shadows takes a few seconds, and it
 *  must never hold up the rest of the result page. */
export function useShadingReport(checkId: string) {
  return useQuery({
    // Under ["check", checkId] so edits that refresh the check refresh this too.
    queryKey: ["check", checkId, "shading"],
    queryFn: () => getShadingReport(checkId),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
}
