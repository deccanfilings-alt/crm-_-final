// Office files: when a paired computer that isn't approved opens Office files
// in the Workspace app, owners and Team Leaders get a bell + push alert
// ("Ravi asked for office files on OFFICE-PC-07"), at most once a week per
// computer. docs/office-files.md.

import type { SupabaseClient } from "@supabase/supabase-js"
import { supabaseAdmin } from "@/lib/flows/admin-client"
import { insertNotifications } from "@/lib/notifications/insert"
import { REQUEST_ALERT_DAYS } from "./rules"

export const REQUEST_TYPE = "office_files_request"

// Same process: don't look the same computer up on every status call.
const recent = new Map<string, number>()
const RECHECK_MS = 10 * 60_000

export interface RequestingDevice {
  id: string
  account_id: string
  user_id: string
  device_name: string
  user_name: string
}

export async function alertAccessRequest(
  device: RequestingDevice,
  db: SupabaseClient = supabaseAdmin(),
  now = Date.now(),
): Promise<"sent" | "skipped"> {
  const last = recent.get(device.id)
  if (last && now - last < RECHECK_MS) return "skipped"
  recent.set(device.id, now)

  const since = new Date(now - REQUEST_ALERT_DAYS * 86_400_000).toISOString()
  const { data: already, error: aErr } = await db
    .from("notifications")
    .select("id")
    .eq("account_id", device.account_id)
    .eq("type", REQUEST_TYPE)
    .contains("metadata", { device_id: device.id })
    .gte("created_at", since)
    .limit(1)
  if (aErr) {
    console.error("[office] request alert check:", aErr.message)
    return "skipped"
  }
  if (already?.length) return "skipped"

  const { data: approvers, error: pErr } = await db
    .from("profiles")
    .select("user_id")
    .eq("account_id", device.account_id)
    .in("account_role", ["owner", "admin"])
  if (pErr) {
    console.error("[office] request alert approvers:", pErr.message)
    return "skipped"
  }
  const to = (approvers ?? []).map((p) => p.user_id as string).filter((id) => id && id !== device.user_id)
  if (!to.length) return "skipped"

  const { error } = await insertNotifications(
    db,
    to.map((user_id) => ({
      account_id: device.account_id,
      user_id,
      type: REQUEST_TYPE,
      title: "Office files: approval needed",
      body: `${device.user_name} asked for office files on ${device.device_name} · Approve`,
      link: "/workspace/office-files",
      read: false,
      metadata: { device_id: device.id, user_id: device.user_id },
    })),
  )
  if (error) {
    console.error("[office] request alert:", error.message)
    return "skipped"
  }
  return "sent"
}

/** Tests only. */
export function _resetRequestAlerts() {
  recent.clear()
}
