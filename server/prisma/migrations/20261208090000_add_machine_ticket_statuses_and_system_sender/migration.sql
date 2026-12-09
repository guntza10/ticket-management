-- AlterEnum
--
-- BEFORE 'open' rather than appended, because a native Postgres enum sorts by
-- declaration order and GET /api/tickets?sortBy=status reads that order. Appending
-- (what `prisma migrate dev` writes on its own) would sort a brand-new ticket after
-- a closed one.
ALTER TYPE "TicketStatus" ADD VALUE 'new' BEFORE 'open';
ALTER TYPE "TicketStatus" ADD VALUE 'processing' BEFORE 'open';

-- AlterEnum
ALTER TYPE "SenderType" ADD VALUE 'system';
