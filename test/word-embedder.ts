import type { Embedder } from "../src/model";
import { DIMENSIONS, normalize } from "../src/rank";

// A word this embedder refuses, which is how a test stands a model call that keeps failing — a
// Workers AI 5xx, a text it will not take — in front of the indexer.
export const UNEMBEDDABLE = "zzsickzz";

// Embeds plain words only: tokens holding a digit are invisible to it, the way
// rare identifiers barely register with a real embedding model.
export const wordEmbedder: Embedder = {
  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      if (text.includes(UNEMBEDDABLE)) throw new Error("the embedder refused this text");
      const vector = new Array<number>(DIMENSIONS).fill(0);
      for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (/[0-9]/.test(word)) continue;
        let hash = 0;
        for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        vector[hash % DIMENSIONS] = (vector[hash % DIMENSIONS] ?? 0) + 1;
      }
      return normalize(vector);
    });
  },
};
