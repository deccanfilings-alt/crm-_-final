// GET /api/workspace/office   (the Workspace app, Bearer device token)
// Office files for this PC: is it approved, is the office PC online, which
// folders this person may open, the connection settings, and whether this
// PC is the office server. See docs/office-files.md.
import { NextResponse } from "next/server"
import { callIceServers } from "@/lib/team-chat/call-server"
import { alertAccessRequest } from "@/lib/office/request-alert"
import { activeServer, foldersFor, officeDbError, officeDevice, serverFolders, serverStatus } from "@/lib/office/server"

export async function GET(request: Request) {
  const device = await officeDevice(request)
  if (device instanceof NextResponse) return device
  try {
    const server = await activeServer(device.account_id)
    const folders = server ? await serverFolders(server.id) : []
    const isServer = Boolean(server && server.device_id === device.id)
    // Not approved yet: tell the owners and Team Leaders (once a week at most).
    if (!device.approved && !isServer) {
      void alertAccessRequest(device).catch((e) => console.error("[office] request alert:", e instanceof Error ? e.message : e))
    }
    return NextResponse.json({
      ready: true,
      me: { name: device.user_name, role: device.role, approved: device.approved, can_host: device.role === "owner" },
      server: serverStatus(server),
      is_server: isServer,
      // The office PC gets every folder (it maps ids to its own paths).
      folders: isServer ? folders.map((f) => ({ id: f.id, name: f.name, view_only: f.view_only })) : foldersFor(device.role, folders),
      ice: await callIceServers(),
    })
  } catch (e) {
    return officeDbError({ message: e instanceof Error ? e.message : String(e) }, "load office files")
  }
}
