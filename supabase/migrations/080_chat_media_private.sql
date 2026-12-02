-- 080: Make the chat-media bucket private.
--
-- Until now chat-media (migration 023) was a public bucket: anyone who
-- had or guessed a file's URL could download it without signing in,
-- whatever the storage policies said (public buckets skip RLS on
-- reads). The app now serves these files through signed URLs that
-- expire after about an hour:
--   - staff screens load them via /api/media/chat-media/<path>, which
--     checks the viewer's account, then redirects to a signed URL;
--   - WhatsApp sends, template submissions and client-facing quote /
--     invoice documents sign them on the server.
--
-- Deploy the app version that does this BEFORE or together with this
-- migration: with the bucket private, the old public links stop
-- loading. Stored links are not rewritten; the app reads the file path
-- out of them.
--
-- Member read/write policies from 023 / 067 stay as they are.
-- Safe to re-run.

UPDATE storage.buckets
SET public = false
WHERE id = 'chat-media';
