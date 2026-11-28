import type { Design } from '@prisma/client';
import type { Prisma } from '@prisma/client';

export type DesignGraphView = {
  nodes: unknown[];
  edges: unknown[];
  viewport?: { x: number; y: number; zoom: number };
};

export type DesignDocumentView = {
  schemaVersion: number;
  id: string;
  name: string;
  kind: 'HLD' | 'LLD';
  createdAt: string;
  updatedAt: string;
  graph: DesignGraphView;
};

export type DesignListItemView = {
  schemaVersion: number;
  id: string;
  name: string;
  kind: 'HLD' | 'LLD';
  createdAt: string;
  updatedAt: string;
  nodeCount: number;
  edgeCount: number;
};

function asKind(value: string): 'HLD' | 'LLD' {
  return value === 'LLD' ? 'LLD' : 'HLD';
}

function asGraph(value: Prisma.JsonValue): DesignGraphView {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  }

  const record = value as Record<string, unknown>;
  const nodes = Array.isArray(record.nodes) ? record.nodes : [];
  const edges = Array.isArray(record.edges) ? record.edges : [];

  let viewport: DesignGraphView['viewport'];
  if (
    record.viewport &&
    typeof record.viewport === 'object' &&
    !Array.isArray(record.viewport)
  ) {
    const vp = record.viewport as Record<string, unknown>;
    const x = Number(vp.x);
    const y = Number(vp.y);
    const zoom = Number(vp.zoom);
    if ([x, y, zoom].every((n) => Number.isFinite(n))) {
      viewport = { x, y, zoom };
    }
  }

  return {
    nodes,
    edges,
    viewport: viewport ?? { x: 0, y: 0, zoom: 1 },
  };
}

export function toDesignDocumentView(row: Design): DesignDocumentView {
  return {
    schemaVersion: row.schemaVersion,
    id: row.id,
    name: row.name,
    kind: asKind(row.kind),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    graph: asGraph(row.graph),
  };
}

export function toDesignListItemView(row: Design): DesignListItemView {
  const graph = asGraph(row.graph);
  return {
    schemaVersion: row.schemaVersion,
    id: row.id,
    name: row.name,
    kind: asKind(row.kind),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    nodeCount: graph.nodes.length,
    edgeCount: graph.edges.length,
  };
}

export function emptyDesignGraph(): Prisma.InputJsonValue {
  return {
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}
