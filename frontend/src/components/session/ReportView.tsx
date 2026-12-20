import { useState } from "react";

import type {
  AuditSession,
  BoLFields,
  ExceptionRecord,
  ExceptionSeverity,
  ExtractionConfidence,
  InvoiceFields,
  LineItem,
  PackingListFields,
} from "@/types";

import {
  ConfidencePill,
  confidenceRowHighlightClass,
} from "@/components/session/ConfidencePill";
import { ExceptionCard } from "@/components/session/ExceptionCard";
import { ReviewBanner } from "@/components/session/ReviewBanner";
import { TrajectoryTimeline } from "@/components/session/TrajectoryTimeline";

type Tab = "findings" | "documents" | "trajectory";

const SEVERITY_ORDER: ExceptionSeverity[] = ["critical", "warning", "info"];

const SEVERITY_SECTION_TITLE: Record<ExceptionSeverity, string> = {
  critical: "CRITICAL FINDINGS",
  warning: "WARNINGS",
  info: "INFORMATIONAL",
};

function humanizeField(key: string): string {
  return key
    .split("_")
    .map((p) => (p.length ? p[0].toUpperCase() + p.slice(1) : p))
    .join(" ");
}

function formatScalar(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
    return String(v);
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return "—";
    if (typeof v[0] === "object") return `${v.length} items`;
    return v.join(", ");
  }
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function groupExceptionsBySeverity(exceptions: ExceptionRecord[]): Record<
  ExceptionSeverity,
  ExceptionRecord[]
> {
  const out: Record<ExceptionSeverity, ExceptionRecord[]> = {
    critical: [],
    warning: [],
    info: [],
  };
  for (const ex of exceptions) {
    out[ex.severity].push(ex);
  }
  return out;
}

function PassedValidationsSection({ count }: { count: number }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="border-t border-border-muted pt-8">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex items-center gap-3 w-full text-left group"
      >
        <span
          className="material-symbols-outlined text-on-surface-variant transition-transform"
          style={{
            fontVariationSettings: "'FILL' 0",
            transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
          }}
        >
          chevron_right
        </span>
        <h3 className="font-label-lg text-label-lg uppercase tracking-widest text-on-surface group-hover:text-nothing-red transition-colors">
          PASSED VALIDATIONS ({count})
        </h3>
      </button>
      {expanded ? (
        <div className="mt-4 ml-9 rounded-[16px] border border-border-muted bg-surface-elevation p-6">
          <p className="font-code-sm text-code-sm text-on-surface-variant uppercase tracking-widest">
            {count} field{count !== 1 ? "s" : ""} passed cross-document validation with no discrepancies detected.
          </p>
        </div>
      ) : null}
    </section>
  );
}

function LineItemsTable({ items }: { items: LineItem[] }) {
  if (items.length === 0) {
    return <p className="font-code-sm text-code-sm text-on-surface-variant uppercase">No line items.</p>;
  }
  return (
    <div className="mt-4 overflow-x-auto rounded-[12px] border border-border-muted bg-surface-elevation">
      <table className="w-full min-w-[480px] border-collapse text-left">
        <thead className="bg-surface-container-low font-label-md text-label-md uppercase text-on-surface-variant border-b border-border-muted">
          <tr>
            <th className="px-4 py-3">Description</th>
            <th className="px-4 py-3">Qty</th>
            <th className="px-4 py-3">Unit price</th>
            <th className="px-4 py-3">Net weight</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-muted font-body-md text-body-sm text-on-surface">
          {items.map((row, i) => (
            <tr key={i} className="hover:bg-surface-container-low transition-colors">
              <td className="px-4 py-3">{formatScalar(row.description)}</td>
              <td className="px-4 py-3 font-code-sm text-code-sm text-on-surface-variant">{formatScalar(row.quantity)}</td>
              <td className="px-4 py-3 font-code-sm text-code-sm text-on-surface-variant">{formatScalar(row.unit_price)}</td>
              <td className="px-4 py-3 font-code-sm text-code-sm text-on-surface-variant">{formatScalar(row.net_weight)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DocumentColumn(props: {
  title: string;
  fields: BoLFields | InvoiceFields | PackingListFields | undefined;
  confidence: Record<string, ExtractionConfidence> | undefined;
}) {
  const { title, fields, confidence } = props;
  if (!fields) {
    return (
      <div className="flex min-h-[120px] flex-col rounded-[24px] border border-border-muted bg-surface-elevation p-6 shadow-sm">
        <h3 className="font-label-lg text-label-lg uppercase text-on-surface tracking-widest">{title}</h3>
        <p className="mt-4 font-code-sm text-code-sm uppercase text-on-surface-variant">NO EXTRACTED FIELDS.</p>
      </div>
    );
  }

  const entries = Object.entries(fields).filter(([k]) => k !== "line_items") as [
    string,
    unknown,
  ][];

  const lineItems = "line_items" in fields ? fields.line_items : undefined;

  return (
    <div className="flex min-h-0 flex-col rounded-[24px] border border-border-muted bg-surface-elevation p-6 shadow-sm">
      <h3 className="font-label-lg text-label-lg uppercase text-on-surface tracking-widest mb-6">{title}</h3>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-border-muted font-label-md text-label-md uppercase text-on-surface-variant">
              <th className="py-2 pr-2">Field</th>
              <th className="py-2 pr-2">Value</th>
              <th className="py-2">Conf</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-muted font-body-sm text-on-surface">
            {entries.map(([key, val]) => {
              const ec = confidence?.[key];
              const hi = ec ? confidenceRowHighlightClass(ec.confidence) : "";
              return (
                <tr key={key} className={`hover:bg-surface-container-low transition-colors ${hi}`}>
                  <td className="py-3 pr-2 align-top uppercase tracking-wider font-code-sm text-[10px] text-on-surface-variant">{humanizeField(key)}</td>
                  <td className="py-3 pr-2 align-top font-code-sm text-code-sm">
                    {formatScalar(val)}
                  </td>
                  <td className="py-3 align-top">
                    {ec ? (
                      <ConfidencePill confidence={ec.confidence} rationale={ec.rationale} />
                    ) : (
                      <span className="font-code-sm text-on-surface-variant">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {lineItems && lineItems.length > 0 ? (
        <div className="mt-8">
          <p className="font-label-md text-label-md uppercase text-on-surface-variant tracking-widest">LINE ITEMS</p>
          <LineItemsTable items={lineItems} />
        </div>
      ) : null}
    </div>
  );
}

function DocumentsPanel({ session }: { session: AuditSession }) {
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
      <DocumentColumn
        title="BILL OF LADING"
        fields={session.extracted_fields.bol}
        confidence={session.extraction_confidence.bol}
      />
      <DocumentColumn
        title="COMMERCIAL INVOICE"
        fields={session.extracted_fields.invoice}
        confidence={session.extraction_confidence.invoice}
      />
      <DocumentColumn
        title="PACKING LIST"
        fields={session.extracted_fields.packing_list}
        confidence={session.extraction_confidence.packing_list}
      />
    </div>
  );
}

export function ReportView(props: {
  session: AuditSession;
  showReviewBanner?: boolean;
  onResolveReview?: () => void;
  resolvingReview?: boolean;
}) {
  const { session, showReviewBanner, onResolveReview, resolvingReview } = props;
  const [tab, setTab] = useState<Tab>("findings");
  const report = session.report;

  const stat = (label: string, value: number, borderClass: string, textClass: string) => (
    <div className={`rounded-[24px] border bg-surface-elevation px-6 py-6 flex flex-col justify-between h-32 ${borderClass}`}>
      <p className="font-label-md text-label-md uppercase tracking-widest text-on-surface-variant">{label}</p>
      <p className={`font-headline-lg text-[48px] md:text-[64px] leading-none tracking-tighter ${textClass}`}>{value}</p>
    </div>
  );

  const grouped = groupExceptionsBySeverity(session.exceptions);

  return (
    <div className="mx-auto max-w-6xl w-full flex flex-col">
      {showReviewBanner ? (
        <ReviewBanner
          reasons={session.review_reasons}
          onResolve={onResolveReview}
          resolving={resolvingReview}
        />
      ) : null}

      <div className="mb-8 border-b border-border-muted pb-8 flex flex-col gap-2">
        <p className="font-code-sm text-code-sm text-on-surface-variant tracking-widest uppercase">SESSION REPORT</p>
        <h1 className="font-headline-lg text-[64px] md:text-[80px] leading-none uppercase tracking-tighter text-on-surface">{session.session_id}</h1>
      </div>

      {report ? (
        <>
          <div className="mb-10 grid grid-cols-2 gap-4 md:grid-cols-4">
            {stat("CRITICAL", report.critical_count, "border-nothing-red", "text-nothing-red")}
            {stat("WARNING", report.warning_count, "border-yellow-500", "text-yellow-500")}
            {stat("INFO", report.info_count, "border-blue-500", "text-blue-500")}
            {stat("PASSED", report.passed_count, "border-on-surface", "text-on-surface")}
          </div>
          <div className="mb-10 p-6 border-l-2 border-nothing-red bg-surface-elevation">
            <p className="text-lg font-body-lg leading-relaxed text-on-surface">{report.summary}</p>
            <div className="mt-4 flex gap-6">
               {report.tokens_used != null && (
                 <div className="flex flex-col">
                   <span className="font-label-md text-label-md text-on-surface-variant uppercase">TOKENS</span>
                   <span className="font-code-sm font-bold mt-1 text-on-surface">{report.tokens_used.toLocaleString()}</span>
                 </div>
               )}
               {report.elapsed_ms != null && (
                 <div className="flex flex-col">
                   <span className="font-label-md text-label-md text-on-surface-variant uppercase">TIME</span>
                   <span className="font-code-sm font-bold mt-1 text-on-surface">{(report.elapsed_ms / 1000).toFixed(2)}s</span>
                 </div>
               )}
            </div>
          </div>
        </>
      ) : (
        <p className="mb-10 font-code-sm text-code-sm uppercase tracking-widest text-on-surface-variant">REPORT DATA UNAVAILABLE.</p>
      )}

      <div className="border-b border-border-muted mb-8">
        <nav className="-mb-px flex gap-8">
          {(
            [
              ["findings", "FINDINGS"],
              ["documents", "DOCUMENTS"],
              ["trajectory", "TRAJECTORY"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`border-b-2 py-4 font-label-lg text-label-lg uppercase tracking-widest transition-colors ${
                tab === id
                  ? "border-nothing-red text-nothing-red font-bold"
                  : "border-transparent text-on-surface-variant hover:text-on-surface hover:border-on-surface"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div>
        {tab === "findings" ? (
          <div className="space-y-12">
            {session.exceptions.length === 0 ? (
              <p className="font-code-sm text-code-sm uppercase tracking-widest text-on-surface-variant">NO OPEN FINDINGS RECORDED.</p>
            ) : (
              SEVERITY_ORDER.map((sev) => {
                const list = grouped[sev];
                if (list.length === 0) return null;
                return (
                  <section key={sev}>
                    <h3 className="mb-6 font-label-lg text-label-lg uppercase tracking-widest text-on-surface border-b border-border-muted pb-2">
                      {SEVERITY_SECTION_TITLE[sev]}
                    </h3>
                    <div className="space-y-4">
                      {list.map((ex) => (
                        <ExceptionCard key={ex.exception_id} exception={ex} />
                      ))}
                    </div>
                  </section>
                );
              })
            )}
            {report && report.passed_count > 0 ? (
              <PassedValidationsSection count={report.passed_count} />
            ) : null}
          </div>
        ) : null}

        {tab === "documents" ? <DocumentsPanel session={session} /> : null}

        {tab === "trajectory" ? (
          <TrajectoryTimeline
            plannerDecisions={session.planner_decisions}
            toolCalls={session.tool_calls}
            mode="static"
          />
        ) : null}
      </div>
    </div>
  );
}
