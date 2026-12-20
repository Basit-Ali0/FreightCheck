import { Link, useNavigate } from "react-router-dom";

import { RunAuditButton, allSlotsFilled } from "@/components/upload/RunAuditButton";
import { UploadSlot } from "@/components/upload/UploadSlot";
import { useToast } from "@/components/Toast";
import { useUploadState } from "@/state/uploadState";

export function UploadPage() {
  const navigate = useNavigate();
  const { pushError } = useToast();
  const bol = useUploadState((s) => s.bol);
  const invoice = useUploadState((s) => s.invoice);
  const packingList = useUploadState((s) => s.packingList);
  const isUploading = useUploadState((s) => s.isUploading);
  const isAuditing = useUploadState((s) => s.isAuditing);
  const error = useUploadState((s) => s.error);
  const setFile = useUploadState((s) => s.setFile);
  const submit = useUploadState((s) => s.submit);

  const ready = allSlotsFilled(bol, invoice, packingList);

  async function onRun() {
    try {
      const sessionId = await submit();
      navigate(`/sessions/${encodeURIComponent(sessionId)}`);
    } catch {
      const msg = useUploadState.getState().error ?? "Upload or audit failed.";
      pushError(msg);
    }
  }

  const busy = isUploading || isAuditing;

  return (
    <>
      <header className="text-center w-full max-w-4xl flex flex-col items-center gap-4 z-10 mb-8">
        <h1 className="font-headline-lg text-headline-lg text-on-surface uppercase tracking-tight">Audit Terminal</h1>
        <p className="font-code-sm text-code-sm text-on-surface-variant uppercase tracking-widest flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-nothing-red inline-block"></span>
          System Ready for Upload
        </p>
      </header>

      {error ? (
        <div className="mb-8 rounded-full border-brutal bg-surface-elevation px-8 py-4 text-sm font-code-sm tracking-widest uppercase text-nothing-red text-center">
          {error}
        </div>
      ) : null}

      <section className="w-full max-w-6xl grid grid-cols-1 md:grid-cols-3 gap-8 z-10">
        <UploadSlot slot="bol" file={bol} disabled={busy} onFile={setFile} />
        <UploadSlot slot="invoice" file={invoice} disabled={busy} onFile={setFile} />
        <UploadSlot slot="packingList" file={packingList} disabled={busy} onFile={setFile} />
      </section>

      <section className="w-full max-w-6xl flex flex-col items-center justify-center z-10 mt-16 gap-6">
        <RunAuditButton
          ready={ready}
          isUploading={isUploading}
          isAuditing={isAuditing}
          onClick={() => void onRun()}
        />
        <Link to="/sessions" className="font-label-lg text-label-lg uppercase tracking-widest hover:text-nothing-red transition-colors transition-all duration-150 text-on-surface-variant underline">
          View past sessions
        </Link>
      </section>
    </>
  );
}
