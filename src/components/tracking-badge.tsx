import { Badge } from "@/components/ui/badge";
import type { DayBoard } from "@/lib/board";

/** Says so when a flight should have shown up by now and has not. */
export function TrackingBadge({
  tracking,
}: {
  tracking: DayBoard["movements"][number]["tracking"];
}) {
  if (tracking === "overdue") {
    return (
      <Badge
        className="bg-amber-300 text-[#10211c]"
        title="Past its usual delay and not on the live board. It may still move at any time."
      >
        late · not seen
      </Badge>
    );
  }
  if (tracking === "unconfirmed") {
    return (
      <Badge
        variant="outline"
        className="border-amber-300/50 text-amber-100"
        title="The live board is unavailable, so we cannot tell whether this has flown."
      >
        unconfirmed
      </Badge>
    );
  }
  if (tracking === "no-record") {
    return (
      <Badge
        variant="outline"
        className="border-white/15 text-[#d7d2c4]"
        title="Never appeared on the live board. Possibly cancelled."
      >
        no record
      </Badge>
    );
  }
  return null;
}
