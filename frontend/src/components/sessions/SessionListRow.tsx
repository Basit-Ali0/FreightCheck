import { useNavigate } from "react-router-dom";
import type { SessionSummary, SessionStatus } from "@/types";
import { formatAbsolute, formatRelative } from "@/lib/time";

function StatusIndicator({ status }: { status: SessionStatus }) {
  let circleClass = "w-2 h-2 rounded-full border border-on-surface";
  let labelClass = "font-label-md text-label-md uppercase";
  let label = status.toUpperCase();

  switch (status) {
    case "failed":
      circleClass = "w-2 h-2 rounded-full bg-nothing-red";
      labelClass = "font-label-md text-label-md uppercase text-nothing-red";
      break;
    case "complete":
      circleClass = "w-2 h-2 rounded-full bg-on-surface";
      labelClass = "font-label-md text-label-md uppercase text-on-surface-variant";
      break;
    case "awaiting_review":
      circleClass = "w-2 h-2 rounded-full bg-yellow-500";
      labelClass = "font-label-md text-label-md uppercase text-yellow-500";
      label = "REVIEW";
      break;
    case "processing":
    default:
      // default empty circle
      break;
  }

  return (
    <div className="flex items-center gap-2">
      <div className={circleClass}></div>
      <span className={labelClass}>{label}</span>
    </div>
  );
}

/** Severity pill for findings column. */
function FindingPill({ label, count }: { label: string; count: number | null }) {
  if (count === null) return null;
  const colorMap: Record<string, string> = {
    C: count > 0 ? "bg-nothing-red/15 text-nothing-red border-nothing-red/30" : "bg-surface-elevation text-on-surface-variant border-border-muted",
    W: count > 0 ? "bg-yellow-500/15 text-yellow-600 border-yellow-500/30" : "bg-surface-elevation text-on-surface-variant border-border-muted",
    I: count > 0 ? "bg-blue-500/15 text-blue-600 border-blue-500/30" : "bg-surface-elevation text-on-surface-variant border-border-muted",
  };
  const cls = colorMap[label] ?? "bg-surface-elevation text-on-surface-variant border-border-muted";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-code-sm text-[10px] font-bold uppercase tracking-wider ${cls}`}>
      {label} {count}
    </span>
  );
}

function truncateId(id: string): string {
  if (id.length <= 14) return id;
  return `${id.slice(0, 8)}...`;
}

export function SessionListRow(props: { row: SessionSummary; nowMs?: number }) {
  const { row, nowMs } = props;
  const navigate = useNavigate();
  const abs = formatAbsolute(row.created_at);
  const rel = formatRelative(row.created_at, nowMs ?? Date.now());

  const isComplete = row.status === "complete" || row.status === "awaiting_review";

  return (
    <tr
      className="hover:bg-surface-container-low transition-colors group cursor-pointer"
      onClick={() => navigate(`/sessions/${encodeURIComponent(row.session_id)}`)}
    >
      <td className="py-4 px-widget-padding font-code-sm text-code-sm text-on-surface" title={row.session_id}>
        {truncateId(row.session_id)}
      </td>
      <td className="py-4 px-widget-padding font-code-sm text-code-sm text-on-surface-variant" title={abs}>
        {rel}
      </td>
      <td className="py-4 px-widget-padding text-on-surface">
        <StatusIndicator status={row.status} />
      </td>
      <td className="py-4 px-widget-padding">
        {isComplete ? (
          <div className="flex items-center gap-1.5 flex-wrap">
            <FindingPill label="C" count={row.critical_count} />
            <FindingPill label="W" count={row.warning_count} />
            <FindingPill label="I" count={row.info_count} />
          </div>
        ) : (
          <span className="font-code-sm text-code-sm text-on-surface-variant">—</span>
        )}
      </td>
      <td className="py-4 px-widget-padding font-code-sm text-code-sm text-on-surface-variant">
        {row.needs_human_review ? (
          <span className="material-symbols-outlined text-yellow-500 text-base" style={{ fontVariationSettings: "'FILL' 1" }} title="Needs human review">
            warning
          </span>
        ) : null}
      </td>
      <td className="py-4 px-widget-padding font-code-sm text-code-sm text-on-surface-variant">
        {row.iteration_count} ITERATIONS
      </td>
      <td className="py-4 px-widget-padding text-right">
        <button className="font-label-md text-label-md uppercase text-on-surface border border-on-surface px-3 py-1 rounded-full group-hover:bg-on-surface group-hover:text-background transition-colors">
          VIEW
        </button>
      </td>
    </tr>
  );
}
