import { useCallback, useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { listSessions } from "@/api/sessions";
import { useToast } from "@/components/Toast";
import { SessionListRow } from "@/components/sessions/SessionListRow";
import type { SessionSummary } from "@/types";

export function SessionsPage() {
  const { pushError } = useToast();
  const [rows, setRows] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listSessions();
      setRows(res.sessions);
    } catch (e) {
      const msg =
        e instanceof ApiError
          ? e.detail
          : e instanceof Error
            ? e.message
            : "Could not load sessions.";
      pushError(msg);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [pushError]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const nowMs = Date.now();

  return (
    <div className="w-full flex-1 flex flex-col items-center">
      <div className="w-full max-w-6xl bg-primary-container rounded-[24px] border border-on-surface/20 flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-widget-padding py-6 border-b border-border-muted flex flex-col md:flex-row justify-between items-start md:items-center bg-surface-elevation gap-4">
          <div>
            <h2 className="font-headline-lg text-headline-lg uppercase text-on-surface">AUDIT SESSIONS</h2>
            <p className="font-code-sm text-code-sm text-on-surface-variant mt-2 tracking-widest">DIRECTORY / LIVE FEED</p>
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => setRefreshKey((k) => k + 1)}
              className="px-4 py-2 border border-on-surface rounded-full font-label-md text-label-md uppercase text-on-surface hover:bg-on-surface hover:text-background transition-colors tracking-widest"
            >
              REFRESH
            </button>
          </div>
        </div>

        {/* Table Container */}
        <div className="w-full overflow-x-auto min-h-[400px]">
          {loading ? (
            <div className="p-8 font-code-sm text-on-surface-variant uppercase tracking-widest text-center">LOADING...</div>
          ) : rows.length === 0 ? (
            <div className="p-8 font-code-sm text-on-surface-variant uppercase tracking-widest text-center">NO SESSIONS YET. RUN AN AUDIT TO CREATE ONE.</div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[800px]">
              <thead className="bg-surface-elevation border-b border-border-muted">
                <tr>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase w-48 tracking-widest">Session ID</th>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase tracking-widest">Time</th>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase tracking-widest">Status</th>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase tracking-widest">Findings</th>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase tracking-widest">Review</th>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase tracking-widest">Activity</th>
                  <th className="py-4 px-widget-padding font-label-md text-label-md text-on-surface-variant uppercase text-right tracking-widest">Action</th>
                </tr>
              </thead>
              <tbody className="font-body-md text-body-md text-on-surface divide-y divide-border-muted">
                {rows.map((row) => (
                  <SessionListRow key={row.session_id} row={row} nowMs={nowMs} />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
