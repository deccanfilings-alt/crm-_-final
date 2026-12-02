-- UNDO for 080_chat_media_private.sql
-- Makes the chat-media bucket public again (its state before 080).
-- Instant; no files are touched. Run this if inbox media, quote logos
-- or WhatsApp media sends break after 080.

UPDATE storage.buckets
SET public = true
WHERE id = 'chat-media';

-- Check: should return  chat-media | true
SELECT id, public FROM storage.buckets WHERE id = 'chat-media';
