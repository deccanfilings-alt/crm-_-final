"use client";

// Task panel: the client the task is for. Search by name or phone; × unlinks.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Search, UserCheck, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface PickedClient {
  id: string;
  name: string | null;
  phone?: string | null;
}

interface Found extends PickedClient {
  email?: string | null;
  company?: string | null;
}

export function ClientPicker({
  client,
  linked,
  readOnly,
  onChange,
}: {
  /** The linked client's details, when known. */
  client: PickedClient | null;
  /** A client is linked (even if its details aren't loaded yet). */
  linked: boolean;
  readOnly: boolean;
  onChange: (c: PickedClient | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Found[]>([]);

  useEffect(() => {
    const q = query.trim();
    if (!q) return;
    const t = setTimeout(() => {
      fetch(`/api/contacts?search=${encodeURIComponent(q)}&limit=20`)
        .then((r) => (r.ok ? r.json() : { contacts: [] }))
        .then((d: { contacts?: Found[] }) => setResults(d.contacts ?? []))
        .catch(() => setResults([]));
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  if (linked)
    return (
      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        <UserCheck className="h-4 w-4 shrink-0 text-primary" />
        <Link href={`/contacts?search=${encodeURIComponent(client?.name ?? client?.phone ?? "")}`} className="min-w-0 truncate font-medium hover:underline">
          {client?.name || client?.phone || "Client linked"}
        </Link>
        {client?.phone && client.name && <span className="shrink-0 text-xs text-muted-foreground">{client.phone}</span>}
        {!readOnly && (
          <Button variant="ghost" size="sm" className="ml-auto h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-destructive" onClick={() => onChange(null)} title="Unlink the client" aria-label="Unlink the client">
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    );

  if (readOnly) return <span className="text-sm text-muted-foreground">None</span>;

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
      <Input placeholder="Search name or phone…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-8 pl-8 text-sm" aria-label="Find a client" />
      {query.trim() !== "" && results.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              className="flex w-full flex-col gap-0.5 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
              onClick={() => {
                onChange({ id: c.id, name: c.name, phone: c.phone ?? null });
                setQuery("");
                setResults([]);
              }}
            >
              <span className="font-semibold">{c.name || "Unnamed"}</span>
              <span className="text-[11px] text-muted-foreground">{c.phone || c.email || c.company || ""}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
