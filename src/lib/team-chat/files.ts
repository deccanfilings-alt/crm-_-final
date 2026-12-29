// Team Chat file paths: account-<uuid>/room-<uuid>/<file> in the private
// "team-chat-files" bucket (see buildTeamChatPath in upload-media.ts).

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
const PATH_RE = new RegExp(`^account-(${UUID})/room-(${UUID})/([^/\\\\\\0]{1,200})$`, "i")

export interface TeamChatPath {
  path: string
  accountId: string
  roomId: string
  fileName: string
}

/** The parts of a Team Chat file path, or null if it isn't a safe one. */
export function parseTeamChatPath(path: string): TeamChatPath | null {
  const m = PATH_RE.exec(path)
  if (!m || m[3] === "." || m[3] === "..") return null
  return { path, accountId: m[1].toLowerCase(), roomId: m[2].toLowerCase(), fileName: m[3] }
}

/** Same-origin link that opens a Team Chat file (or saves it, with a name). */
export function teamChatFileUrl(path: string, downloadAs?: string): string {
  const q = `path=${encodeURIComponent(path)}`
  return downloadAs === undefined
    ? `/api/team-chat/files?${q}`
    : `/api/team-chat/files?${q}&download=${encodeURIComponent(downloadAs)}`
}
