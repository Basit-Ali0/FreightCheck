export function RunAuditButton(props: {
  ready: boolean;
  isUploading: boolean;
  isAuditing: boolean;
  onClick: () => void;
}) {
  const { ready, isUploading, isAuditing, onClick } = props;
  const busy = isUploading || isAuditing;
  const disabled = !ready || busy;

  let label = "RUN AUDIT";
  if (isUploading) label = "UPLOADING...";
  else if (isAuditing) label = "AUDITING...";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="button-run-audit w-full md:w-auto min-w-[320px] bg-nothing-red text-surface-elevation font-code-sm text-headline-sm uppercase py-6 px-12 rounded-full flex items-center justify-center gap-4 tracking-widest font-bold disabled:opacity-50 disabled:cursor-not-allowed disabled:bg-surface-elevation disabled:text-on-surface disabled:border-brutal"
    >
      {label}
      <span className="material-symbols-outlined" style={{ fontVariationSettings: "'FILL' 0" }}>arrow_forward</span>
    </button>
  );
}

export function allSlotsFilled(
  bol: File | null,
  invoice: File | null,
  packingList: File | null,
): boolean {
  return Boolean(bol && invoice && packingList);
}
