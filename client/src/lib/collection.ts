import { useQuery } from "@tanstack/react-query";
import { format, isToday } from "date-fns";
import type { CollectionProblem } from "@shared/schema";

const NONE: CollectionProblem[] = [];

/** Accounts whose mail is not arriving. */
export function useCollectionProblems(): CollectionProblem[] {
  const query = useQuery<CollectionProblem[]>({
    queryKey: ["/api/accounts/problems"],
    refetchInterval: 60_000,
    // A phone stops the timer above while LocalMail is in the background.
    refetchOnWindowFocus: "always",
  });
  return query.data || NONE;
}

function formatWhen(iso: string, clockFormat: "12h" | "24h"): string {
  const date = new Date(iso);
  const time = clockFormat === "24h" ? "HH:mm" : "h:mm a";
  return format(date, isToday(date) ? `'at' ${time}` : `'on' MMM d 'at' ${time}`);
}

/** Why the account is not collecting, and since when, in full sentences. */
export function explainProblem(problem: CollectionProblem, clockFormat: "12h" | "24h" = "12h"): string {
  let why = problem.reason || "";
  if (problem.kind === "missed") {
    why = problem.checkingSince
      ? `A check that started ${formatWhen(problem.checkingSince, clockFormat)} has not finished.`
      : "Its scheduled checks have not run.";
  }
  if (!/[.!?]"?$/.test(why)) why += ".";
  const last = problem.lastFetched
    ? `Mail was last collected ${formatWhen(problem.lastFetched, clockFormat)}.`
    : "No mail has been collected yet.";
  return `${why} ${last}`;
}
