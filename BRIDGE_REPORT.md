# Website ↔ CRM bridge: CRM side report

Contract: [docs/bridge-events.md](docs/bridge-events.md) (keep identical to the website repo's copy).

## Live on production (4 Dec 2026)

| Direction | What | Status |
|---|---|---|
| Website → CRM | `order_paid`, `documents_uploaded`, `item_status_changed`, `order_cancelled`, `order_placed_unpaid` (§4.1–4.5) → jobs | Live, `order_paid` proven with a real order |
| CRM → website | Item status and acknowledgement uploads (§12), outbox with retries | Live, proven 3 Dec 11:34 UTC |
| CRM → website | Import website orders (Jobs screen), nightly check | Built; nightly check needs `CRON_SECRET` + `CRON_JOBS` |
| Website → CRM | `whatsapp_sent` (§4.6): copies of website WhatsApps in CRM chats | **Built, not deployed** (branch `feat/bridge-whatsapp-copies`) |

Migrations on production: 080–085. 086 is new (below).

## New: `whatsapp_sent` (§4.6)

The website sends clients WhatsApp templates directly through Meta, on the CRM's number. Meta never
copies those to the CRM, so CRM chats showed the client's replies but not what the website sent, and
Meta's status webhooks for those messages updated nothing.

The website now sends a `whatsapp_sent` event (same endpoint and secret as the other events) after
each template it sends. The CRM:

1. finds the client by phone in the bridge account (`BRIDGE_ACCOUNT_ID`), or creates them;
2. finds that client's WhatsApp chat, or creates it **closed** (so it lands in nobody's open queue);
3. adds one outbound message labelled **"Website · Order #…"**: the approved template body filled
   with the params if the CRM has that template synced, otherwise the website's `summary`;
4. sends nothing, and leaves unread count, assignment and open/closed alone (only the chat's
   last-message preview changes, and only if this message is newer);
5. answers `duplicate` if a message with that `wa_message_id` already exists, and `ignored` if
   WhatsApp isn't connected in the CRM or `message.phone_number_id` is another number.

**Ticks.** Meta's sent / delivered / read webhooks can arrive before the copy (up to a minute). The
status webhook used to drop statuses for unknown message ids. Now, when a status matches neither a
message nor a broadcast recipient, it is kept in `whatsapp_status_backlog` for 48 hours; when the copy
arrives, the furthest status (read > delivered > sent; `failed` only if nothing was delivered) is
applied and the kept rows deleted. Rows older than 48 h are purged whenever a new one is kept.

Code: `src/lib/bridge/events.ts` (validation), `src/lib/bridge/whatsapp-copy.ts` (handler),
`src/lib/whatsapp/status-backlog.ts` (early statuses), `src/app/api/whatsapp/webhook/route.ts`
(status webhook), `src/components/inbox/message-bubble.tsx` (label).

The code also works before migration 086 is applied: the copy is stored without the label and early
statuses are dropped (as before).

### Migration 086 and undo

- `supabase/migrations/086_whatsapp_website_copies.sql`: two nullable columns on `messages`
  (`origin`, `website_order_id`; no default, so no table rewrite) and the table
  `whatsapp_status_backlog` (RLS on, service role only). Additive, safe to re-run.
- `supabase/undo/086_whatsapp_website_copies.undo.sql`: drops the table and the two columns.
  Copies already in chats stay; they lose the label.

Checked on an in-memory Postgres: runs twice, existing messages untouched, one row per
(message id, status), unknown statuses refused, RLS on, only `service_role` has grants, undo removes
everything and can run twice, re-apply after undo works.

### Switch-on steps

1. Back up the database: `node scripts/backup-prod.ts` (prints where the files went).
2. Supabase → SQL Editor (project `snbziflfpatsizeuvplo`) → paste and run
   `086_whatsapp_website_copies.sql`. Check:
   `select to_regclass('public.whatsapp_status_backlog'), (select count(*) from information_schema.columns where table_name='messages' and column_name in ('origin','website_order_id'));`
   → `whatsapp_status_backlog | 2`.
3. Merge `feat/bridge-whatsapp-copies` into `main` (Hostinger deploys the CRM, ~5–9 min).
4. Website: set `CRM_SEND_WHATSAPP_COPIES=true` and restart (redeploy) it.
5. Website Admin → Notifications → **Send test WhatsApp to me**.
6. CRM → Inbox → your own chat: the message appears from **Website**, with ticks that move to
   delivered / read. The chat's unread count doesn't change.

To switch off: set `CRM_SEND_WHATSAPP_COPIES=false` on the website. Nothing in the CRM needs to change.
