# Team Chat

Channels and 1-to-1 messages for staff, at **Team Chat** in the sidebar.
Push alerts are described in [notifications.md](notifications.md).

## Sending

- A message shows in the chat straight away as **Sending…**, and the box is
  free for the next one.
- If it can't be sent (no internet, server refused) it stays in the chat as
  **Not sent** with the reason, and **Retry** / **Discard** buttons. It is never
  lost silently. (Not-sent messages live only on that screen: closing the tab
  drops them.)
- Code: `src/lib/team-chat/outbox.ts`, used by the Team Chat page.

## Drafts

- Text, @mentions and attached files you haven't sent are kept **per chat**:
  switch to another chat and back, or reload, and your draft is still there.
  Switching chats never carries text or files into the wrong chat.
- Drafts are kept in that browser only, for 14 days.
- Code: `src/lib/team-chat/drafts.ts`.

## Search

- **All chats:** the search box at the top of the chat list (Alt+K) finds
  chats by name and, below them, **messages** in every chat you can see,
  newest 50 first, with the chat, sender, date and the words highlighted.
  Click one to open that chat at the message (older messages are loaded until
  it appears, up to about 1,250 back).
- **One chat:** the magnifier in the chat header lists matching messages from
  the whole chat (not just what's on screen) in a side panel; click to jump.
- Search runs as you, so the database's own rule decides what can be found:
  DMs only for the two people in them, private rooms only for members and
  admins. Code: `/api/team-chat/search`, `src/lib/team-chat/search.ts`.
- File names aren't searched; use "Media, files and links" for files.

## Keyboard

| Key | Does |
| --- | --- |
| Enter / Shift+Enter | Send / new line |
| ↑ (in an empty box) | Edit your last message |
| Enter / Esc (while editing) | Save / cancel the edit |
| Esc | Cancel the reply you're writing; close in-chat search |
| Alt+K | Search chats and messages (Enter opens the first matching chat) |
| Alt+↑ / Alt+↓ | Previous / next chat |

Ctrl+K stays the CRM-wide search.

## Phones

Below tablet width the chat list fills the screen; opening a chat shows it full
screen with a back arrow. On touch screens the **⋯** button next to a message
shows its actions (react, reply, make a task, edit, delete). With a keyboard,
Tab reaches the same actions.

## Photos, videos and files (also in Inbox)

Team Chat and Inbox share the same pieces (`src/components/media/`):

- **In the chat:** one photo keeps its shape (grey placeholder while it
  loads); several photos in one message become a 2×2 grid with "+N". Videos
  show a play button. Voice notes have play/pause, a seek bar, 1× / 1.5× / 2×
  speed and Download. Files show as cards with a PDF / XLS / DOC tile, size,
  Open and Download.
- **Full-screen viewer** (tap a photo or video): sender and time, Download,
  Open in a new tab, Reply, Show in chat; ← / → or swipe through every photo
  and video in the chat; zoom with scroll, double-click, pinch or + / −, drag
  to move; Esc closes.
- **Media, files and links** (picture icon in the chat header): every photo,
  file and link in the chat, newest first, each with Show in chat. Team Chat
  asks the server for the whole chat (latest 500 messages with files or
  links); Inbox already has the whole conversation loaded.
- **Download** always saves: links go to routes that answer "save as"
  (`?download=<name>` on `/api/whatsapp/media/<id>` and
  `/api/media/chat-media/<path>`, and `/api/team-chat/files?path=…&download=…`).
  The old Inbox button opened a `blob:` pop-up, which the Workspace app
  blocks, so it did nothing there.
- Team Chat photos sent from now on also get a small preview copy
  (`thumb_<name>.jpg`, longest side 480px) so chats load fast on phones.
  Older photos use the full file. You can now attach up to 10 files at once.
- `/api/team-chat/files` checks that the file belongs to your account and a
  chat you can see; otherwise 404.

## Pin, mute, archive, forward (migration 110)

- **Pin:** hover a message (⋯ on phones) → pin icon. Anyone in the chat can
  pin; up to 3 per chat, a 4th replaces the oldest. The pinned bar under the
  chat header shows them ("1 of 3"); click goes to the message and moves to
  the next pin; × unpins.
- **Mute** (chat ⋯ menu in the list or the header): 8 hours, 1 week or
  Always. No alert or phone push for that chat; its unread count turns grey
  and leaves the Team Chat menu badge. @mentions still alert you.
- **Archive:** moves the chat into "Archived" at the bottom of the list, just
  for you. It stays there when new messages come (count shown on the
  Archived row). Search still finds archived chats.
- **Forward** (arrow icon on a message): up to 5 chats at once. Files are
  copied into each chat's folder so people there can open them; @mentions are
  not repeated; the copy says "Forwarded".
- Data: `team_messages.pinned_at / pinned_by / forwarded`, `team_room_prefs`
  (each person's own `muted_until`, `archived_at`; 9999-12-31 = muted
  always). Before migration 110 runs, pin / mute / archive are hidden and
  Forward works without the label.
- Code: `/api/team-chat/prefs`, `/api/team-chat/rooms/<id>/pins`,
  `/api/team-chat/forward`, `src/lib/team-chat/prefs.ts`; muted people are
  skipped in `src/lib/team-chat/notify.ts`.

## Threads, reminders, tasks, formatting (migration 111)

**Formatting** (no database change) works like WhatsApp: `*bold*`, `_italic_`,
`~strike~`, `` `code` `` and ```` ``` ```` blocks. A line starting with `- ` shows
as a bullet. Select text and press Ctrl+B (bold), Ctrl+I (italic),
Ctrl+Shift+X (strike) or Ctrl+E (code) to add or remove the marks. Marks only
count at word edges, so `2*3*4` and `file_v2_final.pdf` stay as typed
(`src/lib/team-chat/format.ts`).

The rest needs migration 111 and stays hidden until it has run:

- **Threads.** "Reply in thread" on any message opens a side panel with the
  message, its replies and a reply box (with its own draft). Replies stay out
  of the main chat; the message shows "3 replies · time". Only the person who
  started the thread, everyone who replied and anyone @mentioned get an alert
  ("🧵 Thread in #chat", one per thread). Thread replies don't count as unread
  in the chat list. Deleting the first message deletes its replies too (the
  delete button says so). A search hit inside a thread opens the thread.
- **Remind me.** The ⏰ button: in 20 minutes, 1 hour, 3 hours, tomorrow 9 AM,
  or a chosen date and time (up to 90 days). Only you get it, in the bell and
  as a pop-up, and only if you can still see the chat. The reminder is sent by
  the existing task-reminders job (every 5 minutes), so it can come up to 5
  minutes late. Click the "Reminder · time" chip on the message to change or
  cancel it.
- **Tasks on messages.** A task made with "Convert to Task" now shows on its
  message: title, status, who has it and the due date, with "Mark done"
  (tasks in review are finished from Tasks). Tasks made before 111 aren't
  linked.

Code: `src/lib/team-chat/threads.ts` (helpers), `reminders.ts` (sending),
`/api/team-chat/reminders`, `/api/team-chat/rooms/[roomId]/messages?thread=`,
`src/components/team-chat/thread-panel.tsx`, `remind-dialog.tsx`.
Undo: `supabase/undo/111_team_chat_threads_reminders.undo.sql` (thread replies
then show in the main chat again).

## Calls (migration 112)

Voice and video calls between staff: one to one in direct messages, and group
calls in channels. Needs migration 112; until then the buttons don't show.

- **Call:** 📞 (voice) or 🎥 (video) in a direct message's header. The other
  person gets a ringing card on whatever CRM page they're on, plus a phone alert.
  They can answer, answer voice-only (video calls) or decline. It rings for 40
  seconds.
- **Channel call:** 📞 or 🎥 in a channel's header starts a call. Nobody is
  rung: everyone in the channel (except those who muted it) gets "📞 Call in
  #gst · Asha started a voice call · Join" in the bell and on their phone, and
  the channel shows a "🔴 Voice call · Asha, Ravi · Join" bar while it's on.
  People join and leave as they like (up to 5). One call per channel at a time:
  pressing 📞 while one is on joins it. It ends when the last person leaves,
  and the chat shows "📞 Voice call · 12:30 · 3 people".
- **In the call:** mute, camera on/off, share your screen (computers), full
  screen or a small window in the corner. The call keeps going while you move
  around the CRM. Closing the tab hangs up.
- **Afterwards** the chat shows "📞 Voice call · 4:12", "📞 Missed voice call"
  or "declined", and a missed call stays in the bell as "📞 Missed voice call".
- **Busy:** you can't join a second call, or ring someone who's already in a call or being rung.
- **Privacy:** sound and video go straight between the two computers (WebRTC,
  encrypted) and never through the CRM's server. Nothing is recorded. Only who
  called whom, when and for how long is kept (`team_calls`,
  `team_call_participants`). Staff should be told about the call history.
- **No call server:** every person's computer sends to every other one, so a
  call can have up to 5 people. Bigger calls would need a paid call service.
- **Networks that block calls (the relay):** two computers on the same office
  network, or on mobile data (Jio, Airtel), often can't reach each other
  directly; the call then answers but stays on "Connecting…" and after 25
  seconds says it couldn't connect. A relay (TURN) carries those calls. We use
  Cloudflare's: set `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN` in
  Hostinger (Cloudflare dashboard → Realtime → TURN Server → create a key). The
  CRM asks Cloudflare for passwords that last 6 hours, a fresh set every hour.
  Cloudflare: first 1,000 GB a month free, then $0.05/GB (check their pricing
  page). Any other TURN service works with `TURN_URLS`, `TURN_USERNAME`,
  `TURN_CREDENTIAL`. Relayed calls are still encrypted end to end. The browser
  console shows `[call] connected` / `[call] couldn't connect` with the route.
- **Browser:** the browser asks once for the microphone / camera. If it was
  blocked, allow it from the lock icon by the address. The Workspace app needs
  its own update to allow them.

Code: `src/lib/team-chat/calls.ts` (rules), `call-server.ts`,
`/api/team-chat/calls`, `src/lib/calls/engine.ts` (WebRTC),
`src/components/calls/*`. Undo: `supabase/undo/112_team_calls.undo.sql`.
