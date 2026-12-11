# Audit: lead-to-delivery cycle (CRM, as of 4 Dec 2026)

**Scope:** CRM repo `main` at `4eedf8a`, read-only. Production data: only table names (from the
3 Dec backup's file list) so far; the usage counts in §11 wait for approval.
**Legend:** ✅ works · 🟡 partial · ❌ missing · **unknown** = not verifiable from code.

---

## 1. Records & how they link

| Record | Main fields | Who can see / edit | Links to |
|---|---|---|---|
| **Contact** | name, phone (+ `phone_normalized`), email, company, address/city/state/pincode, GSTIN, PAN, CIN, proprietor, `opted_out_marketing`, Instagram/Facebook ids, `last_broadcast_id` | Every account member sees all; agent+ edits (viewer read-only) | account; has conversations, deals, action items, jobs, quotations, invoices, notes, tags, custom fields |
| **Conversation** | channel (whatsapp/instagram/facebook), status (open/pending/closed), `assigned_agent_id`, unread, SLA fields, bot state, CSAT | All members see all | contact (1 contact → 1 thread per channel) |
| **Message** | sender (customer/agent/bot), content, template, status/ticks, `origin` ('website' copies) | via conversation | conversation |
| **Pipeline / stage** | name; stages: name, colour, position | admin+ edits stages (settings) | deals |
| **Deal** | title, **one** value + currency, stage, `status` (active/won/lost), expected close, notes, `assigned_to` (profile id) | members | contact (required), pipeline, stage, conversation, broadcast |
| **Action item** (= "task") | title, description, status (todo/in_progress/review/completed/cancelled), priority, `target_date` + `due_at`, `assignee_id`, creator (`agent_id`), subtasks (JSON), estimated hours, `requires_review`, `source` (manual/team_chat/automation/mcp/recurring/bridge) | All members see all; any member can update (RLS `is_account_member`) | contact, **deal**, **job**, user target; comments; events log |
| **Recurring task rule** | title, assignee, priority, contact, frequency (weekly/monthly/quarterly/yearly), lead days, next due | members | contact; generates action items |
| **Job** (bridge) | service, stage (new → awaiting_client → docs_received → preparing → review → filed → closed / cancelled), reason, assignee, due date, amount, ack number + file, website order/item ids, sync state | viewer+ reads, agent+ edits, admin import | contact, website order item, action items. **No link to a deal.** |
| **Quotation** | number, title, client snapshot, line items + ledger lines, GST split, totals, status, public link, sent/accepted dates | members | contact, **deal**, conversation; converts to invoice |
| **Invoice** | type **proforma** or **tax_invoice**, number/series, items, totals, `status` (…/partially_paid/paid), `paid_amount`, `balance_amount`, `payment_method`, `payment_reference`, `paid_at` | Any member can update (RLS: same account; **no role check**, so viewers too) | contact, quotation, source proforma |
| **Payment** | ❌ **no payments table.** A payment is fields on the invoice (one per invoice). | — | — |
| **Website order** | Not stored in the CRM; jobs keep `website_order_id` + `website_item_id` | — | — |

```
                 ┌──────────── Conversation ── Messages
                 │
   Contact ──────┼──── Deal ── Pipeline/Stage
     │  │  │     │       │
     │  │  │     │       ├── Quotation ── Invoice (proforma → tax invoice, payment fields)
     │  │  │     │       └── Action item
     │  │  │     │
     │  │  └──── Action item ── Job ── (website order item, by id only)
     │  └─────── Job
     └────────── Recurring task rule → Action items

   Deal ✕ Job   (no link)      Invoice ✕ Job   (no link)      Payment = invoice fields
```

**Roles:** `owner > admin > agent > viewer` (one role per user per account). Admin+: settings,
pipelines, templates, imports. Agent+: send messages, create/edit contacts, deals, jobs. Viewer:
read-only in the UI; the database still lets every member update action items and invoices.
`profiles.team` (free text) exists; it isn't used for routing.

**Found while auditing:**
- 🟡 **`action_item_history` doesn't exist in production.** No migration creates it, and it isn't in
  the 3 Dec backup. Yet 6 places write to it: task comments, the quote follow-up cron, the
  recurring-task cron, the legacy orders webhook (2 places) and the bridge's `documents_uploaded`.
  Most ignore the error. **The bridge checks it**, so a `documents_uploaded` that completes an
  open task would fail with a retryable 500 *after* the job moved. The real log table is
  `action_item_events`. To confirm with query Q0.
- Production has tables no migration creates: appointments, calendars, courses, forms, funnels,
  reviews, workflows, task_notifications, account_snapshots, knowledge-base tables. They're
  leftovers; whether they're used is **unknown**.

## 2. Pipelines & stages

- **Default stages in code** (new pipeline): New Lead → Qualified → Proposal Sent → Negotiation → Won.
  Which pipelines production uses: **unknown until Q2**.
- **Won / lost:** 🟡 a deal has `status` active/won/lost with **Mark as won / Mark as lost** buttons.
  The "Won" stage and the won status are separate things. ❌ No **lost reason** field.
- **Multiple services in one deal:** ❌ a deal has one title and one value. Services only appear as
  quotation line items.
- **Currency:** ✅ per deal; account default INR (migration 081). The old default 'USD' is still the
  column default on `deals.currency`.

## 3. Action items vs tasks vs jobs

| | What it is | Screen |
|---|---|---|
| **Action items / tasks** | **One table** (`action_items`). "Task" in code, comments and crons means the same thing. | **My Action Items** (assigned to me), **Team Action Items** (everyone's, by member) |
| **Jobs** | Separate table: one per paid website order item, with a fixed stage list and an acknowledgement upload | **Jobs** (board/list) |

"My" and "Team" are two views of the same records, not duplicates. Jobs and action items overlap
only through `action_items.job_id` (the bridge creates "upload the acknowledgement" and
documents tasks).

- **Assignment:** ✅ any member can create, assign and reassign. Changes are logged in
  `action_item_events`, and the assignee gets an in-app notification.
- **Due dates:** ✅ `target_date` (day) and `due_at` (time). **Priorities:** ✅. **Review step:** ✅
  `requires_review`.
- **Recurring:** ✅ rules (weekly/monthly/quarterly/yearly, lead days) are turned into action items
  by the `task-recurrences` cron. **The cron is off** (below), so 🟡.
- **Reminders / digest:** 🟡 `task-reminders` (every 5 min) and `task-digest` (daily) write in-app
  notifications. Both crons are off.
- **Completion:** ✅ status → completed, `completed_at` stamped. Bridge tasks close automatically
  when the client uploads documents.

## 4. Lead intake (every entry door)

| Door | What gets created | Account | Source recorded? |
|---|---|---|---|
| Website **signup** → `POST /api/webhooks/contacts` | Contact (name, phone, email, company), deduped by phone | ⚠️ **"the first account" (`accounts … limit(1)`)**, not `BRIDGE_ACCOUNT_ID`. Production has 17 accounts. | ❌ |
| Website **paid order** (bridge `order_paid`) | Contact (find/create) + **one job per item**. ❌ **No deal**, no invoice. | ✅ `BRIDGE_ACCOUNT_ID` | jobs: website ids |
| Website **unpaid order** (`order_placed_unpaid`) | One follow-up action item, only if `BRIDGE_UNPAID_LEADS=true` | ✅ | — |
| Website **legacy order payload** (no `schema_version`) | "Action required" tasks | ⚠️ oldest account if none given | — |
| **New WhatsApp number** writes in | Contact (name = WhatsApp profile name) + conversation; fires `new_contact_created` / `first_inbound_message` automations and flows | ✅ by connected number | ❌ |
| Instagram / Facebook DM | Contact + conversation (channel set) | by connection | channel only |
| Meta **lead ads / forms** | ❌ no lead-ads webhook. Production has `forms` / `form_submissions` tables, but no current code uses them. | — | — |
| **Manual** (Contacts screen, CSV import, deal form) | Contact / deal | user's account | ❌ |
| Broadcast reply | flags the broadcast as "replied"; deals can carry `broadcast_id` | — | 🟡 |

- **Duplicates:** ✅ one shared phone matcher (last-8-digit prefilter + strict match), a unique
  index on the normalised phone (migration 022), and a **Merge contacts** API.
- **Lead source:** ❌ contacts have **no source field**. The only traces are the channel,
  `deals.broadcast_id` and job website ids.

## 5. Lead routing & work assignment

- **Auto-assignment:** 🟡 only as an automation step **"Assign conversation"** with true round-robin
  over *online* members (`last_routed_at`). No rules by team or service. Jobs and deals are never
  auto-assigned.
- **Agent status:** online / busy / offline (migration 078). Round-robin uses online only.
- **SLA monitor** (`sla-monitor`, every 5 min): an open/pending conversation whose last client
  message has gone unanswered by a person for longer than `sla_threshold_minutes` (default 30) is
  marked `sla_breached_at`, and **`sla_breach` automations run**. Those can message the client or
  reassign, depending on how they're built. The cron is off.
- **Teams:** `profiles.team` text only; no team objects, no team leads, no per-team queues.

## 6. Payments

| | Status |
|---|---|
| Website payments → CRM | 🟡 only as the `order_paid` event (payment id, amount, time). **It isn't stored**; it only creates jobs. No invoice or payment record in the CRM. |
| Offline payment (UPI/bank/cash/cheque) | 🟡 **Record payment** on an invoice: amount, method (default `upi`), reference, notes, date. Recording on a **proforma** creates the **tax invoice** automatically. |
| Proof upload | ❌ |
| Duplicate UTR guard | ❌ none |
| Partial payments | 🟡 status `partially_paid` + `balance_amount`. **A second payment overwrites `paid_amount` instead of adding to it.** There's one payment slot per invoice, and no payment history. |
| Refunds | ❌ (website refunds only reach the CRM as `order_cancelled` → job cancelled) |
| Who can record | Any account member (RLS), including viewers |
| Quotations / invoices | ✅ GST (CGST/SGST/IGST), series numbering per firm and period, ledgers, PDF, public link, send by WhatsApp/email, revert. **The website issues its own receipts/invoices**, so the same sale can be numbered in two systems; no link between them. |

## 7. Deal ↔ job handover

- ❌ Winning a deal creates **no** job, and a job has no `deal_id`.
- 🟡 Jobs can be created by hand (`POST /api/jobs`, agent+), but the API requires a
  `website_order_id`. There's no "offline job" without a website order.
- ❌ **Offline jobs get no client updates.** Client WhatsApps for status changes come only from the
  website (§12.5 of the contract), for website order items.

## 8. Automations, flows, scheduled jobs

**Automation triggers offered in the builder:** new message, first inbound message, keyword, new
contact, conversation assigned, tag added, time-based, SLA breach.
- ✅ fired by the app: new message, first inbound, keyword, new contact (WhatsApp webhook), SLA breach (cron).
- ❌ **never fired by the app:** **conversation assigned, tag added, time-based**. Automations built on
  them don't run (only a manual "run" endpoint can fire them).

**Automation steps:** send message, send template, add/remove tag, assign conversation (round-robin),
update contact field, create deal, send webhook, close conversation, AI generate, trigger flow,
create task. Conditions: tag, contact field, message content, time of day.

**Flows (chatbot):** triggers keyword, first inbound message, manual.

**Scheduled jobs.** All are **OFF in production**: `CRON_SECRET` is unset, so the in-process
scheduler doesn't start. With `CRON_JOBS` set, only the listed ones run.

| Job | Schedule | Does | Can message clients? |
|---|---|---|---|
| sla-monitor | 5 min | marks SLA breaches, runs `sla_breach` automations | **Yes, via automations** |
| broadcast-reaper | 5 min | marks stuck broadcasts halted (never sends) | No |
| task-reminders | 5 min | in-app reminders for due tasks | No |
| task-digest | daily 09:00 IST | in-app daily task digest | No |
| quote-followups | daily 10:00 IST | follow-up tasks for unanswered quotations | No |
| task-recurrences | daily 00:05 IST | creates recurring action items | No |
| bridge-outbox | 1 min | retries CRM → website status/ack calls | Indirectly: the website messages the client when a status changes |
| bridge-reconcile | daily 02:00 IST | flags jobs out of step with the website (task to owner) | No |

Active automation/flow counts: **Q8**.

## 9. Notifications

**To clients**

| Sender | When |
|---|---|
| Staff in the inbox | manual replies/templates |
| Automations / flows | per their triggers (incl. SLA breach if built so) |
| Broadcasts | when started |
| Quotation / invoice **Send via WhatsApp / email** | manual |
| STOP/START opt-out confirmation | automatic reply |
| **Website** | order/payment/status WhatsApps (incl. statuses changed from the CRM via §12.5) |

**To staff:** in-app notifications (task assigned, comment/mention, team chat, conversation
assigned by flow handoff, task reminders/digest, quotation accepted, and client WhatsApp
messages; see docs/notifications.md). ❌ No staff email or WhatsApp
alerts. Email exists only for sending quotations/invoices to clients.

**Duplicate-message risks**
- 🟡 Status changes: the website only messages when the client-visible status changes, and the
  CRM only calls when the mapped status differs, so normally there's one message. If someone
  changes status **in the website admin and in the CRM**, the client gets each change.
- 🟡 An `sla_breach` automation that messages clients, once the scheduler is on, could double up
  with staff replies.
- Website copies (`whatsapp_sent`) are insert-only and never resent ✅.

## 10. Screens & daily use

Inbox · Contacts · Pipelines · My Action Items · Team Action Items · Jobs · Billing (quotations,
proforma/tax invoices, clients, ledgers, series) · Broadcasts · Automations · Flows · Knowledge
bases · Team chat · Attendance · Dashboard · Settings.

- ❌ **No single "my work today"** view. A person checks Inbox (assigned chats), My Action Items
  and Jobs (filter by assignee) separately.
- **Dashboard:** active conversations, new contacts today, open deal value, messages sent today,
  pipeline analytics.
- **Targets / KPIs:** `kpi_targets` (tasks on time, deals won, quotes sent/accepted…), user
  targets (weekly/quarterly), estimated hours.
- **Attendance / time:** WAM shifts and breaks with reports (migration 073).
- ❌ No report for jobs (throughput, overdue, by service), revenue by service, or renewals.

## 11. Usage data (pending approval)

Not run yet. Queries are listed at the end of this file.

## 12. Gaps vs the target cycle

| Step | Exists | Missing / confusing | Smallest fix | Effort |
|---|---|---|---|---|
| **Lead in** | Contacts from WhatsApp, IG/FB, website signup, manual | No source field; signup webhook picks an arbitrary account | Add `contacts.source` + fill it at every door; use `BRIDGE_ACCOUNT_ID` in the signup webhook | ½ day |
| **Deal** | Pipelines, stages, won/lost buttons | No lost reason; one value per deal; "Won" stage vs won status | `lost_reason` + "won/lost" stages driving status | ½–1 day |
| **Follow-ups** | Action items linked to contact/deal, reminders, recurring | Reminder crons off; assign/tag/time triggers never fire | Turn on the task crons via `CRON_JOBS`; fire `conversation_assigned` + `tag_added` where they happen | ½ day |
| **Payment (website)** | `order_paid` → jobs | Payment not stored; no CRM invoice; no deal | Store the website payment on the job(s) (amount, payment id, paid_at); optionally mark the linked deal won | 1 day |
| **Payment (offline)** | Record payment on invoice; proforma → tax invoice | One payment per invoice (2nd overwrites), no proof, no duplicate-UTR guard, viewers can record | `payments` table (invoice, amount, mode, UTR unique per account, date, proof file); invoice totals from payments; agent+ only | 2–3 days |
| **Job(s)** | Website order items → jobs | No jobs from offline deals; no `deal_id` | `jobs.deal_id`; allow jobs without website order (`source = offline`); "Create jobs" on a won deal / paid invoice | 1–2 days |
| **Action items per stage** | Bridge creates ack/docs tasks | No per-service checklist or per-stage task templates | Stage task templates by service category | 2 days |
| **Close with acknowledgement** | ✅ ack upload closes the job and goes to the website | Offline jobs: client not informed | Send a CRM WhatsApp template on close for offline jobs (only when not a website item) | ½–1 day |
| **Renewal reminder** | Recurring task rules (manual setup) | Nothing created from a closed job (e.g. GST monthly, ITR yearly) | On job close, offer "renew in N months" → recurring rule or dated task | 1 day |
| **Reports** | Dashboard, KPI targets, WAM | No job/service/revenue/renewal reports | Jobs report (by stage/service/assignee, overdue, time to close) | 1–2 days |

Confusing or duplicated: **"tasks" = action items** (one table, two names); `/quotations` is only a
redirect to `/billing`; deal **stage "Won"** vs **status won**; two invoice numbering systems
(website and CRM).

## 13. Risks & quick wins

**Risks**
1. **Website signups land in "the first account"** (`limit(1)` with no order) out of 17. They may
   be going to a different account than staff work in. Q1 checks this.
2. **`action_item_history` is missing.** The bridge's `documents_uploaded` fails with a 500 after
   moving jobs, whenever an open task exists for that job; the other writers silently lose history.
3. **Viewers can record payments and edit action items** (RLS allows any member; no role check).
4. **Partial payments overwrite** each other; no payment history or duplicate-UTR guard.
5. **Turning the scheduler on without `CRON_JOBS`** starts every job, including `sla-monitor`,
   which can message clients through `sla_breach` automations.
6. Three automation triggers look available but never fire, so staff may rely on automations that
   don't run.

**Top 5 quick wins (≤ 1 day each)**
1. Signup webhook: use `BRIDGE_ACCOUNT_ID` (or one fixed account), and add `contacts.source`
   filled at each door. *(½ day)*
2. Point the 6 `action_item_history` writes at `action_item_events`, or add that table, so the
   bridge can't fail on it. *(2–3 hours)*
3. Recording payments: agent+ only, and refuse a reference/UTR already used in the account.
   *(½ day)*
4. Turn on the task crons only: `CRON_SECRET` + `CRON_JOBS=task-reminders,task-digest,task-recurrences,quote-followups,bridge-outbox,bridge-reconcile`
   (not `sla-monitor` until its automations are reviewed). *(settings + 1 hour of checks)*
5. Fire `conversation_assigned` and `tag_added` automations where assignment and tagging happen
   (or hide them, and time-based, in the builder). *(½ day)*

---

## Appendix: queries proposed for §11 (not run)

All are **read-only aggregates on production** returning counts only: no names, phones or ids.
`ACC` = `55b1728f-b476-436e-9bee-755ea3959ecc` (the bridge account).

```sql
-- Q0  does action_item_history exist?
select to_regclass('public.action_item_history') as action_item_history;

-- Q1  contacts per account (top 5) and contacts created in the last 30 days per account (is signup going elsewhere?)
select (account_id = 'ACC') as is_main_account, count(*) as contacts,
       count(*) filter (where created_at > now() - interval '30 days') as last_30_days
from contacts group by 1;

-- Q2  pipelines and stages with deal counts by status (main account)
select p.name as pipeline, s.position, s.name as stage, d.status, count(d.id) as deals
from pipelines p join pipeline_stages s on s.pipeline_id = p.id
left join deals d on d.stage_id = s.id
where p.account_id = 'ACC' group by 1,2,3,4 order by 1,2;

-- Q3  contacts created per month, last 6 months (main account)
select date_trunc('month', created_at)::date as month, count(*) from contacts
where account_id = 'ACC' and created_at > now() - interval '6 months' group by 1 order by 1;

-- Q4  deals: won/lost/active counts and average age (days) of active deals
select status, count(*), round(avg(extract(epoch from now() - created_at)/86400)) as avg_age_days
from deals where account_id = 'ACC' group by 1;

-- Q5  action items: status x overdue x linked record x assignee role, and by source
select a.status,
       (a.status not in ('completed','cancelled') and a.target_date < current_date) as overdue,
       case when a.job_id is not null then 'job' when a.deal_id is not null then 'deal'
            when a.contact_id is not null then 'contact' else 'none' end as linked_to,
       p.account_role, count(*)
from action_items a left join profiles p on p.user_id = a.assignee_id
where a.account_id = 'ACC' group by 1,2,3,4 order by 1,2,3,4;
select source, count(*) from action_items where account_id = 'ACC' group by 1;

-- Q6  jobs per stage, overdue, website-linked or not
select stage, (due_date < current_date and stage not in ('closed','cancelled')) as overdue,
       (website_item_id is not null) as website_item, count(*)
from jobs where account_id = 'ACC' group by 1,2,3;

-- Q7  quotations and invoices per month (6 months); invoices with a recorded payment, by method
select 'quotation' as doc, date_trunc('month', created_at)::date as month, count(*) from quotations
 where account_id = 'ACC' and created_at > now() - interval '6 months' group by 1,2
union all
select invoice_type, date_trunc('month', created_at)::date, count(*) from invoices
 where account_id = 'ACC' and created_at > now() - interval '6 months' group by 1,2 order by 1,2;
select payment_method, status, count(*) from invoices
 where account_id = 'ACC' and paid_at is not null group by 1,2;

-- Q8  automations and flows: active vs inactive, by trigger
select 'automation' as kind, trigger_type, is_active, count(*) from automations where account_id = 'ACC' group by 1,2,3
union all
select 'flow', trigger_type, (status = 'active'), count(*) from flows where account_id = 'ACC' group by 1,2,3;

-- Q9  active users per role in the last 30 days (sent a message, or created/completed an action item)
select p.account_role, count(distinct p.user_id) as active_users
from profiles p
where p.account_id = 'ACC' and (
  exists (select 1 from messages m where m.sender_id = p.user_id and m.created_at > now() - interval '30 days')
  or exists (select 1 from action_items a where (a.agent_id = p.user_id or a.assignee_id = p.user_id)
             and a.updated_at > now() - interval '30 days'))
group by 1;
```

**How they'd run:** SQL Editor by you, or by me through the service-role REST API. Over REST I'd
read only the columns these queries use (ids, dates, statuses, roles, no names/phones/messages
text) and count locally; nothing would be written or printed beyond the counts.
