import { Injectable, Logger } from '@nestjs/common';
import { ImagesService } from '../../../media/images/services/images.service';
import { FoodsRepository } from '../repositories/foods.repository';
import { foodNameKey } from '../utils/eaten-text';

export type FoodPhoto = {
  url: string;
  /** Author, licence and a link, as the free licences ask for. */
  credit: string;
};

type Candidate = FoodPhoto & { title: string };

const MAX_PHOTOS = 4;
const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const HEADERS = { 'User-Agent': 'food-photo-finder/1.0' };
/** Only these are ever downloaded: the address comes from the browser. */
const PHOTO_HOSTS = ['upload.wikimedia.org', 'live.staticflickr.com'];

/** Finds free photos of a dish and keeps a copy of the chosen one. */
@Injectable()
export class FoodPhotosService {
  private readonly logger = new Logger(FoodPhotosService.name);

  constructor(
    private readonly images: ImagesService,
    private readonly foods: FoodsRepository,
  ) {}

  /** Best first. Empty when nothing fits or the libraries do not answer. */
  async find(name: string): Promise<FoodPhoto[]> {
    const wanted = foodNameKey(name).split(' ').filter(Boolean);
    if (wanted.length === 0) return [];

    for (const search of [searchCommons, searchOpenverse]) {
      try {
        const found = (await search(name))
          .map((photo) => ({
            ...photo,
            words: foodNameKey(photo.title).split(' '),
          }))
          .filter(
            ({ url, words }) =>
              isPhotoUrl(url) && wanted.every((word) => words.includes(word)),
          )
          // Fewer other words in the title: more likely only this dish.
          .sort((a, b) => a.words.length - b.words.length)
          .slice(0, MAX_PHOTOS)
          .map(({ url, credit }) => ({ url, credit }));
        if (found.length > 0) return found;
      } catch (error) {
        this.logger.warn(`Photo search failed: ${String(error)}`);
      }
    }
    return [];
  }

  /** Points the food at our own copy. The original keeps working until then. */
  async keepCopy(
    userId: string,
    food: { id: string; imageUrl: string | null },
  ) {
    const url = food.imageUrl;
    if (!url || !isPhotoUrl(url)) return;
    try {
      const response = await fetch(url, {
        headers: HEADERS,
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS * 2),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get('content-length')) > MAX_BYTES) {
        throw new Error('photo is too large');
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const saved = await this.images.upload(userId, 'food', {
        buffer,
        size: buffer.length,
        mimetype: response.headers.get('content-type') ?? '',
        originalname: new URL(url).pathname.split('/').pop() ?? 'food',
      } as Express.Multer.File);
      await this.foods.replaceImage(food.id, url, saved.images.medium.webp);
    } catch (error) {
      this.logger.warn(`Could not keep a copy of a photo: ${String(error)}`);
    }
  }
}

function isPhotoUrl(url: string) {
  try {
    const { protocol, hostname, port } = new URL(url);
    return protocol === 'https:' && !port && PHOTO_HOSTS.includes(hostname);
  } catch {
    return false;
  }
}

async function getJson<T>(base: string, params: Record<string, string>) {
  const response = await fetch(`${base}?${new URLSearchParams(params)}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as T;
}

type CommonsAnswer = {
  query?: {
    pages?: Record<
      string,
      {
        title: string;
        imageinfo?: {
          thumburl?: string;
          descriptionurl?: string;
          extmetadata?: Record<string, { value?: unknown } | undefined>;
        }[];
      }
    >;
  };
};

async function searchCommons(name: string): Promise<Candidate[]> {
  const answer = await getJson<CommonsAnswer>(
    'https://commons.wikimedia.org/w/api.php',
    {
      action: 'query',
      format: 'json',
      generator: 'search',
      gsrsearch: `${name} filetype:bitmap`,
      gsrnamespace: '6',
      gsrlimit: '12',
      prop: 'imageinfo',
      iiprop: 'url|extmetadata',
      iiurlwidth: '960',
    },
  );
  return Object.values(answer.query?.pages ?? {}).map((page) => {
    const info = page.imageinfo?.[0];
    const text = (key: string) => plainText(info?.extmetadata?.[key]?.value);
    return {
      title: page.title
        .replace(/^File:/, '')
        .replace(/\.\w+$/, '')
        .replace(/[\d_]+/g, ' '),
      url: info?.thumburl ?? '',
      credit: creditLine(
        text('Artist'),
        text('LicenseShortName'),
        info?.descriptionurl,
      ),
    };
  });
}

type OpenverseAnswer = {
  results?: {
    title?: string;
    url?: string;
    creator?: string;
    license?: string;
    license_version?: string;
    foreign_landing_url?: string;
  }[];
};

async function searchOpenverse(name: string): Promise<Candidate[]> {
  const answer = await getJson<OpenverseAnswer>(
    'https://api.openverse.org/v1/images/',
    { q: name, page_size: '20', license: 'by,by-sa,cc0,pdm' },
  );
  return (answer.results ?? []).map((photo) => ({
    title: photo.title ?? '',
    url: photo.url ?? '',
    credit: creditLine(
      plainText(photo.creator),
      openverseLicence(photo.license ?? '', photo.license_version ?? ''),
      photo.foreign_landing_url,
    ),
  }));
}

function openverseLicence(code: string, version: string) {
  if (code === 'pdm') return 'Public domain';
  if (code === 'cc0') return 'CC0';
  return `CC ${code} ${version}`.trim().toUpperCase();
}

function plainText(value: unknown) {
  return typeof value === 'string'
    ? value
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    : '';
}

function creditLine(author: string, licence: string, link?: string) {
  return [
    `Photo: ${author.slice(0, 80) || 'unknown'}`,
    licence ? `(${licence})` : '',
    link ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}
