/** Add ?download=<name> to one of our media routes (the route then answers "save as"). */
export function withDownload(url: string, name: string): string {
  const sep = url.includes("?") ? "&" : "?"
  return `${url}${sep}download=${encodeURIComponent(name)}`
}
