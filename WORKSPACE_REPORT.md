# Workspace: phase 1 report (5 Dec 2026)

Plan: `docs/workspace.md`. Nothing has been pushed, merged or run on production. Nothing is committed yet.

## Where the code is

| | Location | State |
|---|---|---|
| CRM | branch `feat/workspace-activity` (from `main` 4eedf8a), uncommitted | typecheck ✅, lint ✅ (0 errors), tests ✅ 1,082 passed, `next build` ✅ |
| Desktop app | `deccanfilings-alt/ERP_DCF` (private; local checkout `C:\df-workspace`) | typecheck ✅, lint ✅, tests ✅ 39 passed, installer built |
| Installer | `C:\df-workspace\release\DF-Workspace-Setup-0.1.0.exe` (122 MB) + `latest.yml` | unsigned |

## CRM changes

**Migration `087_workspace_activity.sql`** (undo: `supabase/undo/087_workspace_activity.undo.sql`). Additive and safe to re-run. Not applied.

- `workspace_pairing_codes`: one-time codes; only the hash is stored. Service role only.
- `workspace_devices`: only the token hash is stored. Signed-in users can read their own devices; Team Leader and owner can read all. `token_hash` can't be read from the browser.
- `workspace_activity`: the id comes from the app, which makes re-sends harmless. Categories are portal, work, non_work, other, break and external. Same read rules as devices, and only the server writes.
- Checked on PGlite (real Postgres): 15/15 pass.
  - The migration runs twice without error.
  - Agents see only their own rows, leads see the whole account, and other accounts see nothing.
  - Hashes and codes can't be read by signed-in users, nobody can write from the browser, and anon has no grants.
  - Undo removes the three tables and nothing else, and the migration can be re-applied after undo.
- The plan listed two tables. The third, for pairing codes, is needed so codes can be single-use and expire.

**API** (`src/app/api/workspace/`)

| Route | Who | What |
|---|---|---|
| `POST /pair` | signed-in user | 8-character code, 10 minutes, single use. Limit: 5 codes per 10 minutes. |
| `POST /devices` | the app | Exchanges the code for a device token (`dfw_…`). Limit: 10 per 10 minutes per IP. |
| `GET /devices`, `DELETE /devices/:id` | signed-in user | List or revoke. Leads can revoke anyone's device. |
| `POST /activity` | device token | Up to 500 segments per call, safe to repeat. **Privacy rules re-applied on the server**. A job from another account is dropped. |
| `GET /jobs` | device token | The user's open jobs, all open jobs (`scope=all`), or one job (`id=`) for the deep link. |
| `GET /report` | signed-in user | Per person per day and per job, up to 93 days, or as CSV. Staff see only their own time. |
| `GET /job-time` | any member | Total time on one job and per portal (totals only, no split by person). |
| `/api/cron/workspace-retention` | scheduler | Deletes activity older than 90 days. Added to `vercel.json`. It runs only once the scheduler is switched on (`CRON_SECRET`). If `CRON_JOBS` is set, add `workspace-retention` to it. |

**Screens**

- New **Workspace** page in the menu: make a pairing code, see and revoke devices, the report (totals, by day, by job), date range, person filter for leads, and CSV.
- The job drawer gets a **Workspace** section with **Open in Workspace** buttons for GST, Income Tax, MCA and TRACES, plus the **time logged**.

**Privacy (§4) in code:** `src/lib/workspace/privacy.ts`, the same file the app uses.

- Masks PAN, GSTIN, Aadhaar, phone (10 digits / +91) and e-mail.
- Keeps the domain only for non-portal sites.
- Never keeps a query string or fragment.
- Keeps no title for non-portal sites.
- 28 tests. They caught two bugs during the build, both fixed:
  - `+91…` numbers were being read as Aadhaar.
  - A PAN next to `_` (as in `ITRV_ABCDE1234F.pdf`) wasn't masked.

## App (week-1 items)

- **Done:**
  - two panes with a splitter (double-click hides the CRM)
  - tabs, quick buttons, address bar, back/forward/reload, find, zoom, print, PDFs
  - job bar with Change / None and a timer
  - pairing, with the key stored using DPAPI
  - tracking engine: 5-minute cap, 60-second blur rule, 5-minute idle, lock and sleep, private break, Open in Chrome
  - crash-safe local queue and sync every 60 s with backoff
  - downloads into client and job folders
  - deep link `dfworkspace://job/<id>?portal=gst`, including from the CRM pane
  - tray icon showing tracking status, with optional start with Windows
  - auto-update with the generic feed
  - installer (per machine, shortcuts, protocol)
  - Electron hardening (§5)
- **Smoke test** on this PC: the app opened, the CRM login loaded, and the GST login page opened in a tab. On quit, one segment was saved to the queue: `services.gst.gov.in`, `/services/login`, 13 s, no query string.

## Different from the plan, or not done

1. **Local store is a journal file, not SQLite.** Each write is fsync'd and replayed on start, and a torn line is skipped. It avoids a native module that would need rebuilding for every Electron version. Tests cover restart and a crash in the middle of a write.
2. **Downloads are not reported to the CRM.** They're saved to the job folders and shown in the app, but no file name or size is sent: there's no column for it yet. That's a later decision.
3. **Category rules are fixed in code** (portal, work and non-work lists). Admin editing in the CRM is later. The server's rules decide the category, and the app can't widen what's kept.
4. **The "Time logged" total on a job is visible to all members** (totals only). Per-person time follows RLS (own rows, or everyone for leads).
5. **Not tested end to end with the CRM.** That needs migration 087 on production, or a staging database.
6. **DSC / portal checklist (§2) not done.** It needs a real office PC with DSC (week 2, with you).
7. **Auto-update is off until code signing is decided** (Dec 2026); updates are installed by hand. When it's turned on: **the update URL isn't served yet.** `https://crm.deccanfilings.com/workspace/updates/` has to host `latest.yml` and the installer. Confirm the path and where the files live.
8. **No code signing.** SmartScreen will warn. `INSTALL.md` has the "More info → Run anyway" step.
9. **Local network access:** to let portals reach emSigner on `localhost`, Chromium's private-network checks are off for the whole app. Re-check after the DSC test.

## Waiting on you

- [x] **Commit:** both committed; the app is on GitHub as `deccanfilings-alt/ERP_DCF`.
- [ ] **Migration 087:** after a fresh backup (`scripts/backup-prod.ts`), your yes, then run in the SQL Editor. Then merge `feat/workspace-activity` to `main` (your yes).
- [ ] The monitoring policy is signed before any install. Choose the 2 pilot PCs.
- [ ] Confirm the update path.
- [ ] Run the week-1 DSC/portal checklist together on an office PC.
