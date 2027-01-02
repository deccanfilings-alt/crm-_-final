# Office files

Open the office server's folders from any approved computer (staff office
PCs in the office, laptops at home) through the Workspace app. Needs
migration 113 and Workspace app 0.1.17 on the office server and every
computer. Migration 114 adds the Office PC / Laptop label.

## How it works

- **The office PC** runs the Workspace app, paired with an **owner's** login.
  Tray icon → **Office server → Share this PC's folders**, then **Add a shared
  folder…** for each folder (e.g. `D:\Clients`). Folder paths never leave the
  PC; the CRM only knows their names.
- **Computers** (staff office PCs and laptops, handled the same way) run the
  Workspace app, paired with the person's own login. A new computer needs no
  setup on the office server. When it opens **Office files** before it's
  approved, owners and Team Leaders get a bell + push alert
  (`office_files_request`, at most once a week per computer). They approve it
  once in the CRM (**Office files → Computers**), one at a time or with
  **Approve selected**, and can mark it **Office PC** or **Laptop** (a label
  only). Owners' own computers need no approval.
- **Hybrid plan:** run Office files next to the Windows shared folders for a
  week or two, then stop Windows sharing on the office server (or keep it only
  for internet outages: Office files needs the internet to connect, even
  inside the office).
- **Who sees what:** in **Office files → Shared folders** an owner ticks which
  roles see each folder (Team Leaders, Staff, Viewers). Owners see all.
  **View only** folders open on the laptop but can't be saved as a copy or
  uploaded to (someone determined could still copy what's on their screen).
- **Using it:** **Office files** in the app's top bar (or the tray). Browse,
  search by name, **Open** (a copy opens in Excel / the PDF reader, cleared
  later), **Save a copy**, **Upload** into the current folder (an existing
  name is never overwritten: "GST (2).pdf"). Nothing can be deleted or renamed
  through Office files.
- **Edit and Save back** (app 0.1.20+, folders that aren't view only):
  **Edit** locks the file on the office server (others can still open it,
  but see "Being edited by Ravi (OFFICE-PC-07)") and opens a copy; after
  saving it in Excel / Word, **Save back** replaces the office file. The old
  version is kept first in a hidden `.dfw-versions` folder next to it (last
  10 per file). If the file changed on the office server meanwhile, nothing is
  overwritten: the new version goes next to it as "GST (Ravi's changes).xlsx".
  The lock goes on **Done editing** or disconnect (12 hours at most). Edit
  copies are kept in the app's own folder until Done editing, so closing the
  app doesn't lose changes. Saving back is logged as an upload.
- **Log:** every open, download and upload (who, which file, size, when,
  which laptop) is in **Office files → File log** (owners only). Staff must be
  told about it (monitoring policy) before it's switched on.

## The connection

The laptop and the office PC connect directly (WebRTC data channel,
encrypted), like Team Chat calls. The CRM only passes the connection details
between them (`office_sessions`), over HTTPS with each app's device token, and
never sees or stores the files. When the two can't reach each other directly,
the call relay (TURN, `TURN_URLS` etc., see team-chat.md) carries the
encrypted data; that counts towards the relay's monthly allowance.

- The office PC waits at `GET /api/workspace/office/server/wait` (25 s at a
  time; that's also its "online" signal). A laptop asks at `POST
  /api/workspace/office/sessions` with its offer; the office PC answers at
  `POST /api/workspace/office/server/answer`; the laptop waits for it at `GET
  /api/workspace/office/sessions/:id`.
- Access is checked on every wait: a laptop that's revoked, unapproved,
  unpaired or whose person left the account is cut off within seconds, and
  folder changes reach connected laptops within half a minute.
- A connection lasts 15 minutes unless the open window keeps it going.
- The office PC checks every path: inside a shared folder (after following
  shortcuts / junctions), no `..`, no drive letters, no `:` streams. Uploads
  go to a `*.dfw-part` file first and are renamed only when complete.

## Office PC checklist

- Windows power settings: **never sleep** (the app also keeps it awake while
  sharing). The screen may turn off.
- Keep the Workspace app running (closing its window keeps it in the tray
  while sharing; Quit from the tray stops sharing).
- **Start with Windows** stays ticked in the tray menu.

## Code

CRM: `src/lib/office/` (rules, server helpers), `/api/workspace/office/*`
(the app), `/api/office-files/*` and `/workspace/office-files` (the page).
App (ERP_DCF): `src/main/office-server.ts`, `office-host.ts` (file
requests), `office-client.ts`, `src/office-ui/*` (windows),
`src/shared/office-protocol.ts`.
Bulk approve: `PATCH /api/office-files/laptops`; approval alert:
`src/lib/office/request-alert.ts`.
Undo: `supabase/undo/113_office_files.undo.sql`, `114_office_computer_kind.undo.sql`.
