/**
 * Interchangeable embedding provider abstraction for Level 2 semantic matching.
 * Supports zero-download local projection embeddings by default, and allows
 * plugging in neural embedding engines (e.g. Ollama / WASM Transformers.js)
 * without changing retrieval, caching, or scoring logic.
 */

export interface EmbeddingProvider {
  readonly id: string;
  readonly displayName: string;
  readonly modelId: string;
  readonly modelVersion: string;
  readonly dimensions: number;
  readonly runsLocally: boolean;
  embed(texts: readonly string[]): Promise<Float32Array[]>;
}
