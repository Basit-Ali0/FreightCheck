import { useEffect, useRef, useState } from "react";

import { ApiError, createPollTimeoutError, toPollApiError } from "@/api/client";
import { getSession, getTrajectory } from "@/api/sessions";
import type { AuditSession, SessionStatus, TrajectoryResponse } from "@/types";

const DEFAULT_POLL_MS = 2000;
const DEFAULT_TIMEOUT_MS = 60_000;

function isTerminal(status: SessionStatus): boolean {
  return status !== "processing";
}

/**
 * Polls `GET /sessions/:id/trajectory` every 2s while `enabled`.
 * Stops on first fetch error (no silent retry).
 */
export function usePollTrajectory(
  sessionId: string | undefined,
  options: { enabled: boolean; pollIntervalMs?: number },
): {
  trajectory: TrajectoryResponse | null;
  error: ApiError | null;
} {
  const [trajectory, setTrajectory] = useState<TrajectoryResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const pollMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;

  useEffect(() => {
    if (!sessionId || !options.enabled) {
      setTrajectory(null);
      setError(null);
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      return;
    }

    let cancelled = false;

    const tick = async () => {
      try {
        const t = await getTrajectory(sessionId);
        if (cancelled) return;
        setTrajectory(t);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(toPollApiError(e));
        if (intervalRef.current) {
          clearInterval(intervalRef.current);
          intervalRef.current = null;
        }
      }
    };

    void tick();
    intervalRef.current = setInterval(() => void tick(), pollMs);

    return () => {
      cancelled = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [sessionId, options.enabled, pollMs]);

  return { trajectory, error };
}

export type UsePollSessionOptions = {
  /** Defaults to 2000. Intended for tests only. */
  pollIntervalMs?: number;
  /** Defaults to 60_000. Intended for tests only. */
  overallTimeoutMs?: number;
  /** Increment to restart load + polling (e.g. after a user refresh). */
  refreshKey?: number;
};

export function usePollSession(
  sessionId: string | undefined,
  options: UsePollSessionOptions = {},
): {
  session: AuditSession | null;
  trajectory: TrajectoryResponse | null;
  error: ApiError | null;
  loading: boolean;
  notFound: boolean;
} {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
  const overallTimeoutMs = options.overallTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  const refreshKey = options.refreshKey ?? 0;

  const [session, setSession] = useState<AuditSession | null>(null);
  const [trajectory, setTrajectory] = useState<TrajectoryResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    const clearTimers = () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      inFlightRef.current = false;
    };

    if (!sessionId) {
      clearTimers();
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
    setTrajectory(null);

    const fetchTerminalSession = async () => {
      const full = await getSession(sessionId);
      if (cancelled) return;
      setSession(full);
      setLoading(false);
    };

    const stopPolling = () => {
      clearTimers();
    };

    const pollOnce = async () => {
      if (cancelled || inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        const nextTrajectory = await getTrajectory(sessionId);
        if (cancelled) return;
        setTrajectory(nextTrajectory);
        if (isTerminal(nextTrajectory.status)) {
          stopPolling();
          await fetchTerminalSession();
        }
      } catch (e) {
        if (!cancelled) {
          stopPolling();
          setError(toPollApiError(e));
          setLoading(false);
        }
      } finally {
        inFlightRef.current = false;
      }
    };

    (async () => {
      try {
        const initial = await getSession(sessionId);
        if (cancelled) return;
        setSession(initial);
        setLoading(false);

        if (isTerminal(initial.status)) {
          try {
            const finalTrajectory = await getTrajectory(sessionId);
            if (!cancelled) setTrajectory(finalTrajectory);
          } catch {
            /* optional */
          }
          return;
        }

        timeoutRef.current = setTimeout(() => {
          if (cancelled) return;
          stopPolling();
          setError(createPollTimeoutError(overallTimeoutMs));
        }, overallTimeoutMs);

        intervalRef.current = setInterval(() => void pollOnce(), pollIntervalMs);
        void pollOnce();
      } catch (e) {
        if (!cancelled) {
          if (e instanceof ApiError && e.status === 404) {
            setNotFound(true);
            setError(null);
          } else {
            setError(toPollApiError(e));
          }
          setLoading(false);
          stopPolling();
        }
      }
    })();

    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [sessionId, pollIntervalMs, overallTimeoutMs, refreshKey]);

  return { session, trajectory, error, loading, notFound };
}
