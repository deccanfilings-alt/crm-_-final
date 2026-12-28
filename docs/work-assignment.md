# Who gets the work: "Handled by" and "To assign"

Agreed with sv on 7 Dec 2026.

## The rule

Every client has a **Handled by**: the staff member who looks after them and does their work.
Nobody sits in between.

- **Existing client** (Handled by set): their new work goes straight to that person.
  - Website orders: the jobs are assigned to them when the order is paid.
  - Recurring tasks (monthly GST, yearly ITR…): a rule with nobody named goes to them.
  - A job or action item made for the client without picking anyone goes to them.
- **New client** (Handled by empty), from ads, referrals, the website or walk-ins:
  their work waits in **To assign** for the front office.
  - When the front office assigns the client's first job or action item to someone (other than
    themselves), that person becomes the client's **Handled by**. From then on, it's an existing client.
  - A task you make for yourself (e.g. "call this lead") doesn't claim the client.
- Handled by is never changed automatically once set. Change it on the client (**Edit**).
  Team Members and up can change it.

## Where it shows

| Where | What |
|---|---|
| **Contacts → client → Edit** | Handled by, Source (Ads / Referral / Website / Existing client / Walk-in / Other), Referred by |
| Client page, under the name | "Handled by Ravi · Referral (from Mehta)" |
| **Work → To assign** | Open jobs nobody has (oldest first) and new clients from the last 90 days nobody handles; assign in one click |
| Workspace app, **Working on** | A person's own jobs, which now include their clients' website orders automatically |

## Database

Migration 092 adds `contacts.handled_by` (→ `profiles.user_id`, cleared if the person is removed),
`contacts.source` and `contacts.referred_by`. Undo: `supabase/undo/092_contacts_handled_by.undo.sql`.
The code works before 092 is applied: nothing is auto-assigned, the new client list says it's waiting
for the update, and the contact form saves without the new fields.

Code: `src/lib/contacts/handled-by.ts`; `src/lib/bridge/handlers.ts` (website orders);
`src/app/api/cron/task-recurrences` (recurring); `src/app/api/jobs`, `src/app/api/action-items`
(defaults and claiming); `src/app/api/to-assign`, `src/app/(dashboard)/to-assign`.

## Bulk Handled by (8 Dec 2026)

**Contacts → Set Handled by** (Team Leaders and owners only; also in the bar when rows are ticked).

1. **Choose the clients:** the ticked rows, or everyone matching the filters: Source (or "not recorded"), Tag,
   Last activity ("chatted or bought in the last 3/6/12/24 months", or "nothing in 12/24 months") and Handled by
   now (empty, already someone, either). "Chatted" = the client wrote to us; "bought" = a job or an invoice
   (not draft or cancelled).
2. **Choose who:** one person, or each client's **suggested handler** = the person on their most recent job or chat,
   if still in the team. Clients with no such history are left out. Suggestions are only ever applied by a person.
3. **Check how many** shows the count first: "Set Handled by = Renuka for 214 clients?", how many were skipped and
   why, the split per person for suggestions, and the first 25 names.
4. **Confirm.** Clients who already have a handler are skipped unless **Replace existing handlers** is ticked. If
   anything changed since the check, the CRM shows the new numbers and asks again.

Every bulk action is one **batch**, listed under **Recent bulk changes** with an **Undo** button (also in the
confirmation message). Undo puts each client back to the handler they had before, except clients someone has
changed since (those are kept and counted). A handler who has left the team comes back as empty.

**The log:** every change of Handled by, however it was made (Edit, bulk, suggestions, undo, automatic claims,
website orders), is recorded by a database trigger: when, who, old → new, how, and the batch. Team Leaders and
owners see it with **history** next to "Handled by" on the client.

**Past-records import:** see "Import Handled by" below. It goes through the same
`apply_contact_handler_batch` with source `import`, so an import is one batch, logged and undoable the same way.

Database: migration 093 (`contact_handler_batches`, `contact_handler_changes`, the log trigger,
`apply_contact_handler_batch`, `undo_contact_handler_batch`; service role only). Undo:
`supabase/undo/093_contact_handler_log.undo.sql`. Before 093 is applied, the preview works, applying says the
update is needed, and nothing is logged. Code: `src/lib/contacts/bulk-handler.ts`,
`src/app/api/contacts/bulk-handled-by`, `src/app/api/contacts/handler-batches`,
`src/components/contacts/bulk-handled-by-dialog.tsx`.

## Tasks (8 Dec 2026)

My Action Items and Team Action Items are one page, **Work → Tasks** (`/tasks`). Same tasks as before; nothing moved.

| Tab | Who | What |
|---|---|---|
| **My tasks** (`/tasks`) | everyone | Everything assigned to me in one list (see below), slim targets row, List / Board, Plan my week |
| **All open** (`/tasks?view=open`) | everyone | Every open task across dates, oldest due first. Filters: person (Team Leaders and owners: anyone or everyone), status, due (overdue, today, next 7 days, later), client name. Staff only ever see their own. |
| **Team** (`/tasks?view=team`) | Team Leaders, owners | The old Team Action Items: dashboard, weekly/quarterly plans, Team today, Audit |

The old addresses (`/action-items`, `/team-action-items`, with `?task=` / `?member=`) redirect, so old notification
links still open the right task. Saved sidebars with the old items show one **Tasks** item.

### My tasks → Today: carry-forward (9 Dec 2026)

My tasks opens on **Today** (`src/components/tasks/my-day-view.tsx`, logic `src/lib/tasks/my-day.ts`): every open
task assigned to me in four groups: **Carried forward** (still open from earlier days, oldest first, "N days late"),
**Today**, **Upcoming**, **Done today**. A carried task keeps its original due date, so late counts stay honest; it only
moves when someone moves it (with a reason). Row actions: priority dot, Done (goes to review when the task needs it),
Move date (keeps the time of day). Search covers task, client and service. No database change.

### My tasks layout (12 Dec 2026)

- One row of tabs (My tasks / All open / Team); the top bar now says **Tasks** (it said Dashboard).
- The list groups are **Overdue** (was Carried forward), **Today**, **Next 7 days** (tomorrow to 7 days ahead, open by
  default), **Later** (collapsed, only when there is something), **Done today**.
- **Quick add** at the top: type a title, press Enter. Due today unless a date is picked. It goes to me.
- **Targets** are one slim row of chips (week / month, Set target); the big cards stay on Team → Dashboard.
- **List / Board** switch (remembered on this computer). Board shows the same tasks (open + done today) in status
  columns; dragging to Done doesn't ask for the time. The old date picker, the separate List tab and the overdue banner
  are gone: All open and the Overdue group cover them.
- **Plan my week** opens the weekly/quarterly planner in a side panel (was the Planner tab).

### My tasks: one home (14 Dec 2026)

- **Also waiting for you** (above the list): chips for chats waiting for my reply, my open jobs (late ones in amber)
  and clients handed to me this week. Click a chip to see the list; a job or client opens in place. This replaces the
  **My work** page: `/my-work` now opens Tasks, and My work is gone from the sidebar.
- **Done** shows **Undo** in the message for a few seconds: the task goes back as it was (status and time spent).
- **Move** (calendar button) offers **Tomorrow** (Monday when tomorrow is a Sunday), **Next Monday**, **In a week**
  or **Pick a date…**. The reason is still asked every time.
- Rows show checklist progress (**2/5**). On a phone the date drops under the title.
- Keys: **/** search, **n** new task (not while typing).

### Task panel (14 Dec 2026)

The panel that opens when you click a task (from any list) saves as you go; there is no Save button.

- **Top:** the title (click to edit; saves when you leave it or press Enter), the status as buttons (To do / In
  progress / Review / Done; Review shows only when the task needs a sign-off), the due date and time, priority, "N days
  late", and the legal due date for compliance tasks. A **Saved** tick shows each save.
- **New due date:** pick it, give the reason, click **Save new date** (or **Keep** the old one). Nothing else waits.
- **Details:** who's doing it, who gave it, client, job (or **Make this a job**), and "needs a review".
- **Notes** (saves when you leave the box), **Checklist** with a progress bar, **Comments & files**, **Activity**.
- **More: time and repeat** (folded): estimated hours, time spent, and "Repeat this task automatically".
- Cancelled tasks show the reason and a **Reopen** button. **Cancel task** and **Delete** are at the bottom.
- Who can change what is as before: the person doing someone else's task can change the status, notes, checklist and
  time; the rest needs the person who gave it, a Team Leader or the owner.

### All open (14 Dec 2026)

Tasks → **All open** lists every open task, whatever the date.

- **Filters:** search (task title or client), person (Team Leaders and owners: me, everyone or one person), status, due.
- **Group by** due date (default: Overdue / Today / Next 7 days / Later), person, client or status, each with a count; a
  group folds away with a click. **Sort**: oldest due first (default), most urgent first, client A–Z, newest first.
- The choices are kept in the address (`?view=open&who=&st=&due=&q=&group=&sort=`), so a view can be bookmarked or sent.
- **Tick** tasks (one by one, a whole group, or all shown) to act on them together: **Done**, **Move…** (one date and one
  reason for all), **Priority**; Team Leaders and owners also **Give to** and **Cancel…** (one reason). Tasks a person
  isn't allowed to change are skipped and counted in the message.
- **Download** (arrow button) saves the shown list as a CSV for Excel (task, client, person, status, priority, due date,
  days late, legal due date, created).

### Team: Today, Workload, Review (14 Dec 2026)

Tasks → **Team** (Team Leaders and owners) has three tabs, each answering one question:

- **Today**: who is doing what today (Team today, below). When website jobs or new clients are waiting for a person, an
  amber line links to **To assign** (that page stays, because every member can use it).
- **Workload**: one row per person with their open tasks counted by due date: **Late**, **Today**, each of the next 6
  days, **Later**, and the 7-day total. Darker means more. Flags: **Overloaded** (7-day load at least 8 and 1.5× the
  team average), **Behind** (5 or more late), **Free** (nothing late, nothing in 7 days). Click a number to see those
  tasks, then **Give to** someone (the menu shows each person's week) or **Move** (with the reason). Team chips filter
  by team. **Weekly / quarterly plans** is the second view here.
- **Review**: **Numbers** (the old Dashboard: date range, accountability table, overdue list) and **Audit**.
- Addresses: `?view=team&tab=today|workload|review&sub=plans|audit`. The old `tab=daily|plans|dashboard|audit` still work.

### Team → Audit (10 Dec 2026, migration 099)

Team Leaders and owners: **Tasks → Team → Audit** (`src/components/tasks/team-audit-view.tsx`, logic
`src/lib/tasks/audit.ts`, list `GET /api/action-items/audit?from&to`).

- One card per person: done in the range, done late, carried, open, not audited. People with 3+ carried or 3+ late
  come first, marked.
- **Open now** (every open task) or **Done** in a range (this/last week, this/last month).
- Filters: person, audited / not audited (default: not audited yet), priority, search; one list or grouped by client.
- On each row: change priority, reassign (open tasks), **Audit** tick; tick many rows to set priority, reassign or
  mark audited at once.
- **Audited** = `action_items.audited_at` / `audited_by` (099). Only Team Leaders/owners may set or clear it: the
  API refuses others (403) and a database trigger enforces it too, filling in who and when itself. Ticking and
  clearing are logged in the task's history (`audited`, `audit_cleared`).
- Before 099 is applied the screen works without the tick and says so.

### Time spent (11 Dec 2026, migration 100)

`action_items.time_spent_minutes` (whole minutes, 0–6000, empty = not entered).

- **My tasks → Today → ✓ Done** asks "How long did it take?": one click on 5 min / 15 min / 30 min / 1 h / 2 h / 3 h,
  or hours + minutes, or "Mark done without a time". Done today shows each time and the day's total.
- **Task details**: a *Time spent (min)* field; the person doing the task can change it (no extra rule). It's only
  sent when changed.
- **Team → Audit**: each done task shows its time (or "no time"); each person's card shows time logged for tasks done
  in the range and how many had no time. Open tasks don't count.
- Other ways of finishing a task (board drag, status in the task details) don't ask; enter the time in the details.
- Before 100 is applied, Done still works: the API saves the rest and skips the time.

### Team → Team today (12 Dec 2026)

Replaces **Team → Daily Tasks**, which only showed tasks dated that exact day, so missed tasks disappeared the next
morning. Screen `src/components/tasks/team-day-view.tsx`, logic `src/lib/tasks/team-day.ts`, list
`GET /api/action-items/team-day?date=YYYY-MM-DD` (Team Leaders and owners; viewers hidden; the owner and their tasks
are hidden from Team Leaders). No migration.

- For the chosen day: **Late** (open, dated earlier), **Still to do** (open, dated that day), **Done** (completed that
  IST day; a task with no completion time counts on its own date), **Waiting for your review**.
- **Needs attention** at the top: late tasks, tasks in review, and urgent/high tasks not started; most late first.
- **By person**: one row each with late / to do / done and a progress bar; open it to see the tasks. People with
  late work come first. "Nothing planned" and (today only) "No task done yet today" list who to check on.
- Search, person, status and priority filters; day arrows and "Back to today".
- Row menu: open, **Move date…** (asks for the reason, same as My tasks), **Reassign**.
- Fixed at the same time: `GET /api/action-items?done_on=` rejected every date (broken regex), so **My tasks → Done
  today** was always empty.

## My work (8 Dec 2026; since 14 Dec 2026 part of My tasks)

**Work → My work** (`/my-work`, now "Also waiting for you" on My tasks; the task card is covered by Overdue/Today): one page per person with what needs them now. Everyone sees only their own.

| Card | What's in it | Click |
|---|---|---|
| **Tasks: overdue and today** | Open tasks assigned to me with a target date before or on today (IST); overdue first, then urgent/high | Opens the task on Tasks |
| **Chats waiting for your reply** | Open or pending chats assigned to me where the client's last message is newer than the last reply a person sent (bot replies don't count); longest waiting first | Opens the chat in Inbox |
| **My open jobs** | Jobs assigned to me that aren't closed or cancelled; overdue and soonest due first, then jobs with no due date | Opens the job drawer in place |
| **Clients handed to you** | Clients whose Handled by was set to me in the last 7 days (any way except an undo) and who are still mine, from the Handled by log | Opens the client in place |

Each list shows up to 50; the count is the full number. API: `GET /api/my-work` (any member). It needs no new
migration; if the Handled by log (093) isn't there, the last card is just empty.

## Due date changes need a reason (8 Dec 2026)

Moving a task's or job's due date that was already set, or clearing it, now asks **why**:
**Client delay, Documents pending, Portal issue, Workload** or **Other**, plus an optional note (required for
Other, up to 200 characters). Setting the first due date, or changing only a task's time on the same day, needs no
reason. Who may change a due date hasn't changed: for tasks, the person who created it or a Team Leader/owner; for
jobs, Team Members and up.

| Where | How it's stored | Shows in |
|---|---|---|
| Task sheet (save) | the trigger's `due_changed` row (old → new, who, when) plus a `due_reason` row in `action_item_events`: `from_value` = reason code, `to_value` = note | the task's History: "Reason for the new due date: Client delay: "…"" |
| Job drawer (pick a date → reason → **Save new date**) | `job_events` `due_date_changed`, `details` = `{from, to, reason, note}` | the job's History: "Set the due date to … : Portal issue" |

The APIs enforce it too: `PATCH /api/action-items/:id` and `PATCH /api/jobs/:id` take `due_reason` and `due_note`
and return 400 with `code: "due_reason_required"` without one. Reason codes and rules: `src/lib/due-change.ts`.
No migration. The monthly report counts these per person by reason.

## Monthly report (8 Dec 2026)

**Productivity → Monthly report** (`/reports`): one line per person for a month (India time), with totals on top and
a **CSV** download. Team Leaders and owners see everyone; Team Members see only their own line. **Workspace hours are
shown to owners only** (same rule as the Workspace page).

| Column | Meaning |
|---|---|
| Tasks due | Their tasks with a target date in the month, not cancelled |
| Done / On time | Tasks completed in the month / % of those completed on or before the target date |
| Still overdue | Tasks due in the month, before today, still open |
| Date moves, Reasons | A set due date on their task or job moved or cleared in the month, by reason (see "Due date changes"); moves from before 8 Dec 2026 show as "No reason" |
| Jobs closed / on time | Jobs closed in the month / closed on or before the due date, out of those with one |
| Avg days to close | Mean days from the job being created to closed, for jobs closed in the month |
| Active / Portal hrs | Owners only: Workspace active time (breaks left out) and the part on portals |

Tasks, jobs and moves count for whoever has the task or job **now**. API: `GET /api/reports/monthly?month=YYYY-MM`
(`&format=csv`). Maths: `src/lib/reports/monthly.ts`. No migration.

### Monthly report: task detail (11 Dec 2026)

**Productivity → Monthly report** has three tabs: **By person** (the table above), **Tasks** and **By client**.

- **The month's tasks:**
  - due in the month;
  - done in the month;
  - due earlier and still open (carried into the month).
- **Tasks:** one row per task, sorted by client then due date. Columns:
  - client;
  - task (with the job's service);
  - person;
  - due;
  - **Result** (as of today; days late use India dates):
    - Done on time;
    - Done late · N days;
    - Carried forward · N days (open and past due);
    - Open, not due yet;
    - Cancelled;
  - done on;
  - time spent ("not entered" when done without one);
  - date moves this month;
  - the Audited tick.
  - Filters: person, result, search, client.
- **By client:** one line per client. Columns:
  - tasks;
  - done;
  - done late;
  - carried forward;
  - open;
  - time spent on done tasks (and how many were done without a time);
  - people;
  - services.
  - Click a client to see its tasks. The person filter narrows it to one person's clients.
- **Downloads:** CSV and Google Sheets follow the tab you are on.
- **Who sees what:** Team Leaders and owners see everyone; Team Members see only their own tasks.
- API: `GET /api/reports/monthly/tasks?month=YYYY-MM` (`&format=csv&view=tasks|clients`). Maths:
  `src/lib/reports/task-detail.ts`. No migration. Time spent and Audited fill in once migrations 100 and 099 are run.

## Import Handled by (8 Dec 2026)

**Contacts → Import Handled by** (Team Leaders and owners) fills Handled by from the old records.

1. In Excel, **File → Save As → CSV**. The sheet needs a column for the client (phone, email or name) and one for who
   handled them (staff name or email). Up to 20,000 rows a file.
2. Pick the file. The CRM guesses the columns (e.g. "Mobile", "Handled By"); change them if it guessed wrong. The file
   is read in the browser; only those two columns are sent.
3. **Preview** shows how many clients change, to whom, and why rows are skipped. Staff names the CRM can't place (a
   nickname, two people with the same first name, someone who left) are listed to match by hand or skip; then Preview again.
4. Confirm ("Set Handled by for N clients from file.csv?"). One batch, with **Undo** in the message and under
   Set Handled by → Recent bulk changes.

Rules (`src/lib/contacts/handler-import.ts`):
- Phones match on the last 10 digits (`+91 98480 22338` = `09848022338`). Names and emails match exactly, ignoring case,
  spaces and punctuation. A value that matches two clients in the CRM is skipped.
- Staff: full name, then email, then a first name only one person has, or your choice.
- Clients who already have a different handler are left alone unless **Replace existing** is ticked.
- A client listed twice with different staff is left alone (shown as a conflict); listed twice with the same staff is fine.
- API: `POST /api/contacts/handler-import` (preview, then `apply` with `expected`, 409 if the numbers changed). No migration.

## Offline orders (8 Dec 2026)

Orders taken at the office, by phone or walk-in have no website order. **Jobs → New job** now opens on
**Offline order** (switch to **Website order** only to add a missing website order by hand):

- **Receipt / reference** is optional. Typed "R 1024" is stored as `OFF-R-1024`; more services on the same receipt
  become `OFF-R-1024-2`, `-3`. Left blank, the CRM makes one up: `OFF-<yymmdd>-<4 letters>` (India date).
- Shown as **Offline · R-1024** on cards, the list and the drawer; no website link, no sync badge.
- **Never sent to the website**: offline jobs have no website item number, and the website sync only handles jobs with one
  (`src/lib/bridge/outbox.ts`). History records them as created with source `offline`.
- Everything else is the same as any job: stages, assignee, due date (with reasons), My work and the monthly report.
- API: `POST /api/jobs` with `offline: true` and optional `offline_ref`. Rules: `src/lib/jobs/offline.ts`. No migration.

## Pre-orders: work before payment (11 Dec 2026, migration 101)

Work often starts before the client pays. A job can now exist before payment and shows where its money stands.

- **Payment on a job** (`src/lib/jobs/payment.ts`):
  - linked to an invoice → the invoice decides: **Paid**, **Part paid** or **Invoiced** (not paid yet);
  - otherwise `payment_status = unpaid` → **Not paid** (pre-order);
  - otherwise **Paid**: website orders and every job from before this.
  - A cancelled invoice is ignored.
- **Three ways to start one:**
  - **Jobs → New job → Offline order**, tick **Not paid yet**.
  - **Quotation → ⋯ → Start work (jobs)**: one job per quotation line (service name, line amount), stored as
    `OFF-<quote number>` (`-2`, `-3` for more lines), not paid, linked to the quotation. Clicking again only adds
    services that have no job yet. Tasks linked to a line join its job. Route: `POST /api/quotations/:id/start-work`.
  - **Task → Make this a job**: the job takes the task's client and assignee, and the task joins the job, so the work
    shows in Jobs and in the Workspace app. `POST /api/jobs` with `task_id`.
- **Getting paid:**
  - Converting the quotation to an invoice links its jobs to that invoice, so payments recorded in Billing show on the
    jobs by themselves.
  - Without an invoice, **Mark paid** in the job drawer (`PATCH /api/jobs/:id` `{ paid: true }`, history: "Marked paid").
- **Where it shows:**
  - a badge on job cards (only when money is owed);
  - a Payment column in the list;
  - the Payment filter;
  - "· N not paid" in the Jobs header (click it to filter);
  - the drawer;
  - the Sheets export.
- **Who sees it:** everyone who sees Jobs.
- **Database:** `jobs.payment_status` (`unpaid` / `paid` / NULL = paid), `jobs.quotation_id`, `jobs.invoice_id`.
  Undo: `supabase/undo/101_job_pre_orders.undo.sql`.
- **Before migration 101 is run:**
  - existing screens work as before;
  - "Not paid yet", Mark paid and Start work say the migration is needed.
- **Fixed with it:** the New job **Create job** button stayed greyed out for offline orders (it wanted a website
  order number), so no offline job could be made from the screen.

## Close without acknowledgement (8 Dec 2026)

> **11 Dec 2026: the acknowledgement step is gone.** Clicking **Closed** closes the job with nothing to upload or type
> (the upload never worked reliably for the team). The CRM records "Closed without an acknowledgement (not needed)" in
> `ack_waived_reason`, which keeps 094's database rule happy, so no migration was needed. When the website marks an item
> **completed**, the CRM now closes the job itself (reason "Marked completed on the website") and finishes its open
> tasks; it no longer creates "Upload the acknowledgement" tasks. Imported completed orders arrive **Closed**.
> Once the website has an item as completed, the CRM never sends it "in progress" again (that happened to order
> DCF-20261204-0003 on 5 Dec, and the client was told it was in progress). A job still open here while the website says
> completed shows **Website: completed**. Old acknowledgement files stay viewable. The text below is kept for history.

Closing a job normally needs the acknowledgement file (the portal's receipt: ITR-V, GST ARN, MCA SRN, etc.). Some
services never get one (US Accounting, bookkeeping, advice). For those, **Team Leaders and owners** can click
**Closed → "No acknowledgement for this service? Close without one"**, type why, and close.

- The reason is kept on the job (`jobs.ack_waived_reason`, `ack_waived_by`) and in its history: "Closed without an
  acknowledgement: …". The website is told the order is completed, as with any close.
- Team Members, Team Leaders and owners may do this (9 Dec 2026, migration 095; 094 allowed Team Leaders and owners only).
  Viewers can't. A reason is always required. Re-opening and closing again needs a file or a new reason.
- The database rule stays: a closed job has its acknowledgement **or** a recorded reason, and only a Team Member or
  higher login may record one (migration 094, guard widened by 095: constraint
  `jobs_closed_needs_ack`, trigger `trg_jobs_ack_waiver_guard`). Undo: `supabase/undo/094_jobs_close_without_ack.undo.sql` moves such jobs back to Filed first.
- API: `PATCH /api/jobs/:id` with `{ stage: "closed", close_without_ack: "<reason>" }`. Until 094 is run it answers 503.

## Jobs and their tasks; who hears about what (8 Dec 2026)

- **Closing a job** (acknowledgement upload, or close without one) completes its open tasks. **Cancelling a job** (in the CRM, or the website cancels the order) cancels them, with the reason "The job was cancelled". Each task's history says so ("Completed automatically: its job was closed"). Code: `src/lib/jobs/follow-up.ts`.
- **Job assigned**: the new assignee gets a notification ("New job: …") that opens the job (`/jobs?job=<id>`). This covers New job, changing the assignee, and website orders that go automatically to the client's handler. Nobody is told when they assign themselves.
- **WhatsApp**: a new chat (or a closed chat that reopens with nobody on it) goes to the person who handles the client, if they're still in the team. Unknown numbers and clients nobody handles stay unassigned, as before.
- **Automations**: "Conversation Assigned" and "Time-Based" are no longer offered for new rules, because nothing fires them yet. A rule that already uses one shows it as "(not running)". "Tag Added" is still listed and isn't wired yet either.
- **MCP** (`manage_action_items` complete) follows the task screen's rules: only the creator, the assignee or a Team Leader can complete a task. A needs-review task completed by its assignee goes to Review, and the creator is told.

## Compliance calendar (13 Dec 2026, migration 106)

Statutory filings (GST, TDS, ITR, ROC, PT, PF) become tasks by themselves, one per client per period.

- **Where:** Tasks → **Compliance** (Team Leaders and the owner). **Upcoming** shows the due dates of the next 30/60/90 days, day by day, with each filing's clients and how many of its tasks are done; periods whose date has passed while tasks are still open are listed as **Late**. **Filings** lists the rules by team (collapsible, searchable). **Clients** lists who files what. **Add clients** adds many clients to one filing at once; each client page also has a **Statutory filings** block above "Other recurring work" to add many filings to one client.
- **Rules:** a filing repeats monthly ("20th of next month"), quarterly, or yearly (fixed dates, e.g. ITR 31 Jul; advance tax has 4 dates). "Load the standard due dates" adds the usual Indian set (GSTR-1/3B monthly and QRMP, CMP-08, GSTR-9/9C, GSTR-4, TDS payment/returns, Form 16A, advance tax, ITR types, tax audit, AOC-4, MGT-7, DIR-3 KYC, LLP forms, Telangana PT, PF). Every rule can be edited, switched off, or added by hand.
- **Target date:** the task is due 3 days before the legal date (10 days for yearly filings; editable per rule). A Sunday target moves to Saturday. It is never earlier than today and never later than the legal date. The task shows "legal due …" in My tasks.
- **Extensions:** when the government extends a date, use **Extend** on the rule and pick the period. Open tasks for that period move, and the change is logged with the reason "Govt extension". "Remove extension" puts the normal date back.
- **Who gets the task:** the person chosen for that client's filing, else the client's Handled by, else whoever added it. If none of them is still a member, no task is made: the filing is listed as unassigned after "Make tasks now", and the nightly run sends the owner and every Team Leader one alert (bell + push, task alerts setting) naming up to three of them (18 Dec 2026, `src/lib/compliance/alerts.ts`).
- **Catch-up (18 Dec 2026):** tasks are made for every period whose legal date is on or after the filing's **start date**, so a start date in the past also makes tasks for periods already due (at most a year back; the screens and API refuse an older date). Such a task keeps its real legal date, so it is overdue at once, and its description says "Catch-up". The nightly run also fills gaps since the start date (a period that got no task because nobody could take it gets one once someone can). **Deleting a calendar task cancels it instead** (18 Dec 2026, `DELETE /api/action-items/:id`; the panel says so): a cancelled task is never made again, a deleted one would come back the next night.
- **Monthly or QRMP, not both (18 Dec 2026):** a client can't have GSTR-1 monthly and quarterly, more than one GSTR-3B (monthly / QRMP 22nd / QRMP 24th), or GSTR-3B monthly with PMT-06 on at the same time (`src/lib/compliance/conflicts.ts`). Adding, switching a paused filing back on and the CSV import refuse it with the client's name; nothing is changed. Filings added by hand never clash.
- **PMT-06 (18 Dec 2026):** QRMP monthly tax payment, 25th of the month after months 1 and 2 of each quarter (8 dates a year, "FY 26-27 · Apr" … "· Feb"). New accounts get it with the standard set; accounts that loaded the set earlier see **Add new standard filing: PMT-06** on Filings (`LATER_DEFAULT_CODES`).
- **More standard filings (18 Dec 2026):** TCS return 27EQ (15 Jul, 15 Oct, 15 Jan, 15 May); ITC-04 half-yearly, over ₹5 cr (25 Oct, 25 Apr) or yearly, up to ₹5 cr (25 Apr), never both on one client; DPT-3 (30 Jun); MSME-1 (31 Oct for Apr–Sep, 30 Apr for Oct–Mar); ADT-1 (14 Oct, 15 days after a 30 Sep AGM; usually only every 5 years, so pause it in the other years); ESI contribution (15th of the next month). Offered the same way as PMT-06.
- **When tasks appear:** for periods whose legal date falls in the next 40 days. They are made straight away when filings are added to a client, by **Make tasks now**, and every night at 00:15 IST (cron 45 18 UTC, `/api/cron/compliance-tasks`). The nightly run only works once CRON_SECRET is set. Each client/filing/period (and GSTIN, after migration 109) gets one task only, however often it runs.
- **Pause / remove:** pausing a client's filing stops new tasks; existing tasks stay. Removing it does the same and forgets the link.
- **Period board** (14 Dec 2026, migration 107): click a filing on **Upcoming** (or its **Board** button) to see that
  period's clients in four columns: **Not started → Documents in → In progress → Filed**. **Docs in** stamps today,
  **Start** sets the task In progress, **Filed** asks for the filed date and, optionally, the ARN, and marks the task Done.
  Filed cards show the date, the ARN and "(late)" when filed after the legal date. Clients with the filing but no task
  yet are listed at the top. Migration 107 adds `docs_received_on`, `filed_on` and `arn` (up to 60 characters) to tasks;
  the person doing the task may set them. Before 107, the board has no Documents-in column and Filed just marks Done.
- **Report**: pick a month; for calendar tasks whose legal due date is in it: due, filed on time, filed late, still open
  (and how many are past the legal date), and the on-time rate, in total, by filing and by person. "Filed" means Done;
  the filed day is the board's date, else the day it was marked done (IST). It also says when the calendar last made a
  task, which shows the nightly run is working.
- **Clients → Grid**: clients down the side, one team's filings across the top; tick to add (tasks are made at once),
  untick to remove (tasks already made stay). "Add a client to the grid" puts a new row in.
- **Clients → Import CSV**: one row per client with name and/or phone, filings (one cell, separated by ; or | , or one
  column per filing with Y / Yes / 1 / ✓), and optionally who does them and a from date (2026-04-01 or 01/04/2026).
  Clients are matched in Contacts by phone (any format), else by exact name; filings by code or name ("GSTR 3B" works;
  when a short name fits several, the monthly one is taken and the preview says so). **Check the rows** shows every
  problem by row number; **Add** adds the good rows (ones a client already has stay as they are) and makes the due tasks
  once. Clients not in Contacts are skipped; add them to Contacts first. Up to 5,000 rows.
- **Migration 106** adds compliance_types, compliance_due_overrides and client_compliances, plus compliance_type_id, compliance_period and legal_due_date on tasks. Undo: supabase/undo/106_compliance_calendar.undo.sql (keeps the tasks). Until it is run, the Compliance tab says so and nothing else changes.
- **One client, several GSTINs (28 Dec 2026, migration 109):** one mobile number can own several businesses, each with
  its own GSTIN and returns (the GST team's sheet had 12 such numbers). A filing link can carry a **GSTIN** and a
  **business name**; blank means the client's main registration, which is how everything before 109 reads. Rules: one
  filing per client per GSTIN, one task per client, filing, period and GSTIN. Tasks for another GSTIN are titled
  "GSTR-3B (monthly) · Dec 2026 · Sai Foods" (the GSTIN if there's no name) and say the GSTIN in the description.
  Monthly vs QRMP is checked per GSTIN. **Add filings** has optional GSTIN / business name boxes; the **Grid** and the
  **period board** show one row per client per GSTIN. **Import CSV** takes optional GSTIN and Business name columns, so the
  same phone can be on several rows; headings that are exactly a filing's name are ticked as filing columns
  automatically. The import refuses a GSTIN row for a filing the client already has with no GSTIN (remove that one
  first), so one business never gets two tasks a month. Before 109 everything works as before and a GSTIN is refused
  with "switch on after one database update". Undo: supabase/undo/109_compliance_gstin.undo.sql (stops if a client has
  the same filing for two GSTINs).

## Polish (14 Dec 2026)

- While a list loads you see grey placeholder rows instead of "Loading…" (My tasks, All open, Team, Workload, Compliance).
- If a list can't load (internet drop, server error) it now says so with a **Try again** button. Before, My tasks could wrongly look "all caught up" and Compliance could wrongly say "No filings yet".
- The tabs at the top of Tasks and Team scroll sideways on a phone instead of wrapping.
- Icon-only buttons (Refresh, Delete target, Remove filing) have names that screen readers can read.

## Clearer Tasks and Compliance, part A (14 Dec 2026)

After an outside review. Part B (correct on-time numbers, overdue banner) and part C (Team and Compliance as their own sidebar items, "Needs an owner") follow.

- **Compliance has one main button: Set up clients.** It walks through: pick clients here or upload a spreadsheet → which filings → which clients → who does them and from when. One click adds every client × filing pair (ones already there are skipped) and makes the due tasks.
- The other ways to add (to one filing, to one client, spreadsheet) and **Make tasks now** are in the ⋯ menu next to it. Make tasks now is a backup: the nightly job makes the tasks on its own.
- The per-row "Add clients" buttons and the duplicate buttons in Clients are gone (Add clients stays in each filing's ⋯ menu).
- **One number: 40 days.** Upcoming shows the next 40 days (or 90), the same window in which tasks are made.
- Drop-downs show their label, not the stored value (Team date range showed "this_week"; the task panel's person picker showed an id).
- Empty screens say what they're for and give one button (Clients: Set up clients; All open: Clear filters; My tasks: how to add a task).

## Correct numbers, part B (14 Dec 2026)

A check on 14 Dec showed "0% on time" meant 0 of 4 tasks (two were over 30 days late: old work being cleared), and "54 overdue" included 5 waiting for review, 6 of people who had left and 32 more than two weeks old. The rules are now (src/lib/tasks/team-health.ts, tested):

- **On time** = done on or before its date, for tasks finished in the period. Tasks **created with a date that had already passed** are left out: they could never be on time.
- Shown as **"3 of 4 on time"**; under 5 finished there is no percentage ("too few to tell"). Nothing finished shows "—", not 100%.
- **Overdue** = open, date passed, and **not waiting for review** (the doer has finished; the wait is on the reviewer).
- Team → Review → Numbers now starts on **Last 7 days** (not "this week", which on a Monday is one morning). The figures are counted in the server code (`/api/action-items/stats`) instead of the `task_stats` database function; no migration.
- **Banner at the top of Team**: "49 overdue (32 for over 2 weeks) · 5 waiting for review · 6 belong to people who left · N with nobody on them". Each part opens its list (`/api/action-items/team-summary`); a task opens in the panel.
- **Red count on Tasks** in the menu: your own overdue tasks (same rule).

## Own pages and access for everyone, part C (14 Dec 2026)

The office has no fixed team leaders (some people run a whole area alone), so Team and Compliance are open to everyone, with a few limits.

- **Menu, Work group: Tasks · Team · Compliance · Needs an owner · Jobs.** Each item's hover text says what the page is for, and the same line sits at the top of the page (src/lib/nav/page-hints.ts). "To assign" is now called **Needs an owner** (address unchanged: /to-assign) and shows how much is waiting. Saved menus get Team and Compliance added; an old Team Action Items item becomes Team.
- **Tasks** has no tabs: a **Mine | Everyone** switch. Everyone (?view=open) lists everybody's open tasks; "Only mine" or one person narrows it. Old ?view=team and ?view=compliance links go to the new pages (keeping ?task= and ?member=).
- **Team (/team):** Today and Workload for everyone; **Plans** (its own tab now) and **Review** (per-person numbers, audit) for owners and admins only. The banner shows for everyone.
- **Compliance (/compliance):** everyone can set up clients, use the board, mark filings Filed and see the report. Only owners and admins add, edit, extend or switch off a filing type, because a wrong rule moves every client's dates.
- **Seeing is not changing.** Anyone can open any task in the account, read only: the panel says "View only" unless you're doing it, gave it, or are an owner/admin. Move, Give to and the board buttons show only on tasks you may change; the server checks again on every change.
- How: staff may only read their own tasks in the database (RLS), so the routes that list or open tasks for everyone (/api/action-items?open=true, /api/action-items/[id] and its comments, team-day, team-summary, the compliance routes) read with the service client, always limited to the person's account. No migration.
- **Tell staff first:** everyone can now see everyone's tasks and workload.

## Same numbers everywhere; phone fixes, part D (14 Dec 2026)

- **One overdue rule everywhere:** open, its date has passed, and **not waiting for review** (a task in review is with the reviewer, not late). The banner, Team → Today, Team → Review, Tasks → Everyone (its own "Waiting for review (date passed)" group), My day, the person drawer and the 9 am digest all use it.
- **Team → Review** Open and Overdue tiles count the whole team (including tasks of people who left or with nobody on them), from the same count as the banner, so they match Tasks → Everyone. With one team picked they add up that team's people.
- Review restyled in plain sentence case (Open, Overdue, Finished, On time, By person) with lighter tiles; the tab row wraps on phones so Numbers | Audit is not cut off.
- Phone: the menu opens above the page header (no more title over "Deccan Filings"); Clock In and the status pill don't wrap, the status pill shows just its dot, and page titles get more room; the quick-add box says "Add a task…"; the "Nothing planned" names wrap.
- **Needs an owner is now called Unassigned** (same page, /to-assign; same count on the menu).

## Tasks on the job screen (18 Dec 2026)

- **Jobs → open a job → Tasks** (below Assigned to / Due date): the job's tasks, open ones first (soonest date first), with who's doing each, its date and status. Overdue uses the one rule (open, date passed, not in review) and shows in red, with "n open · n overdue" in the heading. Finished tasks are folded under **Done (n)**; cancelled ones are left out. Click a task to open it in Tasks (read only unless it's yours to change).
- **Add a task** (Team Member and up): title, who does it (the job's person by default; empty means the client's handler, or you) and a date (today by default). The task joins the job and takes the job's client, and the person gets the usual "New task" alert.
- Everyone can see every task on a job, as everywhere else. Routes: `GET /api/jobs/:id/tasks` (service client, limited to the account and job; `src/lib/jobs/job-tasks.ts`), and `POST /api/action-items` now takes `job_id` (checked to be in the account). No migration: tasks already had `job_id` (migration 082).
