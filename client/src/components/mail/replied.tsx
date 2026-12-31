import { Reply } from "lucide-react";
import { format } from "date-fns";

function repliedText(repliedAt: string, clockFormat: "12h" | "24h") {
  return `You replied on ${format(new Date(repliedAt), clockFormat === "24h" ? "d MMM yyyy 'at' HH:mm" : "d MMM yyyy 'at' h:mm a")}`;
}

/** A small arrow that marks mail the user has replied to. */
export function RepliedIcon({ repliedAt, clockFormat }: { repliedAt?: string; clockFormat: "12h" | "24h" }) {
  if (!repliedAt) return null;
  const text = repliedText(repliedAt, clockFormat);
  return (
    <span title={text} role="img" aria-label={text} className="inline-block align-[-2px] mr-1 flex-shrink-0" data-testid="icon-replied">
      <Reply className="h-3.5 w-3.5 text-[#0b57d0]" />
    </span>
  );
}

/** The same in words, for an open message. */
export function RepliedLine({ repliedAt, clockFormat }: { repliedAt?: string; clockFormat: "12h" | "24h" }) {
  if (!repliedAt) return null;
  return (
    <div className="flex items-center gap-1.5 text-xs text-[#0b57d0] mt-1" data-testid="text-replied">
      <Reply className="h-3.5 w-3.5 flex-shrink-0" />
      {repliedText(repliedAt, clockFormat)}
    </div>
  );
}
