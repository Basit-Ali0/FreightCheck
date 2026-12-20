import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, toPollApiError } from "@/api/client";
import { getSession, getStreamUrl } from "@/api/sessions";
import type { AuditSession, TrajectoryResponse } from "@/types";

export function useStreamSession(
  sessionId: string | undefined,
): {
  session: AuditSession | null;
  trajectory: TrajectoryResponse | null;
  error: ApiError | null;
  loading: boolean;
  notFound: boolean;
  resolve: () => void;
  resolved: boolean;
} {
  const [session, setSession] = useState<AuditSession | null>(null);
  const [trajectory, setTrajectory] = useState<TrajectoryResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [resolved, setResolved] = useState(false);
  const eventSourceRef = useRef<EventSource | null>(null);

  const resolve = useCallback(() => {
    if (!sessionId) return;
    setResolved(true);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) {
      setSession(null);
      setTrajectory(null);
      setError(null);
      setNotFound(false);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setNotFound(false);

    (async () => {
      try {
        const initial = await getSession(sessionId);
        if (cancelled) return;
        setSession(initial);
        setLoading(false);

        if (initial.status !== "processing") {
          try {
            const t = await getSession(sessionId);
            if (!cancelled) {
              setTrajectory({
                session_id: t.session_id,
                status: t.status,
                iteration_count: t.iteration_count,
                planner_decisions: t.planner_decisions,
                tool_calls: t.tool_calls,
                tokens_used: t.tokens_used,
                elapsed_ms: t.elapsed_ms,
              });
            }
          } catch {
            /* optional */
          }
          setLoading(false);
          return;
        }

        const url = getStreamUrl(sessionId);
        const es = new EventSource(url);
        eventSourceRef.current = es;

        es.onmessage = (event) => {
          if (cancelled) return;
          try {
            const data = JSON.parse(event.data) as TrajectoryResponse;
            setTrajectory(data);

            if (data.status !== "processing") {
              es.close();
              eventSourceRef.current = null;
              void getSession(sessionId).then((full) => {
                if (!cancelled) setSession(full);
              });
            }
          } catch {
            /* skip malformed events */
          }
        };

        es.onerror = () => {
          if (cancelled) return;
          es.close();
          eventSourceRef.current = null;
          setError(new ApiError("SSE connection failed.", 0, "SSEError", "Connection lost."));
          setLoading(false);
        };
      } catch (e) {
        if (!cancelled) {
          if (e instanceof ApiError && e.status === 404) {
            setNotFound(true);
            setError(null);
          } else {
            setError(toPollApiError(e));
          }
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };
  }, [sessionId]);

  useEffect(() => {
    const sessionStatus = session?.status;
    if (!resolved || !sessionId || !sessionStatus) return;
    if (sessionStatus !== "awaiting_review") return;

    let cancelled = false;

    (async () => {
      try {
        const { resolveReview } = await import("@/api/sessions");
        await resolveReview(sessionId);
        if (cancelled) return;
        const updated = await getSession(sessionId);
        if (!cancelled) setSession(updated);
      } catch (e) {
        if (!cancelled) setError(toPollApiError(e));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resolved, sessionId, session?.status]);

  return { session, trajectory, error, loading, notFound, resolve, resolved };
}