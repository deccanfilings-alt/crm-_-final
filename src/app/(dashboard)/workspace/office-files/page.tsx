"use client"

// Office files: open the office PC's shared folders from home through the
// Workspace app (docs/office-files.md). Owners choose who sees which folder
// and read the file log; owners and Team Leaders approve laptops.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { FolderOpen, Laptop, Loader2, RefreshCw, Server, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { todayIST } from "@/lib/dates"
import { FOLDER_ROLES, formatBytes } from "@/lib/office/rules"

interface Folder {
  id: string
  name: string
  roles?: string[]
  view_only: boolean
}
interface LaptopRow {
  id: string
  device_name: string
  user_id: string
  user_name: string
  last_seen_at: string | null
  approved: boolean
  owner_laptop: boolean
  approved_at: string | null
  approved_by: string | null
}
interface Overview {
  ready: boolean
  me?: { role: string; can_manage: boolean; can_approve: boolean }
  server?: { id: string; name: string; online: boolean; last_seen_at: string | null; app_version: string | null } | null
  folders?: Folder[]
  laptops?: LaptopRow[]
}
interface LogRow {
  id: string
  created_at: string
  user_id: string | null
  user_name: string | null
  device_name: string | null
  folder_name: string | null
  path: string
  action: "open" | "download" | "upload"
  bytes: number | null
}

const ACTION_LABEL: Record<LogRow["action"], string> = { open: "Opened", download: "Downloaded", upload: "Uploaded" }

function when(iso: string | null): string {
  if (!iso) return "never"
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
}

function daysAgo(n: number): string {
  const d = new Date(`${todayIST()}T00:00:00+05:30`)
  d.setDate(d.getDate() - n)
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
}

export default function OfficeFilesPage() {
  const [data, setData] = useState<Overview | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await fetch("/api/office-files").catch(() => null)
    if (!r?.ok) {
      toast.error("Could not load office files")
      return
    }
    setData(await r.json())
  }, [])

  useEffect(() => {
    void load()
    const t = setInterval(load, 30_000)
    return () => clearInterval(t)
  }, [load])

  const saveFolder = async (f: Folder, change: Partial<Folder>) => {
    setBusy(f.id)
    const r = await fetch(`/api/office-files/folders/${f.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(change),
    })
    setBusy(null)
    if (!r.ok) toast.error((await r.json().catch(() => ({}))).error || "Could not save")
    void load()
  }

  const approve = async (l: LaptopRow, approved: boolean) => {
    setBusy(l.id)
    const r = await fetch(`/api/office-files/laptops/${l.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approved }),
    })
    setBusy(null)
    if (!r.ok) toast.error((await r.json().catch(() => ({}))).error || "Could not save")
    else toast.success(approved ? `${l.device_name} approved` : `${l.device_name} can no longer open office files`)
    void load()
  }

  const turnOff = async () => {
    if (!window.confirm("Stop sharing the office PC's folders? Everyone connected is cut off. Turn it on again from the office PC.")) return
    const r = await fetch("/api/office-files", { method: "DELETE" })
    if (!r.ok) toast.error("Could not turn it off")
    void load()
  }

  if (!data) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    )
  }

  const me = data.me
  const server = data.server

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold">
            <FolderOpen className="h-6 w-6 text-primary" /> Office files
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Open the office PC&apos;s folders from anywhere through the Workspace app. Files go straight from the office PC to the
            laptop, encrypted, and are never stored by the CRM.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/workspace" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
            Workspace
          </Link>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="mr-1 h-4 w-4" /> Refresh
          </Button>
        </div>
      </div>

      {!data.ready ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          Office files need a database update (migration 113). Ask the admin to run it.
        </div>
      ) : (
        <>
          {/* The office PC */}
          <section className="rounded-lg border p-4">
            <h2 className="mb-3 flex items-center gap-2 font-medium">
              <Server className="h-4 w-4" /> Office PC
            </h2>
            {server ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    server.online ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200" : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${server.online ? "bg-emerald-500" : "bg-zinc-400"}`} />
                  {server.online ? "Online" : "Offline"}
                </span>
                <span className="font-medium">{server.name}</span>
                <span className="text-muted-foreground">
                  last seen {when(server.last_seen_at)}
                  {server.app_version ? ` · app ${server.app_version}` : ""}
                </span>
                {me?.can_manage && (
                  <Button variant="outline" size="sm" className="ml-auto" onClick={() => void turnOff()}>
                    Turn off sharing
                  </Button>
                )}
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">
                No office PC is sharing folders yet.
                {me?.can_manage ? (
                  <ol className="mt-2 list-decimal space-y-1 pl-5">
                    <li>On the office PC, install the Workspace app and pair it with your owner login.</li>
                    <li>
                      Right-click the Workspace icon by the clock → <b>Office server</b> → <b>Share this PC&apos;s folders</b>.
                    </li>
                    <li>
                      Then <b>Add a shared folder…</b> for each folder (e.g. D:\Clients). Choose who sees it below.
                    </li>
                    <li>In Windows power settings, set the PC to never sleep.</li>
                  </ol>
                ) : (
                  " Ask an owner to set it up."
                )}
              </div>
            )}
            {server && !server.online && (
              <p className="mt-2 text-xs text-muted-foreground">
                Offline: the office PC is off, asleep, has no internet, or the Workspace app isn&apos;t running on it.
              </p>
            )}
          </section>

          {/* Folders */}
          <section className="rounded-lg border p-4">
            <h2 className="mb-3 flex items-center gap-2 font-medium">
              <FolderOpen className="h-4 w-4" /> {me?.can_manage ? "Shared folders" : "Folders shared with you"}
            </h2>
            {!data.folders?.length ? (
              <p className="text-sm text-muted-foreground">
                {me?.can_manage ? "No folders shared yet: add them on the office PC." : "None yet. Ask an owner."}
              </p>
            ) : me?.can_manage ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Folder</th>
                      {FOLDER_ROLES.map((r) => (
                        <th key={r.id} className="px-3 py-2 text-center font-medium">
                          {r.label}
                        </th>
                      ))}
                      <th className="px-3 py-2 text-center font-medium" title="Can be opened, but not saved as a copy or uploaded to">
                        View only
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.folders.map((f) => (
                      <tr key={f.id} className="border-b last:border-0">
                        <td className="py-2 pr-3 font-medium">{f.name}</td>
                        {FOLDER_ROLES.map((r) => (
                          <td key={r.id} className="px-3 py-2 text-center">
                            <Checkbox
                              checked={(f.roles ?? []).includes(r.id)}
                              disabled={busy === f.id}
                              aria-label={`${r.label} see ${f.name}`}
                              onCheckedChange={(on) =>
                                void saveFolder(f, {
                                  roles: on ? [...(f.roles ?? []), r.id] : (f.roles ?? []).filter((x) => x !== r.id),
                                })
                              }
                            />
                          </td>
                        ))}
                        <td className="px-3 py-2 text-center">
                          <Switch
                            checked={f.view_only}
                            disabled={busy === f.id}
                            aria-label={`${f.name} view only`}
                            onCheckedChange={(on) => void saveFolder(f, { view_only: on })}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted-foreground">
                  Owners see every folder. Changes reach connected laptops within half a minute. View only: the file opens on the
                  laptop, but there&apos;s no &quot;Save a copy&quot; and no uploads (someone determined could still copy what&apos;s on their screen).
                </p>
              </div>
            ) : (
              <ul className="flex flex-wrap gap-2 text-sm">
                {data.folders.map((f) => (
                  <li key={f.id} className="rounded-md border px-2.5 py-1">
                    {f.name}
                    {f.view_only && <span className="ml-1.5 text-xs text-muted-foreground">(view only)</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Laptops */}
          <section className="rounded-lg border p-4">
            <h2 className="mb-1 flex items-center gap-2 font-medium">
              <Laptop className="h-4 w-4" /> {me?.can_approve ? "Laptops" : "Your laptops"}
            </h2>
            <p className="mb-3 text-xs text-muted-foreground">
              A laptop shows here once its Workspace app is paired. It opens office files only after an owner or Team Leader
              approves it (owners&apos; own laptops need no approval). Removing the pairing on the Workspace page cuts it off too.
            </p>
            {!data.laptops?.length ? (
              <p className="text-sm text-muted-foreground">No paired laptops yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      {me?.can_approve && <th className="py-2 pr-3 font-medium">Person</th>}
                      <th className="py-2 pr-3 font-medium">Laptop</th>
                      <th className="py-2 pr-3 font-medium">Last seen</th>
                      <th className="py-2 pr-3 font-medium">Office files</th>
                      {me?.can_approve && <th className="py-2" />}
                    </tr>
                  </thead>
                  <tbody>
                    {data.laptops.map((l) => (
                      <tr key={l.id} className="border-b last:border-0">
                        {me?.can_approve && <td className="py-2 pr-3">{l.user_name}</td>}
                        <td className="py-2 pr-3 font-medium">{l.device_name}</td>
                        <td className="py-2 pr-3 text-muted-foreground">{when(l.last_seen_at)}</td>
                        <td className="py-2 pr-3">
                          {l.approved ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              {l.owner_laptop ? "Owner" : `Approved${l.approved_by ? ` by ${l.approved_by}` : ""}`}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Not approved</span>
                          )}
                        </td>
                        {me?.can_approve && (
                          <td className="py-2 text-right">
                            {!l.owner_laptop &&
                              (l.approved ? (
                                <Button variant="ghost" size="sm" disabled={busy === l.id} onClick={() => void approve(l, false)}>
                                  Remove
                                </Button>
                              ) : (
                                <Button size="sm" disabled={busy === l.id} onClick={() => void approve(l, true)}>
                                  Approve
                                </Button>
                              ))}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* How to use */}
          <section className="rounded-lg border p-4 text-sm">
            <h2 className="mb-2 font-medium">Working from home</h2>
            <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
              <li>Install the Workspace app on your laptop (Workspace app → Download the app) and pair it with your login.</li>
              <li>Ask an owner or Team Leader to approve the laptop here.</li>
              <li>
                In the app, click <b>Office files</b> (top bar). Open, save a copy, or upload into the folders shared with you.
              </li>
            </ol>
            <p className="mt-2 text-xs text-muted-foreground">
              Every open, download and upload is logged (who, which file, when, which laptop). Nothing can be deleted or renamed
              from outside the office.
            </p>
          </section>

          {me?.can_manage && <FileLog />}
        </>
      )}
    </div>
  )
}

function FileLog() {
  const [from, setFrom] = useState(daysAgo(6))
  const [to, setTo] = useState(todayIST())
  const [rows, setRows] = useState<LogRow[] | null>(null)
  const [truncated, setTruncated] = useState(false)

  const load = useCallback(async () => {
    setRows(null)
    const r = await fetch(`/api/office-files/log?from=${from}&to=${to}`).catch(() => null)
    const d = r?.ok ? await r.json() : { entries: [] }
    setRows(d.entries ?? [])
    setTruncated(Boolean(d.truncated))
  }, [from, to])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <section className="rounded-lg border p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-medium">File log</h2>
        <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" aria-label="From" />
        <span className="text-xs text-muted-foreground">to</span>
        <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-8 w-40" aria-label="To" />
      </div>
      {rows === null ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : !rows.length ? (
        <p className="text-sm text-muted-foreground">Nothing opened, downloaded or uploaded in these days.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">When</th>
                <th className="py-2 pr-3 font-medium">Person</th>
                <th className="py-2 pr-3 font-medium">What</th>
                <th className="py-2 pr-3 font-medium">File</th>
                <th className="py-2 pr-3 font-medium">Size</th>
                <th className="py-2 font-medium">Laptop</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="whitespace-nowrap py-1.5 pr-3 text-muted-foreground">{when(r.created_at)}</td>
                  <td className="py-1.5 pr-3">{r.user_name || "Removed login"}</td>
                  <td className="py-1.5 pr-3">{ACTION_LABEL[r.action]}</td>
                  <td className="max-w-md truncate py-1.5 pr-3" title={`${r.folder_name ?? ""}/${r.path}`}>
                    <span className="text-muted-foreground">{r.folder_name}/</span>
                    {r.path}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 text-muted-foreground">{formatBytes(r.bytes)}</td>
                  <td className="py-1.5 text-muted-foreground">{r.device_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {truncated && <p className="mt-2 text-xs text-muted-foreground">Showing the newest 500. Pick fewer days to see the rest.</p>}
        </div>
      )}
    </section>
  )
}
