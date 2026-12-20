import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/api/client";
import * as sessionsApi from "@/api/sessions";
import { useStreamSession } from "@/hooks/useStreamSession";
import type { AuditSession, TrajectoryResponse } from "@/types";

const baseSession = (over: Partial<AuditSession>): AuditSession => ({
  session_id: "sid",
  status: "processing",
  created_at: new Date().toISOString(),
  completed_at: null,
  error_message: null,
  extracted_fields: {},
  extraction_confidence: {},
  exceptions: [],
  report: null,
  tool_calls: [],
  planner_decisions: [],
  iteration_count: 0,
  needs_human_review: false,
  review_reasons: [],
  tokens_used: 0,
  elapsed_ms: 0,
  ...over,
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;

  constructor(public readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  close() {
    this.closed = true;
  }

  emitTrajectory(payload: TrajectoryResponse) {
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(payload) }));
  }
}

describe("useStreamSession", () => {
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.restoreAllMocks();
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.EventSource = originalEventSource;
  });

  it("returns idle state without a sessionId", async () => {
    const { result } = renderHook(() => useStreamSession(undefined));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.session).toBeNull();
    expect(result.current.trajectory).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("loads a terminal session and builds trajectory without opening SSE", async () => {
    const session = baseSession({
      status: "complete",
      iteration_count: 2,
      tool_calls: [{ tool_call_id: "t1" } as never],
      planner_decisions: [{ terminate: true } as never],
      tokens_used: 42,
      elapsed_ms: 123,
    });
    vi.spyOn(sessionsApi, "getSession").mockResolvedValue(session);

    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.session?.status).toBe("complete");
    expect(result.current.trajectory).toEqual({
      session_id: "sid",
      status: "complete",
      iteration_count: 2,
      planner_decisions: session.planner_decisions,
      tool_calls: session.tool_calls,
      tokens_used: 42,
      elapsed_ms: 123,
    });
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("streams events in order and refetches the session when terminal", async () => {
    const processing = baseSession({ status: "processing" });
    const complete = baseSession({ status: "complete", iteration_count: 2 });
    const getSession = vi
      .spyOn(sessionsApi, "getSession")
      .mockResolvedValueOnce(processing)
      .mockResolvedValueOnce(complete);

    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const es = FakeEventSource.instances[0];
    expect(es.url).toContain("/sessions/sid/stream");

    const first: TrajectoryResponse = {
      session_id: "sid",
      status: "processing",
      iteration_count: 1,
      planner_decisions: [],
      tool_calls: [],
      tokens_used: 10,
      elapsed_ms: 20,
    };
    const second: TrajectoryResponse = {
      ...first,
      status: "complete",
      iteration_count: 2,
      tokens_used: 30,
      elapsed_ms: 40,
    };

    act(() => {
      es.emitTrajectory(first);
      es.emitTrajectory(second);
    });

    await waitFor(() => expect(result.current.session?.status).toBe("complete"));
    expect(result.current.trajectory?.status).toBe("complete");
    expect(es.closed).toBe(true);
    expect(getSession).toHaveBeenCalledTimes(2);
  });

  it("ignores malformed SSE events", async () => {
    vi.spyOn(sessionsApi, "getSession").mockResolvedValue(
      baseSession({ status: "processing" }),
    );
    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    act(() => {
      FakeEventSource.instances[0].onmessage?.(new MessageEvent("message", { data: "not-json" }));
    });
    expect(result.current.error).toBeNull();
    expect(result.current.trajectory).toBeNull();
  });

  it("surfaces SSE connection errors", async () => {
    vi.spyOn(sessionsApi, "getSession").mockResolvedValue(
      baseSession({ status: "processing" }),
    );
    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const es = FakeEventSource.instances[0];
    act(() => {
      es.onerror?.(new Event("error"));
    });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.code).toBe("SSEError");
    expect(result.current.loading).toBe(false);
    expect(es.closed).toBe(true);
  });

  it("sets notFound for a 404 response", async () => {
    vi.spyOn(sessionsApi, "getSession").mockRejectedValue(
      new ApiError("missing", 404, "SessionNotFoundError", "missing"),
    );
    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.notFound).toBe(true);
    expect(result.current.error).toBeNull();
  });

  it("maps non-404 initial failures to ApiError", async () => {
    vi.spyOn(sessionsApi, "getSession").mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.error?.detail).toBe("offline");
    expect(result.current.loading).toBe(false);
  });

  it("resolves an awaiting_review session and refreshes it", async () => {
    const awaiting = baseSession({ status: "awaiting_review" });
    const complete = baseSession({ status: "complete" });
    const getSession = vi
      .spyOn(sessionsApi, "getSession")
      .mockResolvedValueOnce(awaiting)
      .mockResolvedValueOnce(awaiting)
      .mockResolvedValueOnce(complete);
    const resolveReview = vi.spyOn(sessionsApi, "resolveReview").mockResolvedValue();

    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.resolve();
    });
    await waitFor(() => expect(result.current.session?.status).toBe("complete"));
    expect(result.current.resolved).toBe(true);
    expect(resolveReview).toHaveBeenCalledWith("sid");
    expect(getSession).toHaveBeenCalledTimes(3);
  });

  it("does not call resolveReview when not awaiting_review", async () => {
    vi.spyOn(sessionsApi, "getSession").mockResolvedValue(
      baseSession({ status: "complete" }),
    );
    const resolveReview = vi.spyOn(sessionsApi, "resolveReview").mockResolvedValue();

    const { result } = renderHook(() => useStreamSession("sid"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => {
      result.current.resolve();
    });
    await waitFor(() => expect(result.current.resolved).toBe(true));
    expect(resolveReview).not.toHaveBeenCalled();
  });
});
