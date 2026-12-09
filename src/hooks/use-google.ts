"use client";

// Is my Google account connected (optional Drive / Sheets)? One request per page load.
import { useEffect, useState } from "react";

export interface GoogleStatus {
  loaded: boolean;
  configured: boolean;
  connected: boolean;
  email: string | null;
}

let cache: Promise<GoogleStatus> | null = null;

function load(): Promise<GoogleStatus> {
  cache ??= fetch("/api/google/connection")
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => ({
      loaded: true,
      configured: !!d?.configured,
      connected: !!d?.mine && d.mine.status === "active",
      email: d?.mine?.google_email ?? null,
    }))
    .catch(() => ({ loaded: true, configured: false, connected: false, email: null }));
  return cache;
}

/** Call after connecting or disconnecting. */
export function resetGoogleStatus() {
  cache = null;
}

export function useGoogle(): GoogleStatus {
  const [s, setS] = useState<GoogleStatus>({ loaded: false, configured: false, connected: false, email: null });
  useEffect(() => {
    let alive = true;
    void load().then((v) => alive && setS(v));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}
