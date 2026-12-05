/**
 * Read-only probe: fetch real job-alert emails through GmailService (same body
 * flattening as production), run the Phase 3 parser, and report per message.
 *
 * Usage:
 *   dotenv -e .env -- ts-node --transpile-only scripts/probe-gmail-alerts.ts <outDir> [gmail query]
 *
 * Writes <outDir>/messages.json (raw flattened bodies) and <outDir>/report.json.
 * Output contains personal email content: keep <outDir> outside the repo.
 */
import { ConfigService } from '@nestjs/config';
import { mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import configuration from '../src/config/configuration';
import { parseJobAlertMessages } from '../src/job-agent/connectors/gmail-alerts.parser';
import { validateListingForFeed } from '../src/job-agent/connectors/gmail-alerts.validate';
import { GmailService } from '../src/outreach/gmail.service';
import { PrismaService } from '../src/prisma/prisma.service';

const DEFAULT_QUERY =
  'newer_than:30d from:(jobalert.indeed.com OR match.indeed.com OR naukri.com OR instahyre.com OR jobalerts-noreply@linkedin.com)';

async function main() {
  const outDir = process.argv[2];
  if (!outDir) throw new Error('usage: probe-gmail-alerts.ts <outDir> [query]');
  const query = process.argv[3] || DEFAULT_QUERY;

  const config = new ConfigService(configuration());
  const prisma = new PrismaService(config);
  await prisma.$connect();
  try {
    const connections = await prisma.userGmailConnection.findMany({
      select: { userId: true },
    });
    if (connections.length !== 1) {
      throw new Error(
        `expected exactly one Gmail connection, found ${connections.length}`,
      );
    }
    const gmail = new GmailService(config, prisma);
    const messages = await gmail.listDiscoveryMessages(connections[0].userId, {
      query,
      maxResults: 40,
    });

    const report = messages.map((message) => {
      const listings = parseJobAlertMessages([message]);
      return {
        id: message.id,
        from: message.from,
        subject: message.subject,
        listings: listings.map((listing) => ({
          title: listing.title,
          company: listing.companyName,
          location: listing.locationText,
          remote: listing.remoteClass,
          externalId: listing.externalId,
          applyUrl: listing.applyUrl,
          via: (listing.payload as { parsedVia?: string })?.parsedVia,
          feed: validateListingForFeed(listing),
        })),
      };
    });

    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'messages.json'), JSON.stringify(messages, null, 2));
    writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    console.log(
      `messages=${messages.length} listings=${report.reduce((n, r) => n + r.listings.length, 0)} → ${outDir}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
