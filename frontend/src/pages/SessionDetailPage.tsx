import { useEffect } from "react";
import { useParams } from "react-router-dom";

import { useToast } from "@/components/Toast";
import { ErrorDisplay } from "@/components/session/ErrorDisplay";
import { ProcessingView } from "@/components/session/ProcessingView";
import { ReportView } from "@/components/session/ReportView";
import { useStreamSession } from "@/hooks/useStreamSession";

export function SessionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { pushError } = useToast();
  const { session, trajectory, error, loading, notFound, resolve, resolved } =
    useStreamSession(id);

  useEffect(() => {
    if (!error) return;
    pushError(error.detail);
  }, [error, pushError]);

  if (!id) {
    return (
      <ErrorDisplay
        variant="missing_session"
        message="No session id was provided in the URL."
      />
    );
  }

  if (notFound) {
    return <ErrorDisplay variant="not_found" />;
  }

  if (error && !session) {
    return <ErrorDisplay variant="session_load_failed" error={error} />;
  }

  if (loading && !session) {
    return (
      <div className="mx-auto max-w-xl py-16 text-center text-sm text-slate-600">
        Loading session…
      </div>
    );
  }

  if (!session) {
    return <ErrorDisplay variant="session_unavailable" />;
  }

  if (session.status === "failed") {
    return (
      <ErrorDisplay
        variant="failed_audit"
        message={session.error_message ?? "The audit ended with an error."}
        sessionId={session.session_id}
      />
    );
  }

  if (session.status === "processing") {
    return <ProcessingView session={session} trajectory={trajectory} />;
  }

  if (session.status === "awaiting_review") {
    return (
      <ReportView
        session={session}
        showReviewBanner
        onResolveReview={resolved ? undefined : resolve}
        resolvingReview={resolved}
      />
    );
  }

  return <ReportView session={session} />;
}
