/**
 * Clears job-agent feed data for accuracy re-sync testing.
 * Keeps career profile, preferences, resume, and source connections.
 *
 * Usage:
 *   dotenv -e .env -- ts-node --transpile-only scripts/clear-job-feed.ts
 *   dotenv -e .env -- ts-node --transpile-only scripts/clear-job-feed.ts --email=you@example.com
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not configured');
  }

  const emailArg = process.argv
    .find((arg) => arg.startsWith('--email='))
    ?.slice('--email='.length)
    ?.trim();

  const pool = new Pool({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    const users = emailArg
      ? await prisma.user.findMany({
          where: { email: { equals: emailArg, mode: 'insensitive' } },
          select: { id: true, email: true },
        })
      : await prisma.user.findMany({
          where: {
            OR: [
              { jobMatches: { some: {} } },
              { jobApplications: { some: {} } },
              { jobSourceConnections: { some: {} } },
            ],
          },
          select: { id: true, email: true },
        });

    if (!users.length) {
      console.log('No matching users with job data.');
      return;
    }

    for (const user of users) {
      const connections = await prisma.userJobSourceConnection.findMany({
        where: { userId: user.id },
        select: { id: true },
      });
      const connectionIds = connections.map((item) => item.id);

      const [matches, applications, syncRuns, rawListings] =
        await prisma.$transaction([
          prisma.jobMatch.deleteMany({ where: { userId: user.id } }),
          prisma.jobApplication.deleteMany({ where: { userId: user.id } }),
          prisma.jobSourceSyncRun.deleteMany({
            where: { connectionId: { in: connectionIds } },
          }),
          prisma.jobRawListing.deleteMany({
            where: { connectionId: { in: connectionIds } },
          }),
        ]);

      if (connectionIds.length) {
        await prisma.userJobSourceConnection.updateMany({
          where: { id: { in: connectionIds } },
          data: {
            discoveredCount: 0,
            lastSuccessAt: null,
            lastError: null,
            lastErrorAt: null,
            healthStatus: 'idle',
          },
        });
      }

      console.log(
        JSON.stringify({
          userId: user.id,
          email: user.email,
          deletedMatches: matches.count,
          deletedApplications: applications.count,
          deletedSyncRuns: syncRuns.count,
          deletedRawListings: rawListings.count,
          resetConnections: connectionIds.length,
        }),
      );
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
