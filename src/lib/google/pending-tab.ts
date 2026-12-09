// A new tab opened straight away on the click (so popup blockers allow it) that
// says what it's waiting for, then goes to the Google link, or shows the error
// in the tab itself instead of staying blank.

export const PENDING_TAB_TIMEOUT_MS = 90_000;

export type PendingTab = {
  go: (url: string) => void;
  fail: (message: string) => void;
};

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function paint(win: Window, title: string, text: string, isError: boolean) {
  try {
    const doc = win.document;
    doc.title = title;
    doc.body.innerHTML =
      `<div style="font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 24px;color:${isError ? "#b91c1c" : "#374151"}">` +
      `<h2 style="margin:0 0 8px;font-size:20px">${escapeHtml(title)}</h2><p style="margin:0">${escapeHtml(text)}</p></div>`;
  } catch {
    // The tab already left about:blank; nothing to draw on.
  }
}

export function openPendingTab(waitingFor: string): PendingTab {
  const win = typeof window === "undefined" ? null : window.open("about:blank", "_blank");
  if (win) paint(win, "Please wait…", `${waitingFor} This tab opens it when it's ready (usually a few seconds).`, false);
  return {
    go(url) {
      if (win && !win.closed) win.location.href = url;
      else window.open(url, "_blank");
    },
    fail(message) {
      if (win && !win.closed) paint(win, "That didn't work", `${message} You can close this tab and try again.`, true);
    },
  };
}

/** fetch with a time limit, so a stuck request ends with a clear message. */
export async function fetchWithTimeout(input: string, init: RequestInit = {}, ms = PENDING_TAB_TIMEOUT_MS): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (ctrl.signal.aborted) throw new Error("Google took too long to answer.");
    throw err;
  } finally {
    clearTimeout(t);
  }
}
