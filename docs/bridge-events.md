# Website → CRM bridge events (contract v1)

**Audience:** whoever builds the website side (`server/integrations/crm/` in the website repo).
**Status:** approved contract for bridge phase 2. The CRM side is built against exactly this document.
**Owner:** CRM repo `deccanfilings-alt/crm-_-final`. Change this file first, then both sides.

The website tells the CRM when something happens to an order. The CRM turns that into
**jobs** (one job per order item, i.e. per service the client bought) and keeps them in step.
WhatsApp status messages to the client stay with the website; the CRM never sends one for these
events.

---

## 1. Endpoint

```
POST https://crm.deccanfilings.com/api/webhooks/orders
```

- HTTPS only.
- One event per request. No batching.
- `Content-Type: application/json`, UTF-8. Body at most **256 KB**.
- Send from the website's **outbox worker**, never inline in a request handler (bridge plan,
  phase 3): write the event to the outbox, return to the user, deliver later.

Website configuration:

| Env var | Value |
|---|---|
| `CRM_ORDERS_WEBHOOK_URL` | `https://crm.deccanfilings.com/api/webhooks/orders` |
| `WEBHOOK_SECRET` | the shared secret (also used for `/api/webhooks/contacts`) |

## 2. Authentication

```
Authorization: Bearer <WEBHOOK_SECRET>
```

- Exactly that header: the word `Bearer`, one space, the secret. Compared in constant time.
- Wrong or missing header → `401`. Do **not** retry a 401; alert a human (the secret is wrong).
- Never log the header or the secret.

## 3. Envelope (every event)

```json
{
  "schema_version": 1,
  "event_id": "925730be-448c-574b-bc0e-eca609678b7d",
  "event_type": "order_paid",
  "origin": "website",
  "occurred_at": "2026-12-03T11:12:10+05:30",
  "order_id": "DF-2026-0142",
  "order_number": "DF-2026-0142"
}
```

| Field | Type | Required | Rules |
|---|---|---|---|
| `schema_version` | integer | yes | Always `1` for this contract. Any other value → `400`. |
| `event_id` | string | yes | UUID. See §5 (deterministic for `order_paid`, random v4 for the rest). |
| `event_type` | string | yes | One of `order_paid`, `documents_uploaded`, `item_status_changed`, `order_cancelled`, `order_placed_unpaid`. |
| `origin` | string | yes | Always `"website"`. Anything else → `400`. |
| `occurred_at` | string | yes | ISO 8601 **with an offset**: `2026-12-03T11:12:10+05:30` or `2026-12-03T05:42:10Z`. When it happened on the website, not when it was sent. No offset → `400`. |
| `order_id` | string | yes | The website `orders.id`, as a string. 1–64 chars, letters/digits and `. _ : / -`, starting with a letter or digit. |
| `order_number` | string | no | What staff and clients see, if different from `order_id`. Same rules. |

Unknown extra fields are ignored. Strings are trimmed.

### Money

All amounts are **decimal strings in rupees** with exactly two decimals, plus a currency:
`"amount": "2999.00", "currency": "INR"`. Not paise, not numbers, no thousands separators.
Pattern: `^\d{1,10}\.\d{2}$`. `currency` must be `"INR"` (only value accepted in v1).

### Personal data

Events may carry **only the client's name and phone number**. Never send PAN, Aadhaar, GSTIN,
email, address, date of birth, bank or card details, document contents, file names or download
links. The CRM ignores any other personal field it receives and does not store it.

## 4. Event types

### 4.1 `order_paid`

Send when payment is verified: `POST /api/orders/:id/pay/verify` succeeds **or** the Razorpay
webhook marks the order paid, whichever happens first. Both paths compute the **same**
`event_id` (§5), so the CRM processes it once.

```json
{
  "schema_version": 1,
  "event_id": "925730be-448c-574b-bc0e-eca609678b7d",
  "event_type": "order_paid",
  "origin": "website",
  "occurred_at": "2026-12-03T11:12:10+05:30",
  "order_id": "DF-2026-0142",
  "order_number": "DF-2026-0142",
  "customer": {
    "name": "Priya Sharma",
    "phone": "+91 98765 43210"
  },
  "items": [
    {
      "item_id": 311,
      "service_id": 12,
      "service_name": "GST Registration",
      "category": "GST",
      "amount": "2999.00",
      "currency": "INR",
      "documents_uploaded": false
    },
    {
      "item_id": 312,
      "service_id": 27,
      "service_name": "Trademark Filing",
      "category": "Trademark",
      "amount": "6499.00",
      "currency": "INR",
      "documents_uploaded": true
    }
  ],
  "payment": {
    "provider": "razorpay",
    "payment_id": "pay_NkZ8x2Q1aB3cD4",
    "total_amount": "11208.82",
    "currency": "INR",
    "paid_at": "2026-12-03T11:12:08+05:30"
  }
}
```

| Field | Required | Rules |
|---|---|---|
| `customer.phone` | yes | Indian mobile in any common form: `9876543210`, `919876543210`, `+91 98765 43210`. 10–15 digits after removing everything else. |
| `customer.name` | no | ≤ 200 chars. |
| `items` | yes | 1–50 items. |
| `items[].item_id` | yes | The website `order_items.id`, a positive integer. Unique within the order. |
| `items[].service_id` | yes | The website `services.id`, a positive integer. |
| `items[].service_name` | yes | 1–200 chars. |
| `items[].category` | yes | The website service category, e.g. `GST`, `Income Tax`, `MCA`. 1–100 chars. |
| `items[].amount` | yes | Money string (§3). |
| `items[].currency` | yes | `"INR"`. |
| `items[].documents_uploaded` | no | `true` if the client already uploaded documents for this item before paying. Default `false`. |
| `payment.provider` | no | e.g. `"razorpay"`. |
| `payment.payment_id` | no | Gateway payment id, ≤ 100 chars. Reference only. |
| `payment.total_amount` | no | Money string (§3). |
| `payment.currency` | no | `"INR"`. |
| `payment.paid_at` | no | ISO 8601 with offset. |

**What the CRM does**

1. Finds the client by phone (any format above), or creates them with the given name.
2. Creates **one job per item** in stage *New* (or *Docs received* if `documents_uploaded` is
   true), with the service name, amount and category.
3. Items that already have a job (same `order_id` + `item_id`) are left alone, so `order_paid`
   can never create duplicate jobs.

### 4.2 `documents_uploaded`

Send when the client uploads a document with an `order_id` (`POST /api/documents`).

```json
{
  "schema_version": 1,
  "event_id": "0b7d9e44-5a1f-4f8e-8c2d-77a1e9b0c3f5",
  "event_type": "documents_uploaded",
  "origin": "website",
  "occurred_at": "2026-12-03T14:45:00+05:30",
  "order_id": "DF-2026-0142",
  "item_id": 311,
  "documents": [
    { "document_id": 9051, "folder": "KYC" }
  ]
}
```

| Field | Required | Rules |
|---|---|---|
| `item_id` | no | If given, only that item's job; if omitted, every job of the order. |
| `documents` | no | 0–20 entries `{ document_id, folder }` (positive integer, ≤ 100 chars), for the job's history. **No file names, contents or links.** |

**What the CRM does:** jobs of that order (or item) in *New* or *Awaiting client* move to
*Docs received*, and their open CRM tasks are completed. Jobs in later stages are not moved back.
If the order has no jobs yet (not paid), the event is `ignored`; send `documents_uploaded: true`
on the item in `order_paid` instead.

### 4.3 `item_status_changed`

Send when an **admin changes an item's status on the website admin panel**
(`PATCH /admin/orders/:order_id/items/:item_id/status`, or the whole-order status route, sending
one event per item).

**Do not send** when the change came from the CRM (bridge phase 4); that would echo it back.

```json
{
  "schema_version": 1,
  "event_id": "c2e5a1d9-8f34-4b6a-a0f1-3e7d2c9b8a10",
  "event_type": "item_status_changed",
  "origin": "website",
  "occurred_at": "2026-12-04T16:32:33+05:30",
  "order_id": "DF-2026-0142",
  "item_id": 312,
  "status": "rejected",
  "previous_status": "in_progress",
  "reason": "Upload a clearer copy of the trademark logo",
  "changed_by": "Srija (admin)"
}
```

| Field | Required | Rules |
|---|---|---|
| `item_id` | yes | Positive integer. |
| `status` | yes | `placed`, `in_progress`, `completed` or `rejected` (shown to clients as "Action Required"). |
| `previous_status` | no | Same values. History only. |
| `reason` | no | ≤ 500 chars, plain text, no personal data. Recommended for `rejected`. |
| `changed_by` | no | Staff display name, ≤ 200 chars. History only. |

**What the CRM does**

| Website `status` | CRM job |
|---|---|
| `placed` | → *New* |
| `rejected` | → *Awaiting client*, with `reason` (or "Action required on the website" if none) |
| `in_progress` | → *Preparing*, unless the job is already in *Preparing*, *Review* or *Filed* |
| `completed` | → *Filed* (if earlier), plus a CRM task "upload the acknowledgement". The CRM only closes a job when the acknowledgement file is uploaded in the CRM. |

Closed or cancelled jobs are not changed, and an item with no job is skipped; if nothing changes
the result is `ignored`.

### 4.4 `order_cancelled` (optional for the website's first release)

Send when an order or an item is cancelled **or refunded** (full or partial refund of an item).

```json
{
  "schema_version": 1,
  "event_id": "4e8b2f60-1c7a-4a9d-b3e5-6f0d9c2a8b71",
  "event_type": "order_cancelled",
  "origin": "website",
  "occurred_at": "2026-12-05T10:05:00+05:30",
  "order_id": "DF-2026-0142",
  "item_id": 312,
  "kind": "refund",
  "reason": "Client requested a refund before filing",
  "refund": { "amount": "6499.00", "currency": "INR", "refund_id": "rfnd_Nk9..." }
}
```

| Field | Required | Rules |
|---|---|---|
| `item_id` | no | If given, only that item's job; if omitted, every job of the order. |
| `kind` | yes | `"cancellation"` or `"refund"`. |
| `reason` | no | ≤ 500 chars, plain text, no personal data. |
| `refund` | no | `{ amount, currency, refund_id }`; money rules from §3; `refund_id` ≤ 100 chars. Reference only. |

**What the CRM does:** matching jobs that aren't already cancelled move to *Cancelled*, with the
kind and reason in their history. If no job matches, the result is `ignored`.

### 4.5 `order_placed_unpaid` (optional)

Send when an order was created but not paid within 2 hours. The CRM acts on it only while its
`BRIDGE_UNPAID_LEADS=true` setting is on; otherwise it is accepted and `ignored`.

```json
{
  "schema_version": 1,
  "event_id": "9a3f0c12-6e4b-4d7a-b1c8-2f5e8d0a7b34",
  "event_type": "order_placed_unpaid",
  "origin": "website",
  "occurred_at": "2026-12-03T13:12:10+05:30",
  "order_id": "DF-2026-0150",
  "customer": { "name": "Arun K", "phone": "9123456780" },
  "items": [
    { "item_id": 330, "service_id": 41, "service_name": "ITR Filing", "category": "Income Tax", "amount": "1499.00", "currency": "INR" }
  ]
}
```

`customer` and `items` follow the `order_paid` rules (`documents_uploaded` not needed).
**What the CRM does:** creates one follow-up task for sales on that client. No jobs.

## 5. `event_id` rules (idempotency)

### `order_paid`: deterministic UUIDv5

Both payment paths must produce the same id without talking to each other:

```
event_id = UUIDv5(namespace, name)
namespace = 9bb09ffc-96b5-4037-b702-a6f282bd7248      (the bridge namespace; fixed forever)
name      = <order_id> + ":order_paid"                (UTF-8; order_id exactly as sent)
```

Test vectors (standard RFC 4122 UUIDv5, SHA-1):

| `order_id` | name | `event_id` |
|---|---|---|
| `DF-2026-0142` | `DF-2026-0142:order_paid` | `925730be-448c-574b-bc0e-eca609678b7d` |
| `1042` | `1042:order_paid` | `202277c8-696d-5c9e-9737-a11e8af580fb` |

Node: `import { v5 as uuidv5 } from "uuid"; uuidv5(\`${orderId}:order_paid\`, NAMESPACE)`.
The CRM rejects an `order_paid` whose `event_id` doesn't match this formula (`400`).

### All other events: random UUIDv4

- Generate it **when the event is written to the outbox**, not at send time.
- Never reuse an `event_id` for a different event, even for the same order.

### Retries and duplicates

- **Retries reuse the same `event_id` and the exact same body.** The CRM remembers every
  `event_id` it has processed:
  - same `event_id`, same body → `200`, `"result": "duplicate"`; nothing happens twice;
  - same `event_id`, **different** body → `409 event_id_conflict` (a sender bug).
- "Same body" is compared on the parsed JSON with keys sorted, so key order and whitespace don't
  matter.

## 6. Responses

All responses are JSON.

**Success** (always HTTP `200`):

```json
{
  "ok": true,
  "event_id": "925730be-448c-574b-bc0e-eca609678b7d",
  "result": "processed",
  "details": { "jobs_created": 2, "jobs_existing": 0 }
}
```

| `result` | Meaning | Sender should |
|---|---|---|
| `processed` | Applied. | Mark the outbox row `sent`. |
| `duplicate` | Already processed earlier with this `event_id`. | Mark `sent`. |
| `ignored` | Valid, but nothing to do (no job yet, job closed or cancelled, feature off). | Mark `sent`. **Never retry.** |

`details` is for logs only; don't depend on its keys.

**Errors**

```json
{ "ok": false, "code": "invalid_payload", "error": "items[0].amount must look like \"2999.00\"", "retryable": false }
```

| HTTP | `code` | `retryable` | When |
|---|---|---|---|
| 400 | `invalid_payload` | no | Missing/invalid field, unknown `event_type`, wrong `schema_version`, `origin` ≠ `"website"`, `occurred_at` without offset, `order_paid` id not matching §5, bad JSON. `error` names the field. |
| 401 | `unauthorized` | no | Missing or wrong `Authorization`. |
| 409 | `event_id_conflict` | no | `event_id` already used with a different body. |
| 413 | `payload_too_large` | no | Body over 256 KB. |
| 429 | `rate_limited` | yes | Too many requests; honour `Retry-After` (seconds). |
| 500 | `internal_error` | yes | Unexpected CRM error. |
| 503 | `not_ready` | yes | CRM can't process right now (maintenance, database unreachable, not configured, or this `event_id` is being processed at this moment). |

Network errors and timeouts (no response) are retryable. Use a **30 s** request timeout.

## 7. Retries

Retry only when `retryable` is `true`, or on a network error or timeout. Backoff per outbox row:

| Attempt | Wait before it |
|---|---|
| 1 | immediately |
| 2 | 30 s |
| 3 | 1 min |
| 4 | 5 min |
| 5 | 15 min |
| 6–10 | 1 h each |

Add up to 20% random jitter to each wait. After 10 failed attempts mark the row `failed` and show
it to an admin (bridge plan phase 3). Non-retryable errors go straight to `failed`.

**Ordering.** Deliver events for the same order one at a time, oldest `occurred_at` first.
Different orders may go in parallel. The CRM tolerates out-of-order delivery (§4), but in-order
keeps the job history clean.

## 8. Legacy payloads

Bodies **without** `schema_version` keep today's behaviour (the old
`{ order_id, order_number, status: "Action Required", action: "documents_uploaded" }` format).
New code must send the v1 envelope.

## 9. Checklist for the website side

- [ ] Outbox rows store `event_id`, `event_type`, the exact JSON body, attempts, next attempt time.
- [ ] `order_paid` uses the UUIDv5 from §5 (check against the test vectors); other events v4.
- [ ] `schema_version: 1`, `origin: "website"`, `occurred_at` with an offset.
- [ ] Money as `"2999.00"` strings with `currency: "INR"`.
- [ ] Only the client's name and phone; no other personal data, no file names, contents or links.
- [ ] `Authorization: Bearer <WEBHOOK_SECRET>`; 30 s timeout; HTTPS.
- [ ] `processed` / `duplicate` / `ignored` all mean done; `ignored` is never retried.
- [ ] Retry per §7 only on `retryable: true`, 429, 5xx and network errors.
- [ ] `item_status_changed` only for admin changes made on the website, never CRM-originated ones.
- [ ] `order_cancelled` optional in the first release.

## 10. Go-live checklist (both servers)

- [ ] **Rotate `WEBHOOK_SECRET` on both servers at the same time** when the bridge goes live
      (generate a new long random value; update the website and the CRM together; redeploy /
      restart both). Expect a few `401`s for events sent in the switch-over minute; they go to
      `failed` and can be retried by hand from the outbox.
- [ ] CRM: `BRIDGE_ACCOUNT_ID` set to the CRM account that receives website orders. Without it the
      CRM answers `503 not_ready` in production.
- [ ] CRM: migration 084 (`integration_inbox_events`) applied.
- [ ] Website: `CRM_ORDERS_WEBHOOK_URL` set.
- [ ] Send one test order (name starting `TEST –`, staff phone number), check the job appears,
      then delete the test data.

## 11. Example: a full order

1. Client places order `DF-2026-0142` with two services and pays → `order_paid` (2 items,
   `event_id` `925730be-…`) → CRM creates 2 jobs in *New* (item 312 in *Docs received*, since its
   documents were already uploaded).
2. Client uploads a PAN card for item 311 → `documents_uploaded` (`item_id: 311`) → that job moves
   to *Docs received*.
3. Admin marks item 312 *Action Required* on the website → `item_status_changed`
   (`status: "rejected"`, `reason`) → that job moves to *Awaiting client* with the reason.
4. The Razorpay webhook also reports the payment → it computes the same `event_id` →
   `200`, `result: "duplicate"`.
5. Client gets a refund for item 312 → `order_cancelled` (`kind: "refund"`) → that job moves to
   *Cancelled*.
