# Website ↔ CRM bridge (contract v1)

**Audience:** whoever builds either side (website: `server/integrations/crm/`; CRM: `src/lib/bridge/`).
**Status:** §1–11 (website → CRM events) are approved for bridge phase 2, and the CRM side is built
against them. §12 (CRM → website calls) was added for bridge phase 4; it describes what the website
implements.
**Owner:** CRM repo `deccanfilings-alt/crm-_-final`. Change this file first, then both sides. The
website repo keeps a copy at `docs/bridge-events.md`; keep the two identical.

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
| `event_type` | string | yes | One of `order_paid`, `documents_uploaded`, `item_status_changed`, `order_cancelled`, `order_placed_unpaid`, `whatsapp_sent`. |
| `origin` | string | yes | Always `"website"`. Anything else → `400`. |
| `occurred_at` | string | yes | ISO 8601 **with an offset**: `2026-12-03T11:12:10+05:30` or `2026-12-03T05:42:10Z`. When it happened on the website, not when it was sent. No offset → `400`. |
| `order_id` | string | yes (optional for `whatsapp_sent` only) | The website `orders.id`, as a string. 1–64 chars, letters/digits and `. _ : / -`, starting with a letter or digit. |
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
| `completed` | → *Closed* (CRM change of 11 Dec 2026; no acknowledgement step). Before: → *Filed* plus a CRM task "upload the acknowledgement". |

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

**Website, first release:** the website has no cancel or refund flow yet. When an admin deletes a
**paid** order (`DELETE /api/admin/orders/:order_id`), it sends `order_cancelled` with
`kind: "cancellation"`, `reason: "deleted_by_admin"` and no `item_id`. Unpaid orders have no jobs,
so deleting one sends nothing.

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

### 4.6 `whatsapp_sent`

Send when the website has sent the client a WhatsApp template through Meta on the shared number.
Meta never copies those messages to the CRM, so without this event the CRM chat shows the client's
replies but not what the website sent them. Website switch: `CRM_SEND_WHATSAPP_COPIES=true`.

```json
{
  "schema_version": 1,
  "event_id": "5d2c8e71-3b9a-4f0e-9c4d-8a1b7e6f2d90",
  "event_type": "whatsapp_sent",
  "origin": "website",
  "occurred_at": "2026-12-04T10:15:02+05:30",
  "order_id": "DF-2026-0142",
  "customer": { "name": "Priya Sharma", "phone": "919876543210" },
  "message": {
    "wa_message_id": "wamid.HBgMOTE5ODc2NTQzMjEwFQIAERgSQjY0RkQ5QTBDRTY3RjQ1QkVEAA==",
    "phone_number_id": "1176074405588809",
    "template": "order_status_update",
    "language": "en",
    "params": ["Priya", "GST Registration", "In progress"],
    "summary": "Order DF-2026-0142: GST Registration is now In progress"
  }
}
```

| Field | Required | Rules |
|---|---|---|
| `order_id` | no | Only for this event type. Same rules as §3 when present. |
| `customer.phone` | yes | International digits, as sent to Meta. 10–15 digits. |
| `customer.name` | no | ≤ 200 chars. Used only when the CRM has to create the client. |
| `message.wa_message_id` | yes | The `messages[0].id` Meta returned. ≤ 200 chars. |
| `message.template` | yes | Template name. ≤ 100 chars. |
| `message.language` | no | Template language code, e.g. `en`. ≤ 20 chars. |
| `message.params` | no | 0–20 strings, each ≤ 500 chars: the body parameters in order. |
| `message.summary` | yes | Plain-text version of what the client received, shown if the CRM doesn't have the template. |
| `message.phone_number_id` | no | The Meta phone number id it was sent from. If given and the CRM isn't connected to that number, the event is `ignored`. |

**What the CRM does**

1. Finds the client by phone in the bridge account, or creates them with `customer.name`.
2. Finds (or creates, closed) that client's WhatsApp chat and adds **one outbound message** from
   "Website" at `occurred_at`: the approved template body filled with `params` if the CRM has that
   template, otherwise `summary`. The order is shown on the message when `order_id` is given.
3. Sends nothing to the client and leaves unread counts, assignment and open/closed as they are;
   only the chat's last-message preview changes.
4. Meta's sent / delivered / read webhooks for that `wa_message_id` update the ticks. Ones that
   arrived before this event are kept for 48 hours and applied when the copy arrives.

Results: `processed`; `duplicate` if the CRM already has a message with that `wa_message_id`;
`ignored` if WhatsApp isn't connected in the CRM or it was sent from another number.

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

---

## 12. CRM → website (signed calls)

The CRM changes order items on the website (status, acknowledgement files) and reads order data
for the backfill and the nightly check. These calls go **to the website**, are signed with HMAC, and
are separate from the events above.

### 12.1 Base URL and configuration

```
https://deccanfilings.com/api/integrations/crm/...
```

| Side | Env var | Value |
|---|---|---|
| CRM | `WEBSITE_API_BASE_URL` | `https://deccanfilings.com` |
| both | `CRM_TO_WEBSITE_SECRET` | the same long random value on both servers, **at least 32 characters** |

If the website has no `CRM_TO_WEBSITE_SECRET`, or it is too short, every endpoint answers
`503 not_configured` (retryable).

### 12.2 Signing

Every request carries two headers:

```
X-DF-Timestamp: 1796236903
X-DF-Signature: 1b6ad1bc9bf48c52ce01939866d5877c6cc4e87ddad27e16673cb8c4964394a3
```

| Header | Rules |
|---|---|
| `X-DF-Timestamp` | Unix time in **seconds** when the request is sent (9–12 digits). |
| `X-DF-Signature` | Hex HMAC-SHA256 of the **signature string** below, keyed with `CRM_TO_WEBSITE_SECRET`. Lower or upper case. |

**Signature string** = `<timestamp>` + `.` + `<payload>`, where `payload` is:

- **POST:** the raw request body, byte for byte, exactly as sent: the JSON text, or the full
  multipart body including boundaries. Sign the bytes you send; don't re-serialise.
- **GET:** the path plus query string exactly as in the request line, without scheme or host,
  e.g. `/api/integrations/crm/orders?updated_since=2026-01-01T00%3A00%3A00%2B05%3A30&limit=500`.
  Changing any query parameter invalidates the signature.

**Time window:** the website rejects a request whose timestamp is more than **5 minutes** before
or after its own clock (`401 expired_signature`). Sign immediately before sending. A retry is
signed again with a new timestamp; the body and `event_id` stay the same.

**Compare:** constant time. Missing headers, malformed values or a mismatch → `401 unauthorized`.
Do not retry a 401; alert a human (the secret or a server clock is wrong).

Test vector: key `k`, timestamp `1700000000`, body `{"a":1}` → signature string
`1700000000.{"a":1}` → `1b6ad1bc9bf48c52ce01939866d5877c6cc4e87ddad27e16673cb8c4964394a3`.

```ts
import crypto from "crypto";
const ts = Math.floor(Date.now() / 1000);
const sig = crypto.createHmac("sha256", secret).update(`${ts}.`).update(rawBody).digest("hex");
```

### 12.3 Replay rule (`event_id`)

- Every **POST** carries an `event_id`. A UUID (v4) is recommended; the website accepts 8–64
  characters of letters, digits and `-`, starting with a letter or digit. GET requests have none
  (they are read-only).
- Generate it when the CRM writes the call to its outbox. **Retries reuse the same `event_id`.**
- The website records the `event_id` before applying the change. The same `event_id` again →
  `200`, `"result": "duplicate"`, and nothing is applied again (whatever the body).
- If applying fails (`404`, `500`), the website forgets the `event_id`, so a retry with the same
  `event_id` is applied normally.
- Never reuse an `event_id` for a different change.

### 12.4 Responses

Same shapes as §6. **Success** (always HTTP `200`):

```json
{ "ok": true, "event_id": "3f6c1c9e-8a51-4c1e-9d65-2f0b8f1d0a11", "result": "processed", "details": { } }
```

| `result` | Meaning | CRM should |
|---|---|---|
| `processed` | Applied. | Mark done. |
| `ignored` | Valid, but nothing changed (e.g. the item already had that status). | Mark done. Never retry. |
| `duplicate` | This `event_id` was already applied. | Mark done. |

**Errors:** `{ "ok": false, "code": "...", "error": "...", "retryable": false }`

| HTTP | `code` | `retryable` | When |
|---|---|---|---|
| 400 | `invalid_payload` | no | Missing or invalid field, `origin` ≠ `"crm"`, bad JSON or multipart, file not PDF/PNG/JPEG. `error` names the field. |
| 401 | `unauthorized` | no | Missing or wrong signature. |
| 401 | `expired_signature` | no | Timestamp outside the 5-minute window (check the server clock). |
| 404 | `not_found` | no | The order or item doesn't exist on the website. |
| 413 | `payload_too_large` | no | File over 10 MB. |
| 500 | `internal_error` | yes | Unexpected website error. |
| 503 | `not_configured` | yes | Website secret not set. |

Network errors and timeouts are retryable. Use the §7 backoff and a 30 s timeout.

### 12.5 `POST /api/integrations/crm/order-items/status`

Changes one order item's status. Send it when a job moves to a stage whose website status is different.

```json
{
  "event_id": "3f6c1c9e-8a51-4c1e-9d65-2f0b8f1d0a11",
  "origin": "crm",
  "order_id": "DCF-20261203-0001",
  "item_id": 312,
  "status": "rejected",
  "reason": "Upload a clearer copy of the trademark logo"
}
```

| Field | Required | Rules |
|---|---|---|
| `event_id` | yes | §12.3. |
| `origin` | yes | Always `"crm"`. |
| `order_id` | yes | Website `orders.id`, same rules as §3. |
| `item_id` | yes | Website `order_items.id`, positive integer. |
| `status` | yes | `placed`, `in_progress`, `completed` or `rejected`. Mapping from CRM stages: `new`→`placed`, `awaiting_client`→`rejected`, `docs_received`/`preparing`/`review`/`filed`→`in_progress`, `closed`→`completed`; `cancelled` is not sent. |
| `reason` | no | ≤ 500 chars, plain text. Shown to the client for `rejected` ("Action Required"); cleared for any other status. |

Content-Type `application/json`, body at most 64 KB.

**What the website does:**
- Sets the item status and recalculates the order status.
- Sends the client's WhatsApp/email status message **only if the website status actually changed**.
- Never sends an `item_status_changed` event back for this change (no echo).

```json
{ "ok": true, "event_id": "3f6c…", "result": "processed",
  "details": { "status": "rejected", "previous_status": "in_progress", "order_status": "rejected", "client_notified": true } }
```

`result` is `ignored` (with `client_notified: false`) when the item already had that status. A new
`reason` is still saved. The CRM should still only call this when the mapped status differs from the
job's `last_website_status`.

### 12.6 `POST /api/integrations/crm/orders/:order_id/acknowledgement`

Uploads the acknowledgement for one item, as `multipart/form-data`:

| Field | Required | Rules |
|---|---|---|
| `event_id` | yes | §12.3. |
| `item_id` | yes | An item of this order. |
| `ack_number` | no | ≤ 100 chars, e.g. the ARN. Shown in the file name. |
| `file` | yes | PDF, PNG or JPEG (checked by content, not extension), ≤ 10 MB. |

**What the website does:** stores the file as a **private** document of the order's client, in the
folder **"Acknowledgements"**, named `Acknowledgement - <service name> (<ack_number>).pdf` and linked to
the order. The client downloads it from their dashboard; it is never served at a public URL.

```json
{ "ok": true, "event_id": "…", "result": "processed", "details": { "document_id": 9102 } }
```

When a job is closed, send the acknowledgement **first**, then the `completed` status (§12.5). Since 11 Dec 2026 jobs
usually close with no acknowledgement file, so only `completed` is sent. Once the website has an item as `completed`,
the CRM never sends it a lower status, even if the job is re-opened in the CRM.

### 12.7 `GET /api/integrations/crm/orders?updated_since=…&limit=…&offset=…`

Returns order items changed since a given time, for the one-time backfill and the nightly check.

| Param | Required | Rules |
|---|---|---|
| `updated_since` | yes | ISO 8601, preferably with an offset, e.g. `2026-01-01T00:00:00+05:30`. |
| `limit` | no | 1–1000, default 500. |
| `offset` | no | Default 0. |

```json
{
  "ok": true,
  "updated_since": "2026-01-01T00:00:00+05:30",
  "count": 1,
  "has_more": false,
  "next_offset": null,
  "items": [
    {
      "order_id": "DCF-20261203-0001",
      "order_number": "DCF-20261203-0001",
      "item_id": 312,
      "service_id": 27,
      "service_name": "Trademark Filing",
      "category": "Trademark",
      "amount": "6499.00",
      "currency": "INR",
      "status": "rejected",
      "status_reason": "Upload a clearer copy of the trademark logo",
      "payment_status": "paid",
      "order_status": "rejected",
      "customer": { "name": "Priya Sharma", "phone": "+91 98765 43210" },
      "created_at": "2026-12-03T11:10:02+05:30",
      "updated_at": "2026-12-04T16:32:33+05:30"
    }
  ]
}
```

- One row per order item, oldest `updated_at` first. `updated_at` is the latest of three times:
  the item's last change, the order's last change, and the order's creation.
- Unpaid orders are included; filter on `payment_status: "paid"` when creating jobs.
- Paging: while `has_more` is true, call again with `offset = next_offset` and the same `updated_since`.
- Personal data: name and phone only, as in §3.

### 12.8 Checklist for the CRM side (phase 4)

- [ ] `WEBSITE_API_BASE_URL` and `CRM_TO_WEBSITE_SECRET` set; the secret is identical on both servers.
- [ ] Sign every call per §12.2 immediately before sending; a GET signs its path + query.
- [ ] `event_id` is created when the call is queued; retries reuse it (§12.3).
- [ ] `processed`, `ignored` and `duplicate` all mean done; retry only on `retryable: true` and network errors.
- [ ] Send a status call only when the mapped website status differs from `last_website_status`.
- [ ] On close: upload the acknowledgement first, then send `completed`.
