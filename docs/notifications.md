# Staff alerts (notifications)

Alerts land in the bell (top bar). While a CRM tab is open, a new alert also plays a chime, shows a
pop-up in the CRM and, if the browser allows it, a desktop notification. Alerts don't arrive while
the CRM is closed yet; that's step 2 (web push).

## Client WhatsApp messages (`client_message`)

When a client sends a WhatsApp message (and a running flow didn't take it), the CRM alerts:

| Chat | Who is alerted | Setting |
|---|---|---|
| Assigned to someone | that person | My chats |
| Not assigned, but the client has a handler | the handler | My clients |
| Neither | the Owner, Team Leaders and Team Members (not Viewers) | Unassigned chats |

- **One alert per chat.** More messages update the same alert ("3 new messages · latest text")
  instead of adding new ones, until it's read. The chime plays at most once every 20 seconds per chat.
- **Opening the chat** in the Inbox marks its alert read. If you already have that chat open on
  screen, there's no pop-up at all.
- Code: `src/lib/notifications/client-message.ts` (called from the WhatsApp webhook). It never
  stops a message from being saved; a failed alert is only logged.

## Alert settings (each person)

Bell → ⚙ **Alert settings**: My chats, My clients, Unassigned chats, Team chat, Tasks and jobs,
Sound, Quiet hours (India time) and desktop pop-ups.

- Turning off **My chats / My clients / Unassigned chats** stops those alerts being created.
- Turning off **Team chat** or **Tasks and jobs**, or quiet hours, only stops the pop-up and chime;
  the alert still goes into the bell.
- Stored in `notification_preferences` (migration 103), one row per person. With no row, or before
  migration 103 is run, everything is on.
- API: `GET/PUT /api/notifications/preferences`. `PATCH /api/notifications` with
  `{ "conversation_id": "…" }` marks a chat's alerts read.

## Other alert types

task_assigned, task_comment, task_review_needed, task_review_rejected, job_assigned, team_message,
team_mention, conversation_assigned, system.
