# Deccan Filings — Website ↔ CRM Bridge Plan (for Claude Code)

> **Goal:** staff update a filing in **one place (the CRM)**. The website order status, the client's dashboard and the client's WhatsApp update automatically. Client actions on the website (payment, document upload) show up in the CRM automatically. No more end-of-day double entry.
>
> **Two repos, two databases — both stay as they are for now:**
> | | Website / client portal | CRM |
> |---|---|---|
> | Repo | `jash2129/public-final-dcf-` (private). `deccanfilings-alt/Decccan-Filings` is empty — do not use it | `deccanfilings-alt/crm-_-final` (private) |
> | Hosting | Hostinger (verify which branch deploys) | Hostinger Node app at `crm.deccanfilings.com`, **auto-deploys from `main` on every push**, started by `server.js` |
> | Stack | React + Vite, Express (`server.ts`), MySQL on Hostinger (`server/db.ts`) | Next.js app router, Supabase Postgres. `vercel.json` crons **do not run on Hostinger** (see Phase 3) |
> | Owns (master copy) | Orders, order items, payments (Razorpay), invoices, client uploads, client logins | Contacts, WhatsApp chats, **jobs + stages**, tasks, staff, reports |
>
> **Shared key:** website `orders.id` + `order_items.id`. **One job in the CRM = one order item on the website** (one service the client bought).
>
> Paths and line numbers below were taken from the code on 2 Dec 2026. **Verify each path before editing** — the website repo was renamed and has new commits; adapt to what you find and note differences in the report.

---

## 0. Rules for the agent

1. In **each** repo: `git checkout -b feat/crm-bridge` (CRM: branch from `main`, not `mcp-tools`). Never commit to `main`. **Do not push** unless sv says so. ⚠️ **Pushing or merging to the CRM's `main` deploys to production immediately** (Hostinger auto-deploy) — never do it as part of this task.
2. Small commits per step (`bridge(web): …`, `bridge(crm): …`).
3. After each phase:
   - Website: `npm install && npm run lint && npm run build` must pass.
   - CRM: `npm install && npm run typecheck && npm run lint && npm test` must pass (vitest).
4. **Do not change** Razorpay logic, pricing, coupons, auth/login flows, or existing WhatsApp templates, except where a step says so.
5. **Never log or commit secrets.** All secrets come from env vars. Add new vars to `.env.example` / `.env.local.example` with empty values and a comment.
6. All database changes are **additive** (new tables/columns). No drops, no renames. CRM: new migration files `supabase/migrations/080_…sql` onward. Website: follow the existing `CREATE TABLE IF NOT EXISTS` / `SHOW COLUMNS … ALTER TABLE` pattern in `server/db.ts`.
7. Everything new must be **idempotent**: the same event delivered twice must not create two jobs or send two WhatsApp messages.
8. Anything marked **[HUMAN]** is for sv — list it in the final report, don't do it.
9. At the end write `BRIDGE_REPORT.md` in **both** repos: changes, env vars, tests run, [HUMAN] checklist.

---

## 1. The model (read before coding)

### 1.1 Job stages (CRM) and how they map to the website

Website statuses today (`server/models/order.model.ts`): `placed | in_progress | completed | rejected` (`rejected` is shown to clients as **"Action Required"**). Status is **per order item** since 1 Dec (`order_items.status`), rolled up to `orders.status`.

| CRM job stage (new) | Meaning | Website item status sent |
|---|---|---|
| `new` | Paid, not started | `placed` |
| `awaiting_client` | Waiting for client documents / info | `rejected` (Action Required) + `reason` |
| `docs_received` | Client sent everything | `in_progress` |
| `preparing` | Staff preparing (Tally / Winman) | `in_progress` |
| `review` | TL review | `in_progress` |
| `filed` | Submitted on govt portal, waiting for acknowledgement | `in_progress` |
| `closed` | **Acknowledgement uploaded** — work done | `completed` |
| `cancelled` | Cancelled / refunded | *(not sent — website has no cancelled status; log a warning)* |

Put this mapping in **one shared constant** in each repo (CRM: `src/lib/jobs/stages.ts`; website: `server/integrations/crm/statusMap.ts`) with tests.

### 1.2 Who sends WhatsApp to the client
**The website already sends WhatsApp on every status change** (`triggerStatusChangeNotification` in `server/services/order.service.ts` → `notification.service.ts` templates). Keep that as the **only** sender of status messages. The CRM must **not** send its own status message for the same change. The CRM keeps sending conversational messages and document requests as today.

Because several CRM stages map to the same website status (`docs_received`, `preparing`, `review`, `filed` → `in_progress`), the website must **only notify when the website status actually changes**, so the client isn't spammed on every internal stage move. Check `updateOrderItemStatus` does this; if not, add a guard (no notification when old status == new status).

### 1.3 Loop prevention
- A change that came **from the CRM** must not be echoed back to the CRM by the website (and vice versa).
- Every bridge call carries `origin: "crm"` or `origin: "website"` and an `event_id` (UUID). Each side stores processed `event_id`s and ignores repeats.

---

## 2. Security of the bridge (both directions)

- **Website → CRM** already uses `Authorization: Bearer ${WEBHOOK_SECRET}` (`server/services/auth.service.ts` → CRM `src/app/api/webhooks/contacts` and `…/orders`). Keep it, but on the CRM side replace the plain `!==` comparison with a **constant-time compare** (`timingSafeEqual`, see the pattern in `src/app/api/cron/task-recurrences/route.ts`).
- **CRM → Website** (new): **HMAC-SHA256** signature.
  - Headers: `X-DF-Timestamp` (unix seconds), `X-DF-Signature` = hex HMAC of `${timestamp}.${rawBody}` with secret `CRM_TO_WEBSITE_SECRET`.
  - Website rejects if timestamp is older than 5 minutes, signature mismatch (constant-time), or `event_id` already processed.
- New env vars:
  - Website: `CRM_ORDERS_WEBHOOK_URL` (e.g. `https://<crm-domain>/api/webhooks/orders`), `CRM_TO_WEBSITE_SECRET` (min 32 chars). Existing: `CRM_WEBHOOK_URL`, `WEBHOOK_SECRET`.
  - CRM: `WEBSITE_API_BASE_URL` (e.g. `https://deccanfilings.com`), `CRM_TO_WEBSITE_SECRET` (same value as website). Existing: `WEBHOOK_SECRET`.
- **Fix existing filter injection** in CRM `src/app/api/webhooks/orders/route.ts`: it builds `.or(\`description.ilike.%${idOrNumber}%…\`)` from request data. Replace those lookups with the new `jobs` table (exact match on `website_order_id` / `website_item_id`).

**[HUMAN]** Generate `CRM_TO_WEBSITE_SECRET` (PowerShell: `$b=New-Object byte[] 48;[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b);($b|%{'{0:x2}' -f $_}) -join ''`) and set it in Hostinger `.env` **and** the CRM's env (Vercel or server). Set `CRM_ORDERS_WEBHOOK_URL` and `WEBSITE_API_BASE_URL`.

---

## Phase 1 — CRM: jobs table + basic Jobs screen

### 1.1 Migration `080_jobs.sql`
Table `public.jobs`:
- `id uuid pk default gen_random_uuid()`
- `account_id uuid not null references accounts(id) on delete cascade`
- `contact_id uuid references contacts(id) on delete set null`
- `website_order_id text not null`, `website_item_id integer` (nullable for whole-order jobs)
- `service_name text not null`
- `stage text not null default 'new'` with CHECK in the 8 stages above
- `assignee_id uuid references profiles(user_id) on delete set null`
- `due_date date`
- `amount numeric(12,2)`, `currency text default 'INR'`
- `ack_number text`, `ack_file_path text` (Supabase storage path, **private** bucket), `closed_at timestamptz`
- `last_website_status text`, `last_synced_at timestamptz`, `sync_error text`
- `created_at`, `updated_at` timestamptz default now()
- `UNIQUE (account_id, website_order_id, website_item_id)`
- Indexes: `(account_id, stage)`, `(account_id, assignee_id, stage)`, `(account_id, due_date)`
- **RLS** like other account-scoped tables (members of the account can read/write their account's jobs) — copy the policy style from `032_action_items.sql` / `066_fix_rls_policies…`.

Table `public.job_events` (history/audit): `id, job_id, actor_id (nullable), event_type, from_stage, to_stage, details jsonb, created_at`.

Add nullable `job_id uuid references jobs(id) on delete set null` to `action_items` so tasks can belong to a job.

Private storage bucket `job-acknowledgements` (not public; account-scoped RLS on `storage.objects`, same style as `023_chat_media.sql` but **public = false**).

### 1.2 Jobs screen `src/app/(dashboard)/jobs/page.tsx`
Keep it simple and consistent with existing UI components (shadcn/base-ui in `src/components`):
- **Board view** (columns = stages) and **list view**; filters: stage, assignee, service, overdue, "My jobs".
- Card shows: client name, service, order number, assignee, due date (red if overdue).
- **Job drawer**: change stage (buttons), assign, due date, notes, link to the contact's WhatsApp conversation, link to the website order (`${WEBSITE_API_BASE_URL}/admin/orders/<id>` or whatever the admin route is — verify), history (`job_events`).
- **Moving to `closed` requires uploading the acknowledgement file** (PDF/image, ≤ 10 MB) and an optional ack number. Block the move otherwise.
- Moving to `awaiting_client` requires a short **reason** (sent to the website, shown to the client).
- Add "Jobs" to the dashboard sidebar.

### 1.3 Server actions / API
`src/app/api/jobs/…` (or server actions — follow the repo's existing pattern): list, get, update stage, assign, upload ack. Every stage change:
1. updates `jobs`,
2. writes `job_events`,
3. **enqueues** an outbox event for the website (Phase 3) — never calls the website inline in the request.

Tests (vitest): stage transition rules (can't close without ack; reason required for `awaiting_client`), mapping table, RLS-safe queries.

---

## Phase 2 — Website → CRM events

Extend the CRM endpoint `src/app/api/webhooks/orders/route.ts` (keep existing behaviour working) to accept these events. All payloads include `event_id`, `origin: "website"`, `order_id`, and where relevant `item_id`.

| Event | Sent by website when | CRM does |
|---|---|---|
| `order_paid` | Payment verified (`POST /api/orders/:id/pay/verify` in `server/routes/order.routes.ts`) **or** Razorpay webhook marks paid (`processWebhook` in `server/services/payment.service.ts`) — whichever happens first; idempotent | Find/create contact (reuse `findExistingContact` + `canonicalPhone`), create **one job per order item** (stage `new`, amount, service name). Skip if job exists (unique key). |
| `documents_uploaded` | Client uploads a document with an `order_id` (`POST /api/documents` in `server/routes/document.routes.ts`) | If job is `awaiting_client` or `new` → move to `docs_received`; complete open tasks for that job (existing CASE A behaviour, but matched by `job_id`, not text search). Notify assignee (existing CRM notifications). |
| `item_status_changed` | An **admin changes status on the website admin panel** (`PATCH /admin/orders/:order_id/items/:item_id/status` and `/admin/orders/:order_id/status` in `server/routes/admin.routes.ts`) and `origin` is not `crm` | Move job to the matching stage (`placed→new`, `rejected→awaiting_client`, `in_progress→preparing` unless already later, `completed→closed` but flag `ack missing` as a task). Keeps both sides aligned during the transition period. |
| `order_placed_unpaid` *(optional, behind flag `BRIDGE_UNPAID_LEADS=true`)* | Order created but not paid within 2 h | Create a follow-up task for sales. |

Website side implementation:
- New module `server/integrations/crm/` with `client.ts` (signed/bearer POST), `events.ts` (builders), `outbox.ts`.
- **Do not call the CRM inline** in request handlers — write to an **outbox** (Phase 3) and return.
- Keep `syncContactToCRM` as is.

---

## Phase 3 — Reliable delivery (outbox) in both repos

### Website (MySQL) table `integration_outbox`
`id BIGINT AI PK, event_id CHAR(36) UNIQUE, direction VARCHAR(20) ('to_crm'), event_type VARCHAR(50), payload JSON, status VARCHAR(20) ('pending'|'sent'|'failed'), attempts INT, next_attempt_at DATETIME, last_error TEXT, created_at, sent_at`.
Table `integration_inbox_events`: `event_id CHAR(36) PK, source VARCHAR(20), received_at` (for idempotency of incoming CRM events).

Worker: in `server.ts`, a `setInterval` every 30 s (guarded so only one run at a time) sends due `pending` rows, exponential backoff (30 s, 1 m, 5 m, 15 m, 1 h … max 10 attempts) then `failed`. Admin page or simple admin API `GET /api/admin/integration/outbox?status=failed` + "retry" action.

### CRM (Supabase) tables `integration_outbox` + `integration_inbox_events`
Same shape (uuid ids, jsonb payload). Worker: new cron route `src/app/api/cron/bridge-outbox/route.ts` protected exactly like the existing cron routes (`Authorization: Bearer ${CRON_SECRET}`, `timingSafeEqual`).

**Important — scheduling on Hostinger:** the CRM runs on Hostinger via `server.js`, which has **no scheduler**, and `vercel.json` crons only work on Vercel. That means the **existing** cron routes (`sla-monitor`, `task-reminders`, `task-recurrences`, `task-digest`, `quote-followups`, `broadcast-reaper`) are probably **not running in production today**. Fix this for all of them, not just the bridge:
- Add a small in-process scheduler started from `server.js` **only in production** (e.g. `node-cron`, or `setInterval`), which calls each cron route over HTTP on `http://127.0.0.1:${port}` with the `CRON_SECRET` header, using the schedules from `vercel.json` plus: `bridge-outbox` every minute, `bridge-reconcile` daily 02:00 IST.
- Guard against overlapping runs (skip if the previous run of the same job is still running).
- Keep `vercel.json` in sync so moving to Vercel later still works.
- Log one line per run (job, duration, ok/error) — no payloads.
- Report in `BRIDGE_REPORT.md` that this also turns on the existing crons, so sv can warn the team (reminders/digests may suddenly start arriving).

**[HUMAN]** Make sure `CRON_SECRET` is set in the Hostinger env for the CRM. Alternative if sv prefers: Hostinger hPanel **Cron Jobs** or a free external scheduler calling the same URLs with the header — then skip the in-process scheduler.

---

## Phase 4 — CRM → Website (the missing direction)

### 4.1 New website endpoints (HMAC-protected, section 2)
Mount under `server/routes/integration.routes.ts` at `/api/integrations/crm` (raw body needed for HMAC — use `express.raw` on these routes like the Razorpay webhook does):

1. `POST /api/integrations/crm/order-items/status`
   Body: `{ event_id, origin: "crm", order_id, item_id, status, reason? }`
   → validate status ∈ `placed|in_progress|completed|rejected`, call existing `orderService.changeOrderItemStatus(orderId, itemId, status)` (this keeps the roll-up and the **existing WhatsApp notification**), store `reason` so the client sees it (add nullable `status_reason` column to `order_items` if none exists and show it in the client dashboard order view for "Action Required").
   → **Do not** enqueue an event back to the CRM (origin is `crm`).
2. `POST /api/integrations/crm/orders/:order_id/acknowledgement` (multipart)
   Fields: `event_id, item_id, ack_number?` + `file`
   → save as a document for that order's user in folder **"Acknowledgements"** (use the same document storage and table as client uploads, **private**, downloadable only via the authenticated route), so the client can download it from their dashboard.
3. `GET /api/integrations/crm/orders?updated_since=ISO` → for reconciliation (Phase 5): returns `order_id, item_id, status, payment_status, updated_at`. HMAC-signed GET (sign `${timestamp}.` + path+query).

### 4.2 CRM side
When a job changes stage → enqueue `item_status` event (only if the **mapped website status differs** from `last_website_status`). When a job moves to `closed` → enqueue the acknowledgement upload first, then the `completed` status. Update `last_website_status`, `last_synced_at`, `sync_error` from responses. Show a small "Synced ✓ / Sync failed (retrying)" badge on the job card.

### 4.3 Website admin during transition
Add env flag `CRM_IS_SOURCE_OF_TRUTH` (default `false`). When `true`: website admin status controls show "Managed in CRM" and are read-only (admins can still override with a confirm dialog that says it will be overwritten). **[HUMAN]** sv flips this to `true` once staff are trained.

---

## Phase 5 — Backfill + reconciliation

### 5.1 One-time backfill script (CRM repo) `scripts/backfill-jobs-from-website.ts`
- Calls the website `GET /api/integrations/crm/orders?updated_since=2026-01-01` (signed).
- For every **paid** order item with status `placed | in_progress | rejected` → create a job (stage `new` / `preparing` / `awaiting_client`) if not exists. `completed` items → create as `closed` with `ack_file_path = null` and an event note "imported — acknowledgement not on file".
- `--dry-run` flag prints counts only. **Run dry-run first.**

### 5.2 Nightly reconciliation (CRM cron `bridge-reconcile`, 02:00 IST)
- Pull website statuses updated in the last 48 h; compare with each job's mapped status.
- Mismatches → create **one** summary action item for the account owner ("Bridge: N orders out of sync") listing order numbers, and set `sync_error` on those jobs. Do not auto-fix silently.

---

## Phase 6 — Tests & local end-to-end check

1. **Unit tests**
   - CRM (vitest): stage rules, mapping, HMAC signing (known vector), outbox backoff, idempotency (same `event_id` twice → one job).
   - Website: add a minimal test runner if none exists (`vitest` dev dependency) or `tsx` test scripts under `scripts/tests/` — cover HMAC verify (valid / bad signature / expired timestamp / replay), status mapping, no-echo rule.
2. **Local end-to-end** (document the exact steps in `BRIDGE_REPORT.md`):
   - Run website (`npm run dev`, port A) against a **local/test MySQL**, and CRM (`npm run dev`, port B) against a **Supabase test project or local Supabase** — never the production databases.
   - Create a test client → place order with 2 services → mark paid (Razorpay test mode or a dev-only route guarded by `NODE_ENV!=='production'`) → 2 jobs appear in CRM.
   - Upload a document on the website → job moves to `docs_received`.
   - Move job through stages in CRM → website item status changes only at the mapping boundaries; check the WhatsApp notification is triggered once per real status change (mock the WhatsApp sender in dev).
   - Close job with ack PDF → client dashboard shows status **Completed** and the acknowledgement in "Acknowledgements".
   - Stop the website, change stages in CRM → outbox retries → start website → events delivered in order.
   - Send the same event twice → no duplicate.
3. Both repos: lint, typecheck, build, tests pass.

---

## Out of scope (do NOT build now)
- Merging the two databases (MySQL → Supabase) — later project.
- Compliance calendar / recurring jobs per client entity — next plan.
- Billing changes, past-orders import, tracking, document vault / office-server sync.
- Any change to Razorpay, coupons, pricing.

---

## [HUMAN] checklist for sv (copy into both reports)
- [ ] Generate `CRM_TO_WEBSITE_SECRET`; set it in **both** environments; set `CRM_ORDERS_WEBHOOK_URL` (website) and `WEBSITE_API_BASE_URL` (CRM)
- [ ] Confirm `CRON_SECRET` is set for the CRM on Hostinger and that the scheduler (or hPanel cron) is firing — check logs for one run of each job
- [ ] Warn the team that existing CRM reminders/digests may start arriving once the scheduler is live
- [ ] Deploy the CRM by merging `feat/crm-bridge` into `main` only after testing (merge = production deploy). Stop dual-pushing to `mcp-tools`; use `main` + feature branches only
- [ ] Create the private `job-acknowledgements` bucket in the **production** Supabase (migration does it — verify it is **not public**)
- [ ] Back up both databases before deploying (Hostinger phpMyAdmin export; Supabase backup)
- [ ] Deploy CRM first (migrations + endpoints), then website; then run backfill **dry-run**, review counts, run for real
- [ ] Watch the outbox for failed events for the first 3 days
- [ ] Train TLs (Srija, Renuka, Anjum) on the Jobs board; then set `CRM_IS_SOURCE_OF_TRUTH=true` on the website
- [ ] Tell staff: "From <date>, update status only in the CRM. If it's not in the CRM, it didn't happen."