import type { MemorySaver } from '@langchain/langgraph';

/**
 * Serialize / hydrate LangGraph MemorySaver storage for Postgres JSON.
 * Uint8Array channel blobs are stored as base64 strings.
 */

type JsonMap = Record<string, unknown>;

function encodeBytes(value: Uint8Array): string {
  return Buffer.from(value).toString('base64');
}

function decodeBytes(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

export function serializeMemorySaverState(input: {
  storage: MemorySaver['storage'];
  writes: MemorySaver['writes'];
}): JsonMap {
  return {
    storage: encodeNested(input.storage),
    writes: encodeNested(input.writes),
  };
}

export function hydrateMemorySaverState(
  snapshot: unknown,
  target: {
    storage: MemorySaver['storage'];
    writes: MemorySaver['writes'];
  },
) {
  if (!snapshot || typeof snapshot !== 'object') return;
  const data = snapshot as { storage?: unknown; writes?: unknown };
  if (data.storage) {
    Object.assign(target.storage, decodeNested(data.storage));
  }
  if (data.writes) {
    Object.assign(target.writes, decodeNested(data.writes));
  }
}

function encodeNested(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { __bytes: encodeBytes(value) };
  }
  if (Array.isArray(value)) {
    return value.map(encodeNested);
  }
  if (value && typeof value === 'object') {
    const out: JsonMap = {};
    for (const [key, nested] of Object.entries(value)) {
      out[key] = encodeNested(nested);
    }
    return out;
  }
  return value;
}

function decodeNested(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(decodeNested);
  }
  if (value && typeof value === 'object') {
    const record = value as JsonMap;
    if (typeof record.__bytes === 'string') {
      return decodeBytes(record.__bytes);
    }
    const out: JsonMap = {};
    for (const [key, nested] of Object.entries(record)) {
      out[key] = decodeNested(nested);
    }
    return out;
  }
  return value;
}
