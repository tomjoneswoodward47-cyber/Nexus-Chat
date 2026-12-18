-- New chat messages are readable directly. Legacy ciphertext may remain in
-- existing rows, but the application attempts decryption only as a recovery
-- path and never replaces unreadable rows with a blocking lock placeholder.
alter table public.messages drop constraint if exists messages_text_requires_encryption;
