import {
  hydrateMemorySaverState,
  serializeMemorySaverState,
} from './checkpoint-codec';

describe('checkpoint-codec', () => {
  it('round-trips Uint8Array blobs through JSON', () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    const storage = {
      thread_a: {
        ns: {
          '1': [['channel', bytes]],
        },
      },
    };
    const writes = {};

    const snapshot = serializeMemorySaverState({
      storage: storage as never,
      writes: writes as never,
    });

    const json = JSON.parse(JSON.stringify(snapshot));
    const target = {
      storage: {} as Record<string, unknown>,
      writes: {} as Record<string, unknown>,
    };
    hydrateMemorySaverState(json, target as never);

    const nested = (target.storage as any).thread_a.ns['1'][0][1] as Uint8Array;
    expect(nested).toBeInstanceOf(Uint8Array);
    expect(Array.from(nested)).toEqual([1, 2, 3, 250]);
  });

  it('no-ops on null snapshot', () => {
    const target = { storage: { keep: true }, writes: {} };
    hydrateMemorySaverState(null, target as never);
    expect(target.storage).toEqual({ keep: true });
  });
});
