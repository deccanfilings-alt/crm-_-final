import { describe, expect, it } from "vitest";

import {
  JOB_STAGES,
  STAGE_INFO,
  checkStageChange,
  NO_ACK_NEEDED,
  isJobOverdue,
  isJobStage,
  websiteStatusFor,
} from "./stages";
import { ackObjectPath, checkAckFile, cleanAckNumber } from "./acknowledgement";

describe("stage → website status mapping (bridge plan §1.1)", () => {
  it("matches the plan exactly", () => {
    expect(Object.fromEntries(JOB_STAGES.map((s) => [s, websiteStatusFor(s)]))).toEqual({
      new: "placed",
      awaiting_client: "rejected",
      docs_received: "in_progress",
      preparing: "in_progress",
      review: "in_progress",
      filed: "in_progress",
      closed: "completed",
      cancelled: null,
    });
  });

  it("has a label and hint for every stage", () => {
    for (const s of JOB_STAGES) {
      expect(STAGE_INFO[s].label).toBeTruthy();
      expect(STAGE_INFO[s].hint).toBeTruthy();
    }
  });

  it("isJobStage accepts only known stages", () => {
    expect(isJobStage("preparing")).toBe(true);
    expect(isJobStage("done")).toBe(false);
    expect(isJobStage(null)).toBe(false);
  });
});

describe("checkStageChange", () => {
  it("closes without an acknowledgement, recording that none was needed (11 Dec 2026)", () => {
    expect(checkStageChange({ from: "filed", to: "closed", hasAcknowledgement: false })).toEqual({
      ok: true,
      reason: null,
      ackWaived: NO_ACK_NEEDED,
    });
    expect(checkStageChange({ from: "new", to: "closed", hasAcknowledgement: false, closeWithoutAck: "  " })).toEqual({
      ok: true,
      reason: null,
      ackWaived: NO_ACK_NEEDED,
    });
    expect(checkStageChange({ from: "filed", to: "closed", hasAcknowledgement: false, closeWithoutAck: " US accounting " })).toEqual({
      ok: true,
      reason: null,
      ackWaived: "US accounting",
    });
    expect(checkStageChange({ from: "filed", to: "closed", hasAcknowledgement: true })).toEqual({
      ok: true,
      reason: null,
    });
  });

  it("requires a reason for awaiting_client, cleaned and capped", () => {
    expect(checkStageChange({ from: "new", to: "awaiting_client", hasAcknowledgement: false }).ok).toBe(false);
    expect(checkStageChange({ from: "new", to: "awaiting_client", hasAcknowledgement: false, reason: "   " }).ok).toBe(false);
    expect(
      checkStageChange({ from: "new", to: "awaiting_client", hasAcknowledgement: false, reason: "x".repeat(501) }).ok,
    ).toBe(false);
    expect(
      checkStageChange({ from: "new", to: "awaiting_client", hasAcknowledgement: false, reason: "  PAN copy \n please " }),
    ).toEqual({ ok: true, reason: "PAN copy please" });
  });

  it("rejects unknown stages and no-op moves; allows re-opening", () => {
    expect(checkStageChange({ from: "new", to: "bogus", hasAcknowledgement: false }).ok).toBe(false);
    expect(checkStageChange({ from: "review", to: "review", hasAcknowledgement: false }).ok).toBe(false);
    expect(checkStageChange({ from: "closed", to: "preparing", hasAcknowledgement: true }).ok).toBe(true);
  });
});

describe("isJobOverdue", () => {
  it("is overdue only when past due and not finished", () => {
    expect(isJobOverdue({ stage: "preparing", due_date: "2026-12-01" }, "2026-12-02")).toBe(true);
    expect(isJobOverdue({ stage: "preparing", due_date: "2026-12-02" }, "2026-12-02")).toBe(false);
    expect(isJobOverdue({ stage: "closed", due_date: "2026-11-01" }, "2026-12-02")).toBe(false);
    expect(isJobOverdue({ stage: "cancelled", due_date: "2026-11-01" }, "2026-12-02")).toBe(false);
    expect(isJobOverdue({ stage: "new", due_date: null }, "2026-12-02")).toBe(false);
  });
});

describe("acknowledgement rules", () => {
  it("accepts PDFs and images up to 10 MB", () => {
    expect(checkAckFile({ size: 1000, type: "application/pdf" })).toEqual({ ok: true, ext: "pdf" });
    expect(checkAckFile({ size: 10 * 1024 * 1024, type: "image/png" })).toEqual({ ok: true, ext: "png" });
    expect(checkAckFile({ size: 10 * 1024 * 1024 + 1, type: "image/png" }).ok).toBe(false);
    expect(checkAckFile({ size: 0, type: "application/pdf" }).ok).toBe(false);
    expect(checkAckFile({ size: 10, type: "text/html" }).ok).toBe(false);
    expect(checkAckFile({ size: 10, type: "image/svg+xml" }).ok).toBe(false);
  });

  it("cleans the optional ack number", () => {
    expect(cleanAckNumber(undefined)).toEqual({ ok: true, value: null });
    expect(cleanAckNumber("  ")).toEqual({ ok: true, value: null });
    expect(cleanAckNumber(" ARN-1 ")).toEqual({ ok: true, value: "ARN-1" });
    expect(cleanAckNumber("x".repeat(101)).ok).toBe(false);
    expect(cleanAckNumber(42).ok).toBe(false);
  });

  it("stores files under the account and job folder", () => {
    expect(ackObjectPath("acc", "job", "pdf", 123)).toBe("account-acc/job/123-acknowledgement.pdf");
  });
});
