import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import type { DocSlot } from "@/state/uploadState";
import { validatePdf } from "@/state/uploadState";

const SLOT_CONFIG: Record<DocSlot, { num: string; icon: string; label: string }> = {
  bol: { num: "01", icon: "description", label: "BILL OF LADING" },
  invoice: { num: "02", icon: "receipt_long", label: "COMMERCIAL INVOICE" },
  packingList: { num: "03", icon: "inventory_2", label: "PACKING LIST" },
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UploadSlot(props: {
  slot: DocSlot;
  file: File | null;
  disabled: boolean;
  onFile: (slot: DocSlot, file: File | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const { slot, file, disabled, onFile } = props;
  const [localError, setLocalError] = useState<string | null>(null);

  const config = SLOT_CONFIG[slot];

  useEffect(() => {
    if (file) setLocalError(null);
  }, [file]);

  const onPick = useCallback(
    (list: FileList | null) => {
      const f = list?.[0] ?? null;
      setLocalError(null);
      if (f) {
        const err = validatePdf(f);
        if (err) {
          setLocalError(err);
          return;
        }
      }
      onFile(slot, f);
    },
    [onFile, slot],
  );

  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (disabled) return;
      onPick(e.dataTransfer.files);
    },
    [disabled, onPick],
  );

  const handleRemove = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onFile(slot, null);
    },
    [onFile, slot],
  );

  const handleReplace = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      inputRef.current?.click();
    },
    [],
  );

  return (
    <div className="flex flex-col w-full">
      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onClick={() => {
          if (!disabled && !file) inputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDrop={onDrop}
        className={`widget-drop-zone aspect-square rounded-[48px] bg-surface-elevation flex flex-col items-center justify-center p-8 cursor-pointer group relative overflow-hidden w-full ${
          file ? "border-2 border-nothing-red" : "border-brutal"
        } ${localError ? "border-2 border-nothing-red" : ""} ${
          disabled ? "opacity-50 cursor-not-allowed" : ""
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          disabled={disabled}
          onChange={(e) => onPick(e.target.files)}
        />

        <div className="absolute top-8 left-8 flex items-center gap-2">
          <span className="font-code-sm text-code-sm text-on-surface-variant group-hover:text-nothing-red transition-colors">
            {config.num}
          </span>
        </div>

        <div className="flex flex-col items-center gap-6">
          <span className="material-symbols-outlined text-[64px] text-on-surface group-hover:text-nothing-red transition-colors" style={{ fontVariationSettings: "'FILL' 0" }}>
            {file ? "check_circle" : config.icon}
          </span>
          <h2 className="font-label-lg text-label-lg text-on-surface uppercase text-center tracking-widest">{config.label}</h2>

          {file ? (
            <div className="flex flex-col items-center gap-2">
              <p className="font-code-sm text-code-sm text-nothing-red text-center truncate max-w-full">{file.name}</p>
              <p className="font-code-sm text-[10px] text-on-surface-variant uppercase tracking-wider">{formatFileSize(file.size)}</p>
              <div className="flex items-center gap-3 mt-2">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleReplace}
                  className="font-label-md text-[10px] uppercase tracking-widest text-on-surface border border-on-surface px-3 py-1 rounded-full hover:bg-on-surface hover:text-background transition-colors"
                >
                  Replace
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleRemove}
                  aria-label={`Remove ${config.label}`}
                  className="font-label-md text-[10px] uppercase tracking-widest text-nothing-red border border-nothing-red px-2 py-1 rounded-full hover:bg-nothing-red hover:text-white transition-colors"
                >
                  ×
                </button>
              </div>
            </div>
          ) : (
            <p className="font-code-sm text-code-sm text-on-surface-variant text-center opacity-50 group-hover:opacity-100 transition-opacity">DRAG & DROP OR CLICK TO BROWSE</p>
          )}
        </div>

        {!file && (
          <div className="absolute bottom-8 right-8 w-8 h-8 rounded-full border-brutal-muted flex items-center justify-center group-hover:border-nothing-red transition-colors">
            <span className="material-symbols-outlined text-sm text-on-surface-variant group-hover:text-nothing-red" style={{ fontVariationSettings: "'FILL' 0" }}>
              add
            </span>
          </div>
        )}
      </div>
      {localError ? (
        <p className="mt-4 text-xs font-code-sm text-nothing-red text-center uppercase tracking-wider">
          <span className="font-bold">Invalid file:</span> {localError}
        </p>
      ) : null}
    </div>
  );
}
