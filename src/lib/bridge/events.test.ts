import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { BRIDGE_NAMESPACE, canonicalJson, orderPaidEventId, parseBridgeEvent, payloadHash, uuidV5 } from "./events";
import { websiteStatusEffect } from "./website-status";

// Every ```json block in section 4 ("Event types") of the contract: the
// complete example events. (Section 3 shows the envelope fields only.)
const doc = readFileSync(join(process.cwd(), "docs/bridge-events.md"), "utf8");
const section4 = doc.slice(doc.indexOf("## 4. Event types"), doc.indexOf("## 5."));
const blocks = (text: string) => [...text.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));
const eventExamples = blocks(section4).filter((e) => e.schema_version === 1 && e.event_type);
const allExamples = blocks(doc);

const paid = () => structuredClone(eventExamples.find((e) => e.event_type === "order_paid"));

describe("UUIDv5 event ids (contract §5)", () => {
  it("matches the RFC 4122 example", () => {
    expect(uuidV5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
  });

  it("matches the contract's test vectors and namespace", () => {
    expect(BRIDGE_NAMESPACE).toBe("9bb09ffc-96b5-4037-b702-a6f282bd7248");
    expect(doc).toContain(BRIDGE_NAMESPACE);
    expect(orderPaidEventId("DF-2026-0142")).toBe("925730be-448c-574b-bc0e-eca609678b7d");
    expect(orderPaidEventId("1042")).toBe("202277c8-696d-5c9e-9737-a11e8af580fb");
    expect(doc).toContain("925730be-448c-574b-bc0e-eca609678b7d");
    expect(doc).toContain("202277c8-696d-5c9e-9737-a11e8af580fb");
  });
});

describe("the contract's own examples", () => {
  it("covers all six event types", () => {
    expect(new Set(eventExamples.map((e) => e.event_type))).toEqual(
      new Set(["order_paid", "documents_uploaded", "item_status_changed", "order_cancelled", "order_placed_unpaid", "whatsapp_sent"]),
    );
  });

  it.each(eventExamples.map((e) => [e.event_type, e]))("%s example is valid", (_t, example) => {
    const r = parseBridgeEvent(example);
    expect(r.ok ? "ok" : r.error).toBe("ok");
  });

  it("every JSON block in the document parses as JSON", () => {
    expect(allExamples.length).toBeGreaterThanOrEqual(eventExamples.length + 3);
  });
});

describe("validation", () => {
  // Example events are free-form JSON that the tests poke at.
  const bad = (mutate: (e: ReturnType<typeof JSON.parse>) => void, expected: RegExp) => {
    const e = paid();
    mutate(e);
    const r = parseBridgeEvent(e);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(expected);
  };

  it("checks the envelope", () => {
    bad((e) => (e.schema_version = 2), /schema_version/);
    bad((e) => delete e.schema_version, /schema_version/);
    bad((e) => (e.origin = "crm"), /origin/);
    bad((e) => (e.event_type = "order_shipped"), /event_type/);
    bad((e) => (e.event_id = "not-a-uuid"), /event_id/);
    bad((e) => (e.occurred_at = "2026-12-03T11:12:10"), /offset/);
    bad((e) => (e.occurred_at = "03/12/2026"), /offset/);
    bad((e) => (e.order_id = "x%,a"), /order_id/);
    bad((e) => (e.order_id = ""), /order_id/);
  });

  it("requires the deterministic id for order_paid", () => {
    bad((e) => (e.event_id = "6f1c2a7e-3b9d-4c55-9a62-0d3f8b1e4a21"), /UUIDv5/);
    bad((e) => (e.order_id = "DF-2026-0143"), /UUIDv5/);
  });

  it("checks money as rupee strings in INR", () => {
    bad((e) => (e.items[0].amount = 2999), /2999\.00/);
    bad((e) => (e.items[0].amount = "2999"), /2999\.00/);
    bad((e) => (e.items[0].amount = "2,999.00"), /2999\.00/);
    bad((e) => (e.items[0].currency = "USD"), /INR/);
    bad((e) => (e.payment.total_amount = "11208.8"), /2999\.00/);
  });

  it("checks items", () => {
    bad((e) => (e.items = []), /1-50/);
    bad((e) => (e.items[1].item_id = e.items[0].item_id), /twice/);
    bad((e) => delete e.items[0].service_id, /service_id/);
    bad((e) => delete e.items[0].category, /category/);
    bad((e) => (e.items[0].item_id = 0), /positive integer/);
    bad((e) => (e.customer.phone = "12345"), /10-15 digits/);
  });

  it("keeps only name and phone of the client", () => {
    const e = paid();
    e.customer.email = "x@example.com";
    e.customer.pan = "ABCDE1234F";
    e.customer.aadhaar = "1234 5678 9012";
    const r = parseBridgeEvent(e);
    expect(r.ok).toBe(true);
    if (r.ok && r.event.event_type === "order_paid") {
      expect(r.event.customer).toEqual({ name: "Priya Sharma", phone: "+91 98765 43210" });
    }
  });

  it("documents carry no file names", () => {
    const e = structuredClone(eventExamples.find((x) => x.event_type === "documents_uploaded"));
    e.documents[0].name = "PAN card.pdf";
    const r = parseBridgeEvent(e);
    expect(r.ok).toBe(true);
    if (r.ok && r.event.event_type === "documents_uploaded") {
      expect(r.event.documents).toEqual([{ document_id: 9051, folder: "KYC" }]);
    }
  });

  it("checks order_cancelled kind", () => {
    const e = structuredClone(eventExamples.find((x) => x.event_type === "order_cancelled"));
    e.kind = "chargeback";
    expect(parseBridgeEvent(e).ok).toBe(false);
  });
});

describe("payloadHash", () => {
  it("ignores key order and whitespace but not values", () => {
    const a = { b: 1, a: { y: [1, 2], x: "s" } };
    const b = JSON.parse('{ "a": { "x": "s", "y": [1,2] }, "b": 1 }');
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(payloadHash(a)).toBe(payloadHash(b));
    expect(payloadHash(a)).not.toBe(payloadHash({ ...a, b: 2 }));
    expect(payloadHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("website status -> job stage (contract §4.3)", () => {
  it("follows the table", () => {
    expect(websiteStatusEffect("preparing", "placed", null)).toMatchObject({ to: "new" });
    expect(websiteStatusEffect("new", "placed", null)).toMatchObject({ to: null, ackTask: false });
    expect(websiteStatusEffect("preparing", "rejected", "  clearer logo ")).toMatchObject({ to: "awaiting_client", reason: "clearer logo" });
    expect(websiteStatusEffect("preparing", "rejected", null)).toMatchObject({ reason: "Action required on the website" });
    expect(websiteStatusEffect("docs_received", "in_progress", null)).toMatchObject({ to: "preparing" });
    expect(websiteStatusEffect("review", "in_progress", null)).toMatchObject({ to: null });
    expect(websiteStatusEffect("filed", "in_progress", null)).toMatchObject({ to: null });
    // 11 Dec 2026: no acknowledgement step; completed closes the job.
    expect(websiteStatusEffect("preparing", "completed", null)).toEqual({ to: "closed", reason: null, ackTask: false });
    expect(websiteStatusEffect("filed", "completed", null)).toEqual({ to: "closed", reason: null, ackTask: false });
    expect(websiteStatusEffect("new", "completed", null)).toMatchObject({ to: "closed" });
  });

  it("never touches closed or cancelled jobs", () => {
    for (const s of ["placed", "in_progress", "completed", "rejected"] as const) {
      expect(websiteStatusEffect("closed", s, null)).toEqual({ to: null, reason: null, ackTask: false });
      expect(websiteStatusEffect("cancelled", s, null)).toEqual({ to: null, reason: null, ackTask: false });
    }
  });
});

describe("whatsapp_sent (contract §4.6)", () => {
  const wa = () => structuredClone(eventExamples.find((e) => e.event_type === "whatsapp_sent"));
  const err = (e: unknown) => {
    const r = parseBridgeEvent(e);
    return r.ok ? null : r.error;
  };

  it("accepts the example with an order", () => {
    const r = parseBridgeEvent(wa());
    expect(r.ok).toBe(true);
    if (r.ok && r.event.event_type === "whatsapp_sent") {
      expect(r.event.order_id).toBe("DF-2026-0142");
      expect(r.event.message.params).toEqual(["Priya", "GST Registration", "In progress"]);
      expect(r.event.message.phone_number_id).toBe("1176074405588809");
    }
  });

  it("order_id is optional for this event only", () => {
    const e = wa();
    delete e.order_id;
    const r = parseBridgeEvent(e);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.event.order_id).toBeNull();

    const other = paid();
    delete other.order_id;
    expect(err(other)).toMatch(/order_id is required/);
  });

  it("checks order_id when present", () => {
    const e = wa();
    e.order_id = "-bad id";
    expect(err(e)).toMatch(/^order_id must be/);
  });

  it("requires phone, wa_message_id, template and summary", () => {
    const cases: Array<[(e: ReturnType<typeof JSON.parse>) => void, RegExp]> = [
      [(e) => delete e.customer, /customer is required/],
      [(e) => delete e.customer.phone, /customer\.phone is required/],
      [(e) => (e.customer.phone = "12345"), /customer\.phone must have 10-15 digits/],
      [(e) => delete e.message, /message is required/],
      [(e) => delete e.message.wa_message_id, /message\.wa_message_id is required/],
      [(e) => (e.message.wa_message_id = "w".repeat(201)), /message\.wa_message_id must be 1-200/],
      [(e) => delete e.message.template, /message\.template is required/],
      [(e) => (e.message.template = "t".repeat(101)), /message\.template must be 1-100/],
      [(e) => (e.message.summary = "  "), /message\.summary is required/],
    ];
    for (const [mutate, expected] of cases) {
      const e = wa();
      mutate(e);
      expect(err(e)).toMatch(expected);
    }
  });

  it("checks params: up to 20 strings of up to 500 characters", () => {
    const e = wa();
    e.message.params = Array.from({ length: 21 }, () => "x");
    expect(err(e)).toMatch(/message\.params must be a list of at most 20/);
    e.message.params = ["ok", 5];
    expect(err(e)).toMatch(/message\.params\[1\] must be a string/);
    e.message.params = ["x".repeat(501)];
    expect(err(e)).toMatch(/message\.params\[0\] must be at most 500/);
    e.message.params = [];
    expect(err(e)).toBeNull();
    delete e.message.params;
    expect(err(e)).toBeNull();
  });

  it("checks the sending number id", () => {
    const e = wa();
    e.message.phone_number_id = "12ab";
    expect(err(e)).toMatch(/message\.phone_number_id must be digits/);
  });
});
