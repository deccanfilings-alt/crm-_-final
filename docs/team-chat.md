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

## Keyboard

| Key | Does |
| --- | --- |
| Enter / Shift+Enter | Send / new line |
| ↑ (in an empty box) | Edit your last message |
| Enter / Esc (while editing) | Save / cancel the edit |
| Esc | Cancel the reply you're writing; close in-chat search |
| Alt+K | Find a chat (type, then Enter opens the first match) |
| Alt+↑ / Alt+↓ | Previous / next chat |

Ctrl+K stays the CRM-wide search.

## Phones

Below tablet width the chat list fills the screen; opening a chat shows it full
screen with a back arrow. On touch screens the **⋯** button next to a message
shows its actions (react, reply, make a task, edit, delete). With a keyboard,
Tab reaches the same actions.
