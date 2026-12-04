/** Links and labels shared by the CRM's Workspace screens (client-safe). */

export const PORTAL_LINKS = [
  { key: "gst", label: "GST" },
  { key: "incometax", label: "Income Tax" },
  { key: "mca", label: "MCA" },
  { key: "traces", label: "TRACES" },
] as const;

export type PortalKey = (typeof PORTAL_LINKS)[number]["key"];

/** Starts the desktop app (or brings it to the front) without picking a job. */
export const WORKSPACE_OPEN_LINK = "dfworkspace://open";

/** dfworkspace://open?portal=gst: the app, with that portal in a new tab (app 0.1.3+; older versions just open). */
export function workspaceOpenLink(portal?: PortalKey): string {
  return portal ? `${WORKSPACE_OPEN_LINK}?portal=${portal}` : WORKSPACE_OPEN_LINK;
}

/** dfworkspace://job/<id>?portal=gst — handled by the desktop app. */
export function workspaceJobLink(jobId: string, portal?: PortalKey): string {
  return `dfworkspace://job/${encodeURIComponent(jobId)}${portal ? `?portal=${portal}` : ""}`;
}

/** 3725 -> "1h 2m"; 59 -> "<1m". */
export function formatSeconds(s: number): string {
  if (s < 60) return s > 0 ? "<1m" : "0m";
  const m = Math.round(s / 60);
  const h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`;
}
