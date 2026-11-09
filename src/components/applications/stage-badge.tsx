import { cn } from "@/lib/utils";
import {
  STAGE_LABELS,
  RATING_LABELS,
  type PipelineStage,
  type Priority,
  type HiringDecision,
} from "@/types/prisma-json";

/** Stage → Tailwind classes, per spec/ui.md "Design System". */
export const STAGE_BADGE_CLASSES: Record<PipelineStage, string> = {
  NEW: "bg-slate-100 text-slate-800 border-slate-200",
  SCREENING_SENT: "bg-blue-100 text-blue-800 border-blue-200",
  FORM_FILLED: "bg-indigo-100 text-indigo-800 border-indigo-200",
  ON_HOLD: "bg-yellow-100 text-yellow-800 border-yellow-200",
  SHORTLISTED: "bg-purple-100 text-purple-800 border-purple-200",
  INTERVIEW_SCHEDULED: "bg-orange-100 text-orange-800 border-orange-200",
  FEEDBACK_COMPLETED: "bg-teal-100 text-teal-800 border-teal-200",
  HIRED: "bg-green-100 text-green-800 border-green-200",
  REJECTED: "bg-red-100 text-red-800 border-red-200",
};

const BASE = "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium";

function isStage(value: string): value is PipelineStage {
  return value in STAGE_LABELS;
}

export default function StageBadge({ stage, className }: { stage: string; className?: string }) {
  const known = isStage(stage);
  return (
    <span
      className={cn(
        BASE,
        known ? STAGE_BADGE_CLASSES[stage] : "bg-gray-100 text-gray-800 border-gray-200",
        className,
      )}
    >
      {known ? STAGE_LABELS[stage] : stage.replace(/_/g, " ")}
    </span>
  );
}

const PRIORITY_CLASSES: Record<Priority, string> = {
  HIGH: "border-red-500 text-red-700",
  MEDIUM: "border-amber-500 text-amber-700",
  LOW: "border-gray-400 text-gray-600",
};

export function PriorityBadge({ priority, className }: { priority: string | null | undefined; className?: string }) {
  if (!priority || !(priority in PRIORITY_CLASSES)) return null;
  const p = priority as Priority;
  return (
    <span className={cn(BASE, "bg-transparent", PRIORITY_CLASSES[p], className)}>
      {p.charAt(0) + p.slice(1).toLowerCase()}
    </span>
  );
}

const DECISION_CLASSES: Record<HiringDecision, string> = {
  HIRE: "bg-green-100 text-green-800 border-green-200",
  REJECT: "bg-red-100 text-red-800 border-red-200",
  HOLD: "bg-yellow-100 text-yellow-800 border-yellow-200",
  PENDING: "bg-gray-100 text-gray-700 border-gray-200",
};

export function DecisionBadge({ decision, className }: { decision: string; className?: string }) {
  const known = decision in DECISION_CLASSES;
  const d = (known ? decision : "PENDING") as HiringDecision;
  return (
    <span className={cn(BASE, DECISION_CLASSES[d], className)}>
      {d.charAt(0) + d.slice(1).toLowerCase()}
    </span>
  );
}

const RATING_CLASSES: Record<1 | 2 | 3 | 4, string> = {
  1: "bg-red-100 text-red-800 border-red-200",
  2: "bg-orange-100 text-orange-800 border-orange-200",
  3: "bg-lime-100 text-lime-800 border-lime-200",
  4: "bg-green-100 text-green-800 border-green-200",
};

export function RatingBadge({ rating, className }: { rating: number; className?: string }) {
  const r = Math.min(4, Math.max(1, Math.round(rating))) as 1 | 2 | 3 | 4;
  return (
    <span className={cn(BASE, RATING_CLASSES[r], className)}>
      {r} · {RATING_LABELS[r]}
    </span>
  );
}

/** AI score badge: green ≥70, amber 40–69, red <40. */
export function ScoreBadge({ total, className }: { total: number; className?: string }) {
  const rounded = Math.round(total);
  const cls =
    rounded >= 70
      ? "bg-green-100 text-green-800 border-green-200"
      : rounded >= 40
        ? "bg-amber-100 text-amber-800 border-amber-200"
        : "bg-red-100 text-red-800 border-red-200";
  return <span className={cn(BASE, "font-semibold", cls, className)}>{rounded}</span>;
}
