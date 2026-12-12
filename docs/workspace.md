# Deccan Filings Workspace — Desktop app plan (for Claude Code)

> **What:** a Windows desktop app (Electron) for office staff. Left pane = the CRM (`https://crm.deccanfilings.com`). Right pane = real browser tabs for government portals and the web. Every browsing session is counted against the **job** being worked on, and reported to the CRM.
> **Why:** productivity (time per job / client / portal / person) and security (one controlled place where client work happens).
> **Approved scope (sv + Jay, 4 Dec 2026):** name "Deccan Filings Workspace"; **no search-term capture**; **no strict mode yet** (portals still open in normal Chrome — decide after pilot); written monitoring policy approved by Jay and signed by staff **before** install.
> **Two codebases:**
> | | Repo `deccanfilings-alt/ERP_DCF` (private) | CRM repo `deccanfilings-alt/crm-_-final` |
> |---|---|---|
> | Builds | Electron app + Windows installer + auto-update | Activity API, tables, reports, "Open in Workspace" |
> | Deploy | Installer on office PCs; updates from a URL on our server | Hostinger auto-deploys from `main` — **never push/merge to `main` without sv's yes** |

---

## 0. Rules for the agent

1. New repo for the app; in the CRM repo work on branch `feat/workspace-activity` from `main`. No pushes to CRM `main` without sv's explicit yes.
2. Open source only (Electron, electron-builder, electron-updater, better-sqlite3 or similar). No paid services.
3. **Privacy rules are hard requirements (section 4).** If any feature would capture more than allowed, stop and ask.
4. Every phase: lint, typecheck, tests pass. Write `WORKSPACE_REPORT.md` at the end of each phase. Ask sv before anything touches production.
5. Production database changes: additive migrations with an undo SQL file, backup first (`scripts/backup-prod.ts`), sv's yes before running.

---

## 1. App layout & behaviour

```
┌───────────────────────────────────────────────────────────────────┐
│ Working on: Job #123 · GSTR-3B · ABC Traders  [change] [none] ⏱ 42m│
├──────────────────────┬────────────────────────────────────────────┤
│  CRM (crm.deccan…)   │ [GST] [Income Tax] [MCA] [TRACES] [Google] [+] │
│                      │  address bar · back · forward · reload      │
│                      │  web content (Chromium)                     │
└──────────────────────┴────────────────────────────────────────────┘
```

- **Left pane:** the CRM in its own `WebContentsView`, session partition `persist:crm`. Resizable splitter; can collapse.
- **Right pane:** tabbed browser, each tab a `WebContentsView` in partition `persist:portals` (so portal logins persist and are separate from the CRM session). New-window links open as tabs. Address bar, back/forward/reload, find-in-page, zoom, print, downloads bar.
- **Quick buttons (config, editable by admin in CRM later):**
  GST `https://services.gst.gov.in`, Income Tax `https://eportal.incometax.gov.in`, MCA `https://www.mca.gov.in`, TRACES `https://www.tdscpc.gov.in`, Google `https://www.google.com`.
- **Job bar (top):** shows the active job (id, service, client). "Change" opens a searchable list of the user's open jobs (from the CRM API). "None" = untracked-to-job time (still counted as general work time).
- **Open from CRM:** CRM job card button **"Open in Workspace"** → custom protocol `dfworkspace://job/<job_id>?portal=gst` → app focuses, sets the active job, opens the portal tab. Register the protocol in the installer.
- **Login:** the app uses the CRM session in the left pane. Add a CRM endpoint that issues a **device token** for the logged-in user (one-time pairing code shown in the CRM → entered in the app, or deep-link pairing). Token stored with Windows DPAPI (`safeStorage`).
- **User-agent:** current stable Chrome UA (some portals check browser).
- **Downloads:** save to `Documents\DF Workspace\<Client name>\<Job id - Service>\` when a job is active, else `Documents\DF Workspace\Unsorted\`. Show the downloads bar with "Open folder".

## 2. DSC / portal compatibility (test first — week 1)

Government portals use local signer utilities (e.g. emSigner) that the page reaches on `localhost`/a local port, and some use pop-ups/new windows.
- Allow `http(s)://localhost` and `127.0.0.1` connections from portal pages.
- Support pop-ups as tabs, file uploads, PDF viewing, printing.
- **Week-1 checklist with sv on a real office PC:** GST login + return view; Income Tax login + download ITR-V; MCA login + DSC signing flow (emSigner); TRACES login. Record pass/fail in the report. Any portal that fails: add a per-portal "Open in Chrome" fallback button (logged as an external-open event).

## 3. Tracking engine

Events from main process (`webContents` events + `powerMonitor`):
- `tab_focus` / `tab_blur`, `navigate` (`did-navigate`, `did-navigate-in-page`), `title_change`, `download_done`, `job_change`, `app_focus` / `app_blur`, `idle_start` / `idle_end` (system idle ≥ 5 min via `powerMonitor.getSystemIdleTime`), `external_open`.

Turn events into **activity segments**:
```
{ id (uuid), user_id, device_id, job_id | null,
  domain, path (sanitized, see §4), title (sanitized),
  category: 'portal' | 'work' | 'non_work' | 'other',
  started_at, ended_at, active_seconds, idle_seconds, clicks }
```
- A segment closes on tab change, navigation to a different domain, job change, idle start, app blur > 60 s, or every 5 min (cap).
- **Category rules (config):** portal domains (gst.gov.in, incometax.gov.in, mca.gov.in, tdscpc.gov.in, …) → `portal`; allow-list of work sites → `work`; known non-work (youtube.com, facebook.com, instagram.com, netflix…) → `non_work`; else `other`.
- **Local store:** SQLite in the app's data folder. Send batches to the CRM every 60 s (and on quit); retry with backoff when offline; never lose data on crash (write-ahead). Delete locally after the server confirms.
- CRM pane activity is **not** tracked as browsing (the CRM has its own logs).

## 4. Privacy rules (hard requirements)

- **Never** capture: keystrokes, form field values, passwords, page contents, screenshots, clipboard, cookies, or **search terms**.
- **Clicks (added 5 Dec 2026, approved by sv):** a **count** of mouse-button presses in portal-pane tabs per segment, taken in the main process (`webContents` `input-event`, nothing injected into pages). **Never** the position, the element, its text or the URL it leads to. Not counted in the CRM pane, on a private break, or while idle. Staff must be told (monitoring policy and the app's INSTALL table) before an app version that counts clicks is installed.
- **URLs:** store **domain + path only**; drop query strings and fragments entirely. For non-portal domains store **domain only** (no path).
- **Titles:** mask PAN (`[A-Z]{5}[0-9]{4}[A-Z]`), Aadhaar (12 digits, with/without spaces), phone numbers (10 digits / +91), emails, GSTIN (`\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]`) → `[PAN]`, `[AADHAAR]`, `[PHONE]`, `[EMAIL]`, `[GSTIN]`. For non-portal domains, drop titles entirely.
- **Downloads:** log file **name** (masked as above) and size only; never upload contents (auto-upload is a later, separate feature).
- Tray icon/status always visible: "Workspace tracking is ON". A **"Private break"** button pauses tracking (logged as a break with duration only).
- Tracking only while the app is running; nothing runs outside it.
- Unit tests for every masking rule and for query-string stripping.

## 5. Security hardening (Electron)

`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` for all web content; no `remote`; a tiny preload with an allow-listed IPC API only for the app's own UI (never exposed to web pages). Validate all IPC. Deny permission requests by default (camera/mic/geolocation/notifications) except what portals need (document per portal). Block `file://` navigation from web content. Disable DevTools for web content in production builds (enable with an admin flag). Keep Electron up to date. Content Security Policy for the app's own UI.

## 6. Packaging & updates

- `electron-builder` → NSIS installer (`DF-Workspace-Setup-x.y.z.exe`), per-machine install, desktop + Start Menu shortcuts, protocol `dfworkspace://` registered, auto-start at login (optional setting).
- `electron-updater` with the **generic provider**: update files (`latest.yml` + installer) hosted on our server, e.g. `https://crm.deccanfilings.com/workspace/updates/` (CRM serves static files from a protected-but-public path) — confirm the path with sv.
- **Status (9 Dec 2026): self-update is ON from 0.1.8.** The app asks the CRM `GET /api/workspace/app-update` (device token) 1 min after start and every 4 h. The installer is checked against an Ed25519 signature (key built into the app) and its sha256, then installed silently per user. Release: `npm run dist` in the app, then `node scripts/upload-workspace-installer.mjs "<exe>"` here (signs and uploads to the private bucket `workspace-app`).
- **Installs by itself (0.1.13+):** after "Later", a ready update installs when the person is away (idle 10 min or screen locked) and is on break in the CRM clock, clocked out / not clocked in, it is night in India (9 pm-7 am), or the update has waited a day. Never while they are working; the app restarts with its tabs and job. Checks every hour. Rules: app `src/shared/update-timing.ts`. PCs on 0.1.12 or older still need one Restart now or a close of the app to reach 0.1.13.
- **Version reporting (migration 096, app 0.1.10+):** the app sends `X-DFW-Version: x.y.z` on device-token requests; `deviceFromRequest` stores it in `workspace_devices.app_version` with the 5-minute last-seen update. The Workspace page shows each PC's version, and "update waiting" when it's older than the uploaded installer. Empty means 0.1.9 or older (or not seen since).
- No code-signing certificate yet: document the SmartScreen "More info → Run anyway" step in `INSTALL.md`; leave signing config ready for later.

## 7. CRM changes (branch `feat/workspace-activity`)

1. **Migration (next number, with undo file):**
   - `workspace_devices` (id, account_id, user_id, device_name, token_hash, created_at, last_seen_at, revoked_at)
   - `workspace_activity` (id uuid PK — idempotent, account_id, user_id, device_id, job_id null, domain, path null, title null, category, started_at, ended_at, active_seconds, idle_seconds, created_at). Indexes on (account_id, user_id, started_at), (job_id).
   - RLS: only owners read activity rows (everyone's); Team Leaders and staff read none, not even their own (migration 091, 5 Dec 2026, sv's decision). Devices: each person reads their own; owners read all. Inserts only via the API (service role).
2. **API:**
   - `POST /api/workspace/pair` (logged-in user) → one-time pairing code (10 min) ; `POST /api/workspace/devices` (app, with code) → device token (store hash only).
   - `POST /api/workspace/activity` (device token) → batch insert, max 500 rows, idempotent on `id`, server re-applies masking/stripping as a second safety net.
   - `GET /api/workspace/jobs` (device token) → the user's open jobs for the job picker.
   - Admin: list/revoke devices.
3. **UI:**
   - Job card: **"Open in Workspace"** button (deep link) + **"Time logged"** (total active minutes, by portal; owners only).
   - **Workspace report** (owners only): per person per day — active time on portals, work, non-work, other, idle; per person per site (known portals named, e.g. all `*.gst.gov.in` addresses = "GST portal"; time opened in Chrome kept apart; breaks left out); per job/client totals; date filters; CSV export (per day, and per site with `view=sites`).
   - Team Leaders and staff see only the download, pairing and their own devices on the Workspace page; no tracked time.
4. **Daily report hook:** add Workspace totals per person to the daily report when it's built.
5. **Retention:** scheduled job deletes `workspace_activity` older than 90 days (add to the scheduler's job list; off until sv enables).

## 8. Phases

| Week | App | CRM |
|---|---|---|
| 1 | Shell (two panes, tabs, quick buttons, job bar), pairing, tracking engine + SQLite + sync, masking + tests, installer | Tables, pairing + activity + jobs APIs, tests |
| 2 | Downloads to job folders, idle + private break, deep link, auto-update, DSC/portal checklist on a real PC | "Open in Workspace", time on job card, Workspace report, retention job |
| 3 | **Pilot on 2 PCs** (sv chooses), fixes | Fixes; report polish |

Exit criteria for the pilot: all four portals work (or have a documented fallback), no data loss over 3 days, reports match a manual check of one person's day within ±10%, staff feedback collected.

## 9. Later (not now)
Strict mode (block portals in Chrome/Edge via policy) · auto-upload of downloads to the job · Tally/Winman time via a desktop watcher · per-client time vs fee report · code signing · multi-firm build for other CA firms.

## 10. [HUMAN] checklist for sv
- [ ] Monitoring policy signed by every staff member **before** install
- [ ] Choose 2 pilot PCs/people; confirm the update URL path
- [ ] Run the week-1 DSC/portal checklist with the agent on a real office PC
- [ ] Approve the CRM migration (backup + undo ready) before it runs on production
- [ ] After the pilot: decide on rollout and strict mode
## 11. Chrome extension (8 Dec 2026, sv: "option a")

Staff can do Gmail/Drive work in Chrome instead of the app, so a Chrome extension (`ERP_DCF/extension`, see its
README) logs Chrome time too. The firm's Gmail addresses are ordinary @gmail.com accounts, so Google's own activity
reports (Google Workspace only) aren't available.

- **Work sites only:** portal and work-list domains (`src/lib/workspace/privacy.ts`) are logged by name; every other
  site is logged as domain **`other`** (category `other`, no path, no title). Portal paths and titles follow §4.
- **No clicks**, no page contents, nothing injected into pages; not in Incognito. Time counts only while a Chrome window
  has focus. Private break as in the app.
- **Pairing:** the same CRM pairing code. `POST /api/workspace/devices` with `kind: "chrome"` names the device
  `Chrome · <name>`. For devices with that prefix the activity API enforces the work-only rule itself
  (`checkSegment(..., { workOnly: true })`), so a modified extension can't store more. No migration needed.
- **Report:** `other` shows as "Other sites (Chrome)" in By site.
- Staff must be told (monitoring policy) before it's installed. Force-install via Chrome policy so it can't be removed.

## 12. Picker: jobs, tasks, clients (11 Dec 2026, app 0.1.11, migration 102)

The app's picker ("What are you working on?") has three tabs: **Jobs**, **Tasks** and **Clients**.

- **Lists:**
  - Mine by default: jobs and open tasks assigned to me, clients I handle.
  - Tick "All …" for everyone's.
  - Jobs and tasks are filtered in the app as you type. Clients are searched by the CRM (name, company, phone; 100 at a time).
- **What each segment carries:** `job_id`, `action_item_id` and `contact_id`.
  - A task sends its job and client too.
  - A client sends only itself.
  - Changing what you're on closes the segment.
- **The CRM fills in and checks** (`/api/workspace/activity`):
  - The client comes from the job or task when the app didn't send one. So job time from older apps also counts for the job's client.
  - A task's job is filled in the same way.
  - Ids from another account are dropped (the time is kept).
- **Reports (owners only, as before):** the Workspace page adds **By client** and **By task** next to By job.
- **Download folders:**
  - Jobs keep their folders.
  - A task saves under `<client>\Task - <title>`.
  - A client saves under `<client>`.
- **Saved session:** `session.json` keeps the kind and id (`work`); `jobId` is still written for jobs.
- **API:** `GET /api/workspace/work?kind=job|task|client&scope=mine|all&q=&id=` (Bearer device token).
  - Older apps keep using `/api/workspace/jobs` (unchanged).
  - 0.1.11 falls back to it for jobs if `/work` returns 404.
- **Database:** `workspace_activity.action_item_id`, `workspace_activity.contact_id` (nullable, ON DELETE SET NULL).
  - Undo: `supabase/undo/102_workspace_task_client.undo.sql`.
  - Before 102 the CRM stores the time without these two fields.
- **Staff:** the monitoring policy should say time is now recorded per task and per client, not only per job.

## 13. Linked break: CRM clock and app (11 Dec 2026, app 0.1.12, migration 105)

One break button is enough: the app's break and the CRM clock (Clock in / Break / Resume / Clock out) move together.

| Done in | What happens |
|---|---|
| App: **Take a break** (while clocked in) | The CRM shift goes on break (same as pressing Break in the CRM). |
| App: **End break** | The CRM shift resumes. |
| CRM: **Break** | The app pauses tracking within 30 s. |
| CRM: **Resume** | The app resumes tracking within 30 s. |
| CRM: **Clock out** | The app ends any break and tracks nothing ("Clocked out") until the person clocks in again. Only for the rest of that day (India time). |
| App break while **not clocked in** | A private break only, as before. The CRM is not changed. |

- **The CRM clock is the truth.** The app checks it every 30 s and after each press (`shared/shift-link.ts`).
  - A press made offline is sent on the next check.
  - Locking or sleeping the PC never changes the CRM clock. After sleep, the app goes back on break if the CRM shift is still on one.
- **Clocking in and out stay in the CRM.** The app can only start or end a break.
- **The CRM clock widget** checks every minute, so a break started in the app shows up there too.
- **Staff who don't use the CRM clock** see no change.
- **API:** `GET /api/workspace/shift` gives `{ status: none|active|paused, clocked_out_today, break_started_at }`. `POST /api/workspace/shift { action: start_break|resume }` changes the break. Both use the Bearer device token.
  - 409 = not possible now (e.g. not clocked in), with the current state.
  - 503 before migration 105: the app's break stays private, and CRM breaks still pause the app.
  - Older CRM (404): the app asks again every 10 minutes.
- **Database:** `wam_app_break(user, action)` (migration 105). It is like `wam_transition()` but only for the server, and only for start_break and resume. Undo: `supabase/undo/105_wam_app_break.undo.sql`.
- **Not linked:** the Chrome extension's break is still separate.
- **Staff:** a break in either place now pauses both. "Clocked out" in the app means it is not tracking.
