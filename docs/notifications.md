# Staff alerts (notifications)

Alerts land in the bell (top bar). While a CRM tab is open, a new alert also plays a chime and
shows a pop-up in the CRM. Once a person allows notifications (bell → **Enable**, or Alert
settings → **Turn on**), alerts also reach that browser as desktop / phone notifications, **even
when the CRM is closed** (web push, below).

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

## Team chat (`team_message`, `team_mention`)

- **Every message** in a chat you can see alerts you: direct chats, public channels (#general etc.)
  and private channels you're a member of. Not your own messages.
- **One alert per chat**, updated as more arrive ("💬 #general · 3 new messages · Ravi: latest"),
  until it's read. Opening the chat marks it read.
- **@mentions** in a channel still get their own mention alert (and no second one for the same message).
- **On the Team Chat page** there are no pop-ups from the bell: the page shows the counts and chimes itself.
- **The Team Chat menu item** shows the total unread messages.
- **Order:** the chat with the newest message is on top, in Channels and in Direct messages, live
  and after a reload (your own messages count too).
- The **Team chat** switch in Alert settings stops the pop-ups; the bell still gets them.
- Code: `src/lib/team-chat/notify.ts` (called from `/api/team-chat/rooms/[roomId]/messages`).

### Team chat: Seen (12 Dec 2026)

Under my newest message in the open chat: **Seen 3:42 pm** in a DM, **Seen by Ravi, Meena and 2 others** in a channel
(hover for each person's time). Logic `src/lib/team-chat/seen.ts`; read times from
`GET /api/team-chat/rooms/[roomId]/read` (other current members of the account only). No migration: it uses
`team_room_reads` (059), the same "read up to" time that drives unread counts, so Seen means the person opened the
chat after the message was sent. When someone opens the chat, the others see it straight away (a broadcast on the
room's realtime channel).

**Staff are told:** a line under the message box in every chat says read receipts are on. Add it to the monitoring
policy too: *"In Team Chat, people in a chat can see when you have opened it and seen their messages."*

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

## Alerts with the CRM closed (web push)

- **Turning it on:** allowing notifications is all it takes. The CRM then registers its service
  worker (`public/sw.js`) and saves the browser (`POST /api/push`, table `push_subscriptions`,
  migration 104). It's per browser: each computer or phone is turned on separately.
- **Every alert is pushed**: all alerts go through `insertNotifications()`
  (`src/lib/notifications/insert.ts`), which saves the alert and then pushes it
  (`src/lib/notifications/push.ts`). Client-message alerts push each update, with one notice per
  chat on the device (the newest replaces the last). **New code that alerts staff must use
  `insertNotifications()`**, not a plain insert, or it won't be pushed.
- **No doubles:** if a CRM tab is in front, the device notice is skipped (the tab already showed
  it). With push on, the tab no longer shows its own desktop notice; the service worker does.
- **Settings apply**: team chat / tasks switched off and quiet hours stop the push too; Sound off
  makes it silent.
- **Clicking** the notice opens or focuses the CRM on the right page (only CRM pages).
- **Signing out** turns push off for that browser. **Sign out of all devices** (Settings →
  Sessions) turns it off everywhere. Someone else signing in on the same browser takes it over.
- Browsers that unsubscribe or expire are forgotten automatically.
- **Phones:** Android Chrome works in the browser. iPhone (iOS 16.4+) only after **Share → Add to
  Home Screen** and opening the CRM from that icon (`src/app/manifest.ts`).
- **Set-up (server):** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and optionally `VAPID_SUBJECT` in
  the environment (see `.env.local.example`). Without them, or before migration 104, nothing is
  pushed and everything else works as before.

## Chat assigned to you

Assigning a chat in the Inbox (chat header **Assign**, or the contact panel) goes through
`POST /api/conversations/:id/assign` (`src/lib/inbox/assign.ts`). It saves the change with the
person's own permissions (RLS, Agent and up), then, if the chat went to someone else, saves a
`conversation_assigned` alert for them: **"Chat assigned to you: <client>"**, "<name> assigned this
chat to you". So it shows in their bell, pops up in an open CRM tab, and is pushed to their browsers
and phone (following their alert settings and quiet hours). No alert when you assign a chat to
yourself, unassign it, or pick the person it already has. Chats assigned some other way (an
automation, a handoff) still get the quick in-tab pop-up; handoffs also save their own alert.

## Other alert types

task_assigned, task_comment, task_review_needed, task_review_rejected, job_assigned, team_message,
team_mention, conversation_assigned, system.
