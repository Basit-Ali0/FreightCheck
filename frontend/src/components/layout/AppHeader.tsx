import { Link } from "react-router-dom";

export function AppHeader() {
  return (
    <nav className="bg-background text-primary w-full border-b border-border-muted flex justify-between items-center h-16 px-gutter sticky top-0 z-50">
      <div className="flex items-center gap-4">
        <Link to="/" className="font-headline-sm text-headline-sm font-bold tracking-tighter text-on-surface">
          FreightCheck
        </Link>
      </div>
      <div className="flex items-center gap-4">
        <Link to="/sessions" className="font-label-lg text-label-lg uppercase hover:text-nothing-red transition-colors transition-all duration-150 active:scale-95 text-on-surface-variant p-2">
          Sessions
        </Link>
      </div>
    </nav>
  );
}
