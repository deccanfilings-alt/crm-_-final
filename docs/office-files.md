# Office files

Open the office PC's folders from anywhere (work from home) through the
Workspace app. Needs migration 113 and Workspace app 0.1.17 on both the office
PC and the laptops.

## How it works

- **The office PC** runs the Workspace app, paired with an **owner's** login.
  Tray icon → **Office server → Share this PC's folders**, then **Add a shared
  folder…** for each folder (e.g. `D:\Clients`). Folder paths never leave the
  PC; the CRM only knows their names.
- **Laptops** run the Workspace app, paired with the person's own login. An
  owner or Team Leader approves each laptop once in the CRM (**Office files →
  Laptops**). Owners' own laptops need no approval.
- **Who sees what:** in **Office files → Shared folders** an owner ticks which
  roles see each folder (Team Leaders, Staff, Viewers). Owners see all.
  **View only** folders open on the laptop but can't be saved as a copy or
  uploaded to (someone determined could still copy what's on their screen).
- **Using it:** **Office files** in the app's top bar (or the tray). Browse,
  search by name, **Open** (a copy opens in Excel / the PDF reader, cleared
  later), **Save a copy**, **Upload** into the current folder (an existing
  name is never overwritten: "GST (2).pdf"). Nothing can be deleted or renamed
  from outside the office.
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
Undo: `supabase/undo/113_office_files.undo.sql`.
