import { RoadNetworkGraph, type RoadNetworkDataset } from './road-network-graph';
import type { Position } from './geometry-editor.utils';

type Request = { id: number; kind: 'init'; bytes: ArrayBuffer; sourceDate: string }
  | { id: number; kind: 'route'; waypoints: Position[] };
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(value: unknown): void;
};
let graph: RoadNetworkGraph | null = null;
const MAX_DECODED_BYTES = 50_000_000;

async function decode(bytes: ArrayBuffer): Promise<RoadNetworkDataset> {
  // The shared Cloudinary asset is a valid JSON envelope with compressed geodata.
  const envelope: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!envelope || typeof envelope !== 'object' || !('format' in envelope) || envelope.format !== 'valryde-road-package-v1' ||
      !('encoding' in envelope) || envelope.encoding !== 'gzip-base64' || !('data' in envelope) ||
      typeof envelope.data !== 'string' || envelope.data.length > 10_000_000 ||
      envelope.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(envelope.data)) throw new Error('Invalid road package');
  const compressed = Uint8Array.from(atob(envelope.data), char => char.charCodeAt(0));
  if (compressed[0] !== 0x1f || compressed[1] !== 0x8b) throw new Error('Invalid compressed road package');
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_DECODED_BYTES) throw new Error('Road package is too large');
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  return JSON.parse(new TextDecoder().decode(data)) as RoadNetworkDataset;
}

scope.onmessage = async ({ data }) => {
  try {
    if (data.kind === 'init') {
      graph = null;
      const dataset = await decode(data.bytes);
      if (dataset.format !== 'valryde-road-source-poc-v1' || dataset.sourceDate !== data.sourceDate ||
          !Array.isArray(dataset.nodes) || dataset.nodes.length > 1_000_000 ||
          !Array.isArray(dataset.ways) || dataset.ways.length > 200_000 ||
          !Array.isArray(dataset.restrictions) || dataset.restrictions.length > 10_000) {
        throw new Error('Invalid Cebu road package');
      }
      graph = new RoadNetworkGraph(dataset);
      scope.postMessage({ id: data.id, ok: true });
    } else {
      if (!graph) throw new Error('Road network is not ready');
      const covered = data.waypoints.every(point => graph!.covers(point));
      const route = covered ? graph.route(data.waypoints) : null;
      scope.postMessage({ id: data.id, ok: true, covered, route });
    }
  } catch {
    scope.postMessage({ id: data.id, ok: false });
  }
};
