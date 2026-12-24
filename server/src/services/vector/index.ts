import { getEnv } from '../../config/env.js';
import type { VectorStoreService } from '../interfaces/index.js';
import { VectorStoreError } from './errors.js';
import { InMemoryVectorStore } from './inMemoryVectorStore.js';
import { QdrantVectorStore } from './qdrantVectorStore.js';

export { VectorStoreError } from './errors.js';
export { InMemoryVectorStore } from './inMemoryVectorStore.js';
export { QdrantVectorStore } from './qdrantVectorStore.js';
export {
  dateToUtcEndTs,
  dateToUtcStartTs,
  matchesTemporalFilter,
  parseTargetDateWindow,
} from './temporalFilter.js';

let singletonMemoryStore: InMemoryVectorStore | null = null;

export function createVectorStoreService(
  overrideProvider?: 'qdrant' | 'memory'
): VectorStoreService {
  const env = getEnv();
  const provider = overrideProvider ?? env.VECTOR_STORE_PROVIDER;

  if (provider === 'memory') {
    if (!singletonMemoryStore) {
      singletonMemoryStore = new InMemoryVectorStore();
    }
    return singletonMemoryStore;
  }

  if (!env.QDRANT_URL) {
    throw new VectorStoreError(
      503,
      'VECTOR_STORE_CONFIG_MISSING',
      'QDRANT_URL is missing. Configure QDRANT_URL and QDRANT_API_KEY in server/.env or set VECTOR_STORE_PROVIDER=memory for offline testing.'
    );
  }

  return new QdrantVectorStore({
    url: env.QDRANT_URL,
    apiKey: env.QDRANT_API_KEY,
    collectionName: env.QDRANT_COLLECTION,
    timeoutMs: env.QDRANT_TIMEOUT_MS,
  });
}
