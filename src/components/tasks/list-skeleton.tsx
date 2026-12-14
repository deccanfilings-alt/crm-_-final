"use client";

// Grey placeholder rows while a task list loads (instead of "Loading…").

export function ListSkeleton({ rows = 6, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-1.5" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex h-12 items-center gap-3 rounded-lg border border-border/40 bg-card px-3">
          <div className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-muted" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3 animate-pulse rounded bg-muted" style={{ width: `${55 + ((i * 17) % 35)}%` }} />
            <div className="h-2.5 w-1/4 animate-pulse rounded bg-muted/70" />
          </div>
          <div className="h-3 w-14 animate-pulse rounded bg-muted/70" />
        </div>
      ))}
    </div>
  );
}

/** "Couldn't load" with a Try again button (instead of an empty list that looks like "nothing to do"). */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-center text-sm" role="alert">
      <p className="font-medium">Couldn&apos;t load {what}.</p>
      <p className="mt-1 text-muted-foreground">Check the internet connection, then try again.</p>
      <button type="button" onClick={onRetry} className="mt-3 rounded-md border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted">
        Try again
      </button>
    </div>
  );
}
