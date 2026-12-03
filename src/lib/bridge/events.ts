/**
 * Website -> CRM bridge events, contract v1 (docs/bridge-events.md).
 *
 * Pure validation: turns a parsed JSON body into a typed event or a
 * field-level error. No database access here.
 */
import { createHash } from "node:crypto";

export const SCHEMA_VERSION = 1;

/** UUIDv5 namespace for deterministic order_paid event ids (contract §5). Fixed forever. */
export const BRIDGE_NAMESPACE = "9bb09ffc-96b5-4037-b702-a6f282bd7248";

export const EVENT_TYPES = [
  "order_paid",
  "documents_uploaded",
  "item_status_changed",
  "order_cancelled",
  "order_placed_unpaid",
  "whatsapp_sent",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const WEBSITE_STATUSES = ["placed", "in_progress", "completed", "rejected"] as const;
export type WebsiteStatus = (typeof WEBSITE_STATUSES)[number];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
const MONEY_RE = /^\d{1,10}\.\d{2}$/;
const OFFSET_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

export interface Customer {
  name: string | null;
  phone: string;
}

export interface PaidItem {
  item_id: number;
  service_id: number;
  service_name: string;
  category: string;
  amount: string;
  currency: "INR";
  documents_uploaded: boolean;
}

interface Base {
  schema_version: 1;
  event_id: string;
  event_type: EventType;
  origin: "website";
  occurred_at: string;
  order_id: string;
  order_number: string | null;
}

/** A WhatsApp template the website sent the client through Meta (contract §4.6). */
export interface WhatsappCopy {
  wa_message_id: string;
  template: string;
  language: string | null;
  params: string[];
  summary: string;
  /** The Meta phone number id it was sent from, when the website says. */
  phone_number_id: string | null;
}

export type WhatsappSentEvent = Omit<Base, "order_id"> & {
  event_type: "whatsapp_sent";
  /** Optional for this event type only. */
  order_id: string | null;
  customer: Customer;
  message: WhatsappCopy;
};

export type BridgeEvent =
  | (Base & { event_type: "order_paid"; customer: Customer; items: PaidItem[] })
  | (Base & {
      event_type: "documents_uploaded";
      item_id: number | null;
      documents: Array<{ document_id: number; folder: string | null }>;
    })
  | (Base & {
      event_type: "item_status_changed";
      item_id: number;
      status: WebsiteStatus;
      previous_status: WebsiteStatus | null;
      reason: string | null;
      changed_by: string | null;
    })
  | (Base & {
      event_type: "order_cancelled";
      item_id: number | null;
      kind: "cancellation" | "refund";
      reason: string | null;
    })
  | (Base & { event_type: "order_placed_unpaid"; customer: Customer; items: PaidItem[] })
  | WhatsappSentEvent;

export type ParseResult = { ok: true; event: BridgeEvent } | { ok: false; error: string };

class FieldError extends Error {}
const fail = (msg: string): never => {
  throw new FieldError(msg);
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function str(o: Obj, key: string, path: string, opts: { required?: boolean; max: number; min?: number }): string | null {
  const v = o[key];
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (opts.required) fail(`${path} is required`);
    return null;
  }
  if (typeof v !== "string") fail(`${path} must be a string`);
  const s = (v as string).trim();
  if (s.length < (opts.min ?? 1) || s.length > opts.max) fail(`${path} must be ${opts.min ?? 1}-${opts.max} characters`);
  return s;
}

function posInt(o: Obj, key: string, path: string, required: boolean): number | null {
  const v = o[key];
  if (v === undefined || v === null) {
    if (required) fail(`${path} is required`);
    return null;
  }
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 2_147_483_647) {
    fail(`${path} must be a positive integer`);
  }
  return v as number;
}

function orderRef(o: Obj, key: string, path: string, required: boolean): string | null {
  const v = o[key];
  if (v === undefined || v === null || v === "") {
    if (required) fail(`${path} is required`);
    return null;
  }
  const s = typeof v === "number" && Number.isInteger(v) ? String(v) : typeof v === "string" ? v.trim() : null;
  if (!s || !ORDER_REF_RE.test(s)) fail(`${path} must be 1-64 letters/digits (. _ : / - allowed), starting with a letter or digit`);
  return s;
}

function money(o: Obj, key: string, path: string, required: boolean): string | null {
  const v = o[key];
  if (v === undefined || v === null) {
    if (required) fail(`${path} is required`);
    return null;
  }
  if (typeof v !== "string" || !MONEY_RE.test(v)) fail(`${path} must look like "2999.00" (rupees, two decimals)`);
  return v as string;
}

function inr(o: Obj, key: string, path: string, required: boolean) {
  const v = o[key];
  if (v === undefined || v === null) {
    if (required) fail(`${path} is required`);
    return;
  }
  if (v !== "INR") fail(`${path} must be "INR"`);
}

function datetime(o: Obj, key: string, path: string, required: boolean): string | null {
  const v = o[key];
  if (v === undefined || v === null) {
    if (required) fail(`${path} is required`);
    return null;
  }
  if (typeof v !== "string" || !OFFSET_DATETIME_RE.test(v) || Number.isNaN(Date.parse(v))) {
    fail(`${path} must be ISO 8601 with an offset, e.g. 2026-12-03T11:12:10+05:30`);
  }
  return v as string;
}

function customer(o: Obj): Customer {
  const c = o.customer;
  if (!isObj(c)) return fail("customer is required");
  const phone = str(c, "phone", "customer.phone", { required: true, max: 32 })!;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) fail("customer.phone must have 10-15 digits");
  return { name: str(c, "name", "customer.name", { max: 200 }), phone };
}

function items(o: Obj, withDocs: boolean): PaidItem[] {
  const list = o.items;
  if (!Array.isArray(list) || list.length < 1 || list.length > 50) return fail("items must be a list of 1-50 items");
  const seen = new Set<number>();
  return list.map((raw, i) => {
    const p = `items[${i}]`;
    if (!isObj(raw)) return fail(`${p} must be an object`);
    const item_id = posInt(raw, "item_id", `${p}.item_id`, true)!;
    if (seen.has(item_id)) fail(`${p}.item_id ${item_id} appears twice`);
    seen.add(item_id);
    inr(raw, "currency", `${p}.currency`, true);
    let documents_uploaded = false;
    if (withDocs && raw.documents_uploaded !== undefined && raw.documents_uploaded !== null) {
      if (typeof raw.documents_uploaded !== "boolean") fail(`${p}.documents_uploaded must be true or false`);
      documents_uploaded = raw.documents_uploaded as boolean;
    }
    return {
      item_id,
      service_id: posInt(raw, "service_id", `${p}.service_id`, true)!,
      service_name: str(raw, "service_name", `${p}.service_name`, { required: true, max: 200 })!,
      category: str(raw, "category", `${p}.category`, { required: true, max: 100 })!,
      amount: money(raw, "amount", `${p}.amount`, true)!,
      currency: "INR" as const,
      documents_uploaded,
    };
  });
}

export const MAX_WA_PARAMS = 20;

function whatsappCopy(o: Obj): WhatsappCopy {
  const m = o.message;
  if (!isObj(m)) return fail("message is required");
  const raw = m.params ?? [];
  if (!Array.isArray(raw) || raw.length > MAX_WA_PARAMS) fail(`message.params must be a list of at most ${MAX_WA_PARAMS} strings`);
  const params = (raw as unknown[]).map((p, i) => {
    if (typeof p !== "string") return fail(`message.params[${i}] must be a string`);
    if (p.length > 500) fail(`message.params[${i}] must be at most 500 characters`);
    return p;
  });
  const phoneNumberId = str(m, "phone_number_id", "message.phone_number_id", { max: 32 });
  if (phoneNumberId !== null && !/^\d+$/.test(phoneNumberId)) fail("message.phone_number_id must be digits");
  return {
    wa_message_id: str(m, "wa_message_id", "message.wa_message_id", { required: true, max: 200 })!,
    template: str(m, "template", "message.template", { required: true, max: 100 })!,
    language: str(m, "language", "message.language", { max: 20 }),
    params,
    summary: str(m, "summary", "message.summary", { required: true, max: 4096 })!,
    phone_number_id: phoneNumberId,
  };
}

function websiteStatus(o: Obj, key: string, path: string, required: boolean): WebsiteStatus | null {
  const v = o[key];
  if (v === undefined || v === null) {
    if (required) fail(`${path} is required`);
    return null;
  }
  if (!(WEBSITE_STATUSES as readonly unknown[]).includes(v)) fail(`${path} must be one of ${WEBSITE_STATUSES.join(", ")}`);
  return v as WebsiteStatus;
}

/** RFC 4122 UUIDv5 (SHA-1). */
export function uuidV5(name: string, namespace: string = BRIDGE_NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const hash = createHash("sha1").update(Buffer.concat([ns, Buffer.from(name, "utf8")])).digest();
  const b = Buffer.from(hash.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = b.toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** The required event_id for order_paid (contract §5). */
export function orderPaidEventId(orderId: string): string {
  return uuidV5(`${orderId}:order_paid`);
}

/** Validate a parsed v1 body. */
export function parseBridgeEvent(body: unknown): ParseResult {
  try {
    if (!isObj(body)) return fail("body must be a JSON object");
    if (body.schema_version !== SCHEMA_VERSION) fail("schema_version must be 1");
    if (body.origin !== "website") fail('origin must be "website"');
    const eventType = body.event_type;
    if (!(EVENT_TYPES as readonly unknown[]).includes(eventType)) fail(`event_type must be one of ${EVENT_TYPES.join(", ")}`);
    const eventIdRaw = body.event_id;
    if (typeof eventIdRaw !== "string" || !UUID_RE.test(eventIdRaw)) fail("event_id must be a UUID");
    const event_id = (eventIdRaw as string).toLowerCase();

    const occurred_at = datetime(body, "occurred_at", "occurred_at", true)!;

    // whatsapp_sent is the only event without a required order (§4.6).
    if (eventType === "whatsapp_sent") {
      return {
        ok: true,
        event: {
          schema_version: 1,
          event_id,
          event_type: "whatsapp_sent",
          origin: "website",
          occurred_at,
          order_id: orderRef(body, "order_id", "order_id", false),
          order_number: orderRef(body, "order_number", "order_number", false),
          customer: customer(body),
          message: whatsappCopy(body),
        },
      };
    }

    const base: Base = {
      schema_version: 1,
      event_id,
      event_type: eventType as EventType,
      origin: "website",
      occurred_at,
      order_id: orderRef(body, "order_id", "order_id", true)!,
      order_number: orderRef(body, "order_number", "order_number", false),
    };

    switch (base.event_type) {
      case "order_paid": {
        if (event_id !== orderPaidEventId(base.order_id)) {
          fail('event_id for order_paid must be UUIDv5(9bb09ffc-96b5-4037-b702-a6f282bd7248, "<order_id>:order_paid")');
        }
        if (body.payment !== undefined && body.payment !== null) {
          const p = body.payment;
          if (!isObj(p)) fail("payment must be an object");
          const po = p as Obj;
          str(po, "provider", "payment.provider", { max: 50 });
          str(po, "payment_id", "payment.payment_id", { max: 100 });
          money(po, "total_amount", "payment.total_amount", false);
          inr(po, "currency", "payment.currency", false);
          datetime(po, "paid_at", "payment.paid_at", false);
        }
        return { ok: true, event: { ...base, event_type: "order_paid", customer: customer(body), items: items(body, true) } };
      }
      case "order_placed_unpaid":
        return {
          ok: true,
          event: { ...base, event_type: "order_placed_unpaid", customer: customer(body), items: items(body, false) },
        };
      case "documents_uploaded": {
        const docs = body.documents ?? [];
        if (!Array.isArray(docs) || docs.length > 20) fail("documents must be a list of at most 20 entries");
        const documents = (docs as unknown[]).map((d, i) => {
          if (!isObj(d)) return fail(`documents[${i}] must be an object`);
          return {
            document_id: posInt(d, "document_id", `documents[${i}].document_id`, true)!,
            folder: str(d, "folder", `documents[${i}].folder`, { max: 100 }),
          };
        });
        return {
          ok: true,
          event: { ...base, event_type: "documents_uploaded", item_id: posInt(body, "item_id", "item_id", false), documents },
        };
      }
      case "item_status_changed":
        return {
          ok: true,
          event: {
            ...base,
            event_type: "item_status_changed",
            item_id: posInt(body, "item_id", "item_id", true)!,
            status: websiteStatus(body, "status", "status", true)!,
            previous_status: websiteStatus(body, "previous_status", "previous_status", false),
            reason: str(body, "reason", "reason", { max: 500 }),
            changed_by: str(body, "changed_by", "changed_by", { max: 200 }),
          },
        };
      case "order_cancelled": {
        const kind = body.kind;
        if (kind !== "cancellation" && kind !== "refund") fail('kind must be "cancellation" or "refund"');
        if (body.refund !== undefined && body.refund !== null) {
          if (!isObj(body.refund)) fail("refund must be an object");
          const r = body.refund as Obj;
          money(r, "amount", "refund.amount", false);
          inr(r, "currency", "refund.currency", false);
          str(r, "refund_id", "refund.refund_id", { max: 100 });
        }
        return {
          ok: true,
          event: {
            ...base,
            event_type: "order_cancelled",
            item_id: posInt(body, "item_id", "item_id", false),
            kind: kind as "cancellation" | "refund",
            reason: str(body, "reason", "reason", { max: 500 }),
          },
        };
      }
    }
    return fail("unsupported event_type");
  } catch (e) {
    if (e instanceof FieldError) return { ok: false, error: e.message };
    throw e;
  }
}

/** JSON with object keys sorted at every level, so key order and whitespace don't matter. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObj(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** sha256 hex of the canonical body: "same body" for duplicate detection. */
export function payloadHash(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}
