"use client"

// Save a file. The URL must answer with "Content-Disposition: attachment"
// (our download routes do), so the browser saves it and stays on the page.
// No target="_blank": the Workspace app blocks pop-up windows that aren't
// web pages, which is why the old Inbox "Download" button did nothing there.

export function startDownload(url: string, name?: string): void {
  const a = document.createElement("a")
  a.href = url
  if (name) a.download = name
  a.rel = "noopener"
  a.style.display = "none"
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export { withDownload } from "./download-url"
