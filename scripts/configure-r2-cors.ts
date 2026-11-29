/**
 * Apply Cloudflare R2 bucket CORS so browsers can PUT to presigned URLs.
 *
 * Usage:
 *   npm run r2:configure-cors
 *
 * Requires: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 * Optional: R2_CORS_ORIGINS (comma-separated; localhost:3000 always included)
 */
import {
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  S3Client,
} from '@aws-sdk/client-s3';

const DEFAULT_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function parseOrigins(raw?: string): string[] {
  const extra = (raw ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ORIGINS, ...extra]));
}

async function main() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error(
      'Missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, or R2_BUCKET',
    );
  }

  const origins = parseOrigins(process.env.R2_CORS_ORIGINS);
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: origins,
            AllowedMethods: ['GET', 'PUT', 'HEAD', 'POST', 'DELETE'],
            AllowedHeaders: [
              'Content-Type',
              'Content-Length',
              'x-amz-content-sha256',
              'x-amz-checksum-crc32',
              'x-amz-sdk-checksum-algorithm',
              'x-amz-date',
              'Authorization',
            ],
            ExposeHeaders: ['ETag', 'Content-Length', 'x-amz-request-id'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );

  const current = await client.send(
    new GetBucketCorsCommand({ Bucket: bucket }),
  );

  console.log(`Applied CORS on R2 bucket "${bucket}"`);
  console.log(`Origins: ${origins.join(', ')}`);
  console.log('Rules:', JSON.stringify(current.CORSRules ?? [], null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
