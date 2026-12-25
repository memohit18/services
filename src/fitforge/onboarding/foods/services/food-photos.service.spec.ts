import { FoodPhotosService } from './food-photos.service';

const page = (title: string, file: string) => ({
  title: `File:${title}`,
  imageinfo: [
    {
      thumburl: file,
      descriptionurl: 'https://commons.wikimedia.org/wiki/x',
      extmetadata: {
        Artist: { value: '<a href="x">Asha</a>' },
        LicenseShortName: { value: 'CC BY-SA 4.0' },
      },
    },
  ],
});
const WIKI = 'https://upload.wikimedia.org/';

describe('FoodPhotosService', () => {
  const upload = jest.fn().mockResolvedValue({
    images: { medium: { webp: 'https://cdn/own.webp' } },
  });
  const replaceImage = jest.fn();
  const service = new FoodPhotosService(
    { upload } as never,
    { replaceImage } as never,
  );
  const fetchMock = jest.spyOn(global, 'fetch');
  const answer = (body: unknown) =>
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body)));

  beforeEach(() => jest.clearAllMocks());
  afterAll(() => fetchMock.mockRestore());

  it('puts the closest title first, with its credit', async () => {
    answer({
      query: {
        pages: {
          a: page('Sattu Parathas with curd 02.jpg', `${WIKI}a.jpg`),
          b: page('Sattu Ke Parathe.JPG', `${WIKI}b.jpg`),
          c: page('Aloo Paratha.jpg', `${WIKI}c.jpg`),
        },
      },
    });
    const photos = await service.find('Sattu Paratha');
    expect(photos.map(({ url }) => url)).toEqual([
      `${WIKI}b.jpg`,
      `${WIKI}a.jpg`,
    ]);
    expect(photos[0].credit).toBe(
      'Photo: Asha (CC BY-SA 4.0) https://commons.wikimedia.org/wiki/x',
    );
  });

  it('tries the second library, and skips other websites', async () => {
    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    answer({
      results: [
        { title: 'Poha', url: 'https://elsewhere.example/poha.jpg' },
        {
          title: 'Poha',
          url: 'https://live.staticflickr.com/1/poha.jpg',
          creator: 'Ravi',
          license: 'by',
          license_version: '2.0',
        },
      ],
    });
    expect(await service.find('Poha')).toEqual([
      {
        url: 'https://live.staticflickr.com/1/poha.jpg',
        credit: 'Photo: Ravi (CC BY 2.0)',
      },
    ]);
  });

  it('finds nothing without failing', async () => {
    answer({});
    answer({ results: [] });
    expect(await service.find('Moong Dal Chilla')).toEqual([]);
  });

  it('keeps its own copy of the photo', async () => {
    fetchMock.mockResolvedValueOnce(new Response('bytes'));
    await service.keepCopy('u1', { id: 'f1', imageUrl: `${WIKI}a.jpg` });
    expect(upload).toHaveBeenCalledWith('u1', 'food', expect.anything());
    expect(replaceImage).toHaveBeenCalledWith(
      'f1',
      `${WIKI}a.jpg`,
      'https://cdn/own.webp',
    );
  });

  it.each([
    'http://upload.wikimedia.org/a.jpg',
    'https://upload.wikimedia.org.evil.example/a.jpg',
    'https://upload.wikimedia.org:8443/a.jpg',
    'http://169.254.169.254/latest',
    'https://cdn/own.webp',
  ])('never downloads %s', async (imageUrl) => {
    await service.keepCopy('u1', { id: 'f1', imageUrl });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
