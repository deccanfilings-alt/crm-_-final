// Browser side of web push: register the service worker (public/sw.js),
// subscribe this browser and tell the CRM (/api/push). docs/notifications.md.

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(current: ArrayBuffer | null | undefined, wanted: Uint8Array): boolean {
  if (!current) return false;
  const a = new Uint8Array(current);
  return a.length === wanted.length && a.every((b, i) => b === wanted[i]);
}

/**
 * Make sure this browser gets alerts while the CRM is closed. Only runs once
 * desktop notifications are allowed. True if the CRM saved this browser.
 */
export async function ensurePushSubscription(): Promise<boolean> {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return false;
    const res = await fetch("/api/push", { cache: "no-store" });
    if (!res.ok) return false;
    const { publicKey } = (await res.json()) as { publicKey: string | null };
    if (!publicKey) return false;
    const wanted = keyBytes(publicKey);

    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    // Keys were changed on the server: subscribe again with the new one.
    if (sub && !sameKey(sub.options.applicationServerKey, wanted)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });

    const saved = await fetch("/api/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    });
    return saved.ok;
  } catch (e) {
    console.debug("[push] not turned on in this browser:", e);
    return false;
  }
}

/**
 * Stop alerts in this browser (on sign-out, so the next person doesn't get
 * them). With everywhere: true, in every browser this person uses.
 */
export async function dropPushSubscription(opts: { everywhere?: boolean } = {}): Promise<void> {
  try {
    if (opts.everywhere) {
      await fetch("/api/push", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      }).catch(() => undefined);
    }
    if (!pushSupported()) return;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await fetch("/api/push", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => undefined);
    await sub.unsubscribe();
  } catch (e) {
    console.debug("[push] not turned off in this browser:", e);
  }
}
