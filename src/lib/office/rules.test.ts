import { describe, expect, it } from "vitest"
import {
  cleanKind,
  isMissingKind,
  canApproveLaptops,
  canSeeFolder,
  cleanFolderName,
  cleanLogEntries,
  cleanRoles,
  cleanSdp,
  formatBytes,
  isMissing113,
  isOnline,
  laptopApproved,
  sessionExpiry,
} from "./rules"

const F = "11111111-2222-3333-4444-555555555555"

describe("office files rules", () => {
  it("owners see every folder; others only folders given to their role", () => {
    expect(canSeeFolder("owner", { roles: [] })).toBe(true)
    expect(canSeeFolder("agent", { roles: ["admin"] })).toBe(false)
    expect(canSeeFolder("agent", { roles: ["admin", "agent"] })).toBe(true)
    expect(canSeeFolder("owner", { roles: [], removed_at: "2026-12-31" })).toBe(false)
    expect(canSeeFolder("agent", { roles: null })).toBe(false)
  })

  it("roles: only known ones, no owner, no repeats", () => {
    expect(cleanRoles(["agent", "agent", "owner", "boss", 3, "admin"])).toEqual(["agent", "admin"])
    expect(cleanRoles("agent")).toEqual([])
  })

  it("laptops: owners and Team Leaders approve; owners need no approval", () => {
    expect(canApproveLaptops("owner")).toBe(true)
    expect(canApproveLaptops("admin")).toBe(true)
    expect(canApproveLaptops("agent")).toBe(false)
    expect(laptopApproved("owner", {})).toBe(true)
    expect(laptopApproved("agent", { office_files_approved_at: null })).toBe(false)
    expect(laptopApproved("agent", { office_files_approved_at: "2026-12-31T10:00:00Z" })).toBe(true)
  })

  it("online: seen in the last 90 seconds", () => {
    const now = new Date("2026-12-31T10:00:00Z")
    expect(isOnline("2026-12-31T09:58:31Z", now)).toBe(true)
    expect(isOnline("2026-12-31T09:58:29Z", now)).toBe(false)
    expect(isOnline(null, now)).toBe(false)
  })

  it("connections run out after 15 minutes", () => {
    expect(sessionExpiry(new Date("2026-12-31T10:00:00Z"))).toBe("2026-12-31T10:15:00.000Z")
  })

  it("connection descriptions and folder names", () => {
    expect(cleanSdp("v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n")).toMatch(/^v=0/)
    expect(cleanSdp("hello")).toBeNull()
    expect(cleanSdp("x".repeat(70_000))).toBeNull()
    expect(cleanFolderName("  Clients\n ")).toBe("Clients")
    expect(cleanFolderName("   ")).toBeNull()
  })

  it("log lines: bad ones dropped", () => {
    expect(
      cleanLogEntries([
        { folder_id: F, path: "ABC/GST.pdf", action: "download", bytes: 1200.7 },
        { folder_id: F, path: "x", action: "delete" },
        { folder_id: "nope", path: "x", action: "open" },
        { folder_id: F, path: "  ", action: "open" },
        null,
        { folder_id: F, path: "a.xlsx", action: "upload", bytes: -1 },
      ]),
    ).toEqual([
      { folder_id: F, path: "ABC/GST.pdf", action: "download", bytes: 1200 },
      { folder_id: F, path: "a.xlsx", action: "upload", bytes: null },
    ])
  })

  it("missing migration and sizes", () => {
    expect(isMissing113({ code: "42P01" })).toBe(true)
    expect(isMissing113({ message: 'relation "office_servers" does not exist' })).toBe(true)
    expect(isMissing113({ code: "23505", message: "dup" })).toBe(false)
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB")
  })
})

describe("computer type (migration 114)", () => {
  it("accepts Office PC, Laptop or none; spots the missing column", () => {
    expect(cleanKind("office_pc")).toBe("office_pc")
    expect(cleanKind("laptop")).toBe("laptop")
    expect(cleanKind(null)).toBeNull()
    expect(cleanKind("server")).toBeUndefined()
    expect(isMissingKind({ code: "42703", message: "column workspace_devices.office_kind does not exist" })).toBe(true)
    expect(isMissingKind({ code: "42703", message: "column x does not exist" })).toBe(false)
  })
})
