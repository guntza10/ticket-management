-- AlterTable
--
-- A migration of its own, because Postgres refuses to use an enum value that was
-- added in the transaction still adding it: ALTER TABLE ... SET DEFAULT 'new' in the
-- migration above fails with "unsafe use of new value of enum type".
ALTER TABLE "ticket" ALTER COLUMN "status" SET DEFAULT 'new';
