import { BadRequestException } from '@nestjs/common';
import sharp from 'sharp';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const ALLOWED_SHARP_FORMATS = new Set([
  'jpeg',
  'png',
  'webp',
  'gif',
  'avif',
  'heif',
  'tiff',
  'tif',
]);

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
  'image/heic',
  'image/heif',
  'image/tiff',
  'image/bmp',
]);

const BLOCKED_MIME = new Set([
  'image/svg+xml',
  'text/html',
  'application/javascript',
  'text/javascript',
  'text/xml',
  'application/xml',
  'application/xhtml+xml',
]);

const DANGEROUS_SNIPPETS = [
  '<svg',
  '<!doctype',
  '<html',
  '<script',
  '<?php',
  'javascript:',
];

export function isAllowedImageMime(mimetype?: string) {
  const mime = (mimetype || '').toLowerCase().trim();
  if (!mime) return true; // some clients omit type; content is verified later
  if (BLOCKED_MIME.has(mime)) return false;
  if (!mime.startsWith('image/')) return false;
  if (mime.includes('svg')) return false;
  // Allow common image/* types; sharp decode is the real gate.
  return ALLOWED_MIME.has(mime) || /^image\/[a-z0-9.+-]+$/i.test(mime);
}

export function sanitizeOriginalFileName(name?: string) {
  const raw = (name || 'image').split(/[/\\]/).pop() || 'image';
  const cleaned = raw
    .replace(/[^\w.\-()+ ]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 120);
  const safe = cleaned.replace(/^\.+/, '') || 'image';
  // Strip double extensions that look like image.jpg.js
  if (/\.(jpe?g|png|webp|gif|avif|heic|heif|tiff?|bmp)\.[a-z0-9]{1,8}$/i.test(safe)) {
    return safe.replace(/\.[a-z0-9]{1,8}$/i, '');
  }
  return safe;
}

function looksDangerousText(buffer: Buffer) {
  const head = buffer.subarray(0, Math.min(512, buffer.length)).toString('utf8').toLowerCase();
  return DANGEROUS_SNIPPETS.some((snippet) => head.includes(snippet));
}

/**
 * Reject non-images, SVG/XSS polyglots, and undecodable payloads before optimize/storage.
 */
export async function assertSafeImageUpload(file: {
  buffer?: Buffer;
  mimetype?: string;
  originalname?: string;
  size?: number;
}) {
  const buffer = file.buffer;
  if (!buffer?.length) {
    throw new BadRequestException('Image file is required (field name: file)');
  }

  if (buffer.length > MAX_UPLOAD_BYTES || (file.size ?? 0) > MAX_UPLOAD_BYTES) {
    throw new BadRequestException('Image must be 15MB or smaller');
  }

  const mime = (file.mimetype || '').toLowerCase();
  if (!isAllowedImageMime(mime)) {
    throw new BadRequestException(
      `Unsupported content type: ${file.mimetype || 'unknown'}. Use jpeg, png, webp, avif, gif, heic, or tiff.`,
    );
  }

  if (looksDangerousText(buffer)) {
    throw new BadRequestException('File content is not a valid image');
  }

  let format: string | undefined;
  try {
    const meta = await sharp(buffer, {
      failOn: 'error',
      animated: false,
      limitInputPixels: 40_000_000,
    }).metadata();
    format = meta.format;
    if (!meta.width || !meta.height) {
      throw new BadRequestException('Could not read image dimensions');
    }
    if (meta.width > 10000 || meta.height > 10000) {
      throw new BadRequestException('Image dimensions are too large');
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException(
      'File is not a valid image or could not be decoded',
    );
  }

  if (!format || !ALLOWED_SHARP_FORMATS.has(format)) {
    throw new BadRequestException(
      `Unsupported image format: ${format || 'unknown'}`,
    );
  }

  return {
    format,
    originalFileName: sanitizeOriginalFileName(file.originalname),
  };
}
