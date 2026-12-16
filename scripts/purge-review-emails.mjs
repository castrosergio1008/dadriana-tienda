#!/usr/bin/env node
// Purge review author emails per the privacy policy (DD-CAT-02):
// pending/rejected older than 30 days and approved older than 12 months have
// their email cleared. The name and the review stay. Idempotent; --dry-run
// only reports.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const dryRun = process.argv.includes('--dry-run');
const days = (n) => new Date(Date.now() - n * 86_400_000);

try {
  const stale = await prisma.review.findMany({
    where: {
      authorEmail: { not: null },
      OR: [
        { status: { in: ['PENDING', 'REJECTED'] }, createdAt: { lt: days(30) } },
        { status: 'APPROVED', createdAt: { lt: days(365) } },
      ],
    },
    select: { id: true },
  });
  if (dryRun) {
    console.log(`[purge-review-emails] dry-run: ${stale.length} email(s) would be cleared`);
  } else if (stale.length > 0) {
    await prisma.review.updateMany({
      where: { id: { in: stale.map((review) => review.id) } },
      data: { authorEmail: null },
    });
    console.log(`[purge-review-emails] cleared ${stale.length} email(s)`);
  } else {
    console.log('[purge-review-emails] nothing to purge');
  }
} finally {
  await prisma.$disconnect();
}
