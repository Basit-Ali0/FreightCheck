import type { AuditSession, TrajectoryResponse } from "@/types";

import { TrajectoryTimeline } from "@/components/session/TrajectoryTimeline";
import { formatElapsed } from "@/lib/time";

export function ProcessingView(props: {
  session: AuditSession;
  trajectory: TrajectoryResponse | null;
}) {
  const { session, trajectory } = props;
  const iter = trajectory?.iteration_count ?? session.iteration_count;
  const tokens = trajectory?.tokens_used ?? session.tokens_used;
  const elapsed = trajectory?.elapsed_ms ?? session.elapsed_ms;
  const planners = trajectory?.planner_decisions ?? session.planner_decisions;
  const tools = trajectory?.tool_calls ?? session.tool_calls;

  return (
    <div className="mx-auto max-w-5xl w-full">
      <div className="mb-8 border-b border-border-muted pb-8 flex flex-col gap-2">
        <p className="font-code-sm text-code-sm text-on-surface-variant tracking-widest uppercase">AUDIT IN PROGRESS</p>
        <div className="flex items-center gap-6">
          <div
            className="h-10 w-10 animate-spin rounded-full border-2 border-on-surface/20 border-t-nothing-red"
            aria-hidden
          />
          <h1 className="font-headline-lg text-[48px] md:text-[64px] leading-none uppercase tracking-tighter text-on-surface">
            Iteration {iter}
          </h1>
        </div>
      </div>

      <div className="mb-10 grid grid-cols-2 gap-4 md:grid-cols-3">
        <div className="rounded-[24px] border border-border-muted bg-surface-elevation px-6 py-6 flex flex-col justify-between h-32">
          <p className="font-label-md text-label-md uppercase tracking-widest text-on-surface-variant">ITERATION</p>
          <p className="font-headline-lg text-[48px] leading-none tracking-tighter text-on-surface">{iter}</p>
        </div>
        <div className="rounded-[24px] border border-border-muted bg-surface-elevation px-6 py-6 flex flex-col justify-between h-32">
          <p className="font-label-md text-label-md uppercase tracking-widest text-on-surface-variant">TOKENS</p>
          <p className="font-headline-lg text-[48px] leading-none tracking-tighter text-on-surface font-code-sm">{tokens.toLocaleString()}</p>
        </div>
        <div className="rounded-[24px] border border-border-muted bg-surface-elevation px-6 py-6 flex flex-col justify-between h-32">
          <p className="font-label-md text-label-md uppercase tracking-widest text-on-surface-variant">ELAPSED</p>
          <p className="font-headline-lg text-[48px] leading-none tracking-tighter text-on-surface font-code-sm">{formatElapsed(elapsed)}</p>
        </div>
      </div>

      <div className="border-t border-border-muted pt-8">
        <h2 className="font-label-lg text-label-lg uppercase tracking-widest text-on-surface mb-6">LIVE TRAJECTORY</h2>
        <TrajectoryTimeline plannerDecisions={planners} toolCalls={tools} mode="live" />
      </div>
    </div>
  );
}
