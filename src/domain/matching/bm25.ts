/**
 * Pure TypeScript lexical information retrieval (tokenization, Okapi BM25,
 * and TF-IDF cosine similarity) for JobFit requirement-to-evidence retrieval.
 */

const ENGLISH_STOPWORDS = new Set([
  'a',
  'about',
  'above',
  'after',
  'again',
  'against',
  'all',
  'am',
  'an',
  'and',
  'any',
  'are',
  'as',
  'at',
  'be',
  'because',
  'been',
  'before',
  'being',
  'below',
  'between',
  'both',
  'but',
  'by',
  'can',
  'could',
  'did',
  'do',
  'does',
  'doing',
  'down',
  'during',
  'each',
  'few',
  'for',
  'from',
  'further',
  'had',
  'has',
  'have',
  'having',
  'he',
  'her',
  'here',
  'hers',
  'herself',
  'him',
  'himself',
  'his',
  'how',
  'i',
  'if',
  'in',
  'into',
  'is',
  'it',
  'its',
  'itself',
  'just',
  'me',
  'more',
  'most',
  'must',
  'my',
  'myself',
  'no',
  'nor',
  'not',
  'now',
  'of',
  'off',
  'on',
  'once',
  'only',
  'or',
  'other',
  'our',
  'ours',
  'out',
  'over',
  'own',
  'same',
  'she',
  'should',
  'so',
  'some',
  'such',
  'than',
  'that',
  'the',
  'their',
  'theirs',
  'them',
  'themselves',
  'then',
  'there',
  'these',
  'they',
  'this',
  'those',
  'through',
  'to',
  'too',
  'under',
  'until',
  'up',
  'very',
  'was',
  'we',
  'were',
  'what',
  'when',
  'where',
  'which',
  'while',
  'who',
  'whom',
  'why',
  'will',
  'with',
  'would',
  'you',
  'your',
  'yours',
  'ability',
  'strong',
  'excellent',
  'proven',
  'experience',
  'working',
  'work',
  'using',
  'preferred',
  'required',
  'plus',
  'bonus',
]);

const PROTECTED_SHORT_TOKENS = new Set(['c', 'r', 'go', 'ai', 'ml', 'bi', 'qa', 'rn', 'ui', 'ux']);

/**
 * Lightweight, deterministic English suffix normalizer that preserves domain
 * symbols like `c++`, `c#`, `.net`, `node.js`, `ci/cd`.
 */
export function lightStemToken(raw: string): string {
  const token = raw.toLowerCase();
  if (token.length <= 3 || /[+#/.]/.test(token)) return token;
  if (token.endsWith('ies') && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith('ing') && token.length > 6) return token.slice(0, -3);
  if (token.endsWith('ied') && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith('ed') && token.length > 5 && !token.endsWith('eed')) {
    return token.slice(0, -2);
  }
  if (token.endsWith('ment') && token.length > 7) return token.slice(0, -4);
  if (token.endsWith('tion') && token.length > 6) return token.slice(0, -3);
  if (token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us') && token.length > 4) {
    return token.slice(0, -1);
  }
  return token;
}

export function tokenizeForIR(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9][a-z0-9+#./-]*[a-z0-9+#]|[a-z0-9+#]/g);
  if (!matches) return [];
  const tokens: string[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(/^[./-]+|[./-]+$/g, '');
    if (!cleaned) continue;
    if (cleaned.length < 2 && !PROTECTED_SHORT_TOKENS.has(cleaned)) continue;
    if (ENGLISH_STOPWORDS.has(cleaned)) continue;
    tokens.push(lightStemToken(cleaned));
  }
  return tokens;
}

export interface IRDocument {
  id: string;
  text: string;
}

export interface RankedIRMatch {
  id: string;
  score: number;
  normalizedScore: number; // 0..1 calibrated for hybrid fusion
}

export interface BM25Index {
  scoreQuery(query: string, topK?: number): RankedIRMatch[];
}

/**
 * Builds an in-memory Okapi BM25+ index over a set of candidate evidence items.
 * Tuned for heterogeneous resume excerpts (k1 = 1.5, softer length penalty b = 0.45)
 * so longer unsegmented PDF paragraphs are not overly penalized vs. short skill lines.
 */
export function createBM25Index(
  docs: readonly IRDocument[],
  options: { k1?: number; b?: number } = {},
): BM25Index {
  const k1 = options.k1 ?? 1.5;
  const b = options.b ?? 0.45;
  const n = docs.length;

  const docTermFreqs: Array<{ id: string; length: number; tf: Map<string, number> }> = [];
  const docFreq = new Map<string, number>();
  let totalLength = 0;

  for (const doc of docs) {
    const tokens = tokenizeForIR(doc.text);
    totalLength += tokens.length;
    const tf = new Map<string, number>();
    for (const t of tokens) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }
    for (const term of tf.keys()) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
    docTermFreqs.push({ id: doc.id, length: tokens.length, tf });
  }

  const avgDocLen = n > 0 ? Math.max(1, totalLength / n) : 1;

  return {
    scoreQuery(query: string, topK = 5): RankedIRMatch[] {
      if (n === 0) return [];
      const queryTokens = Array.from(new Set(tokenizeForIR(query)));
      if (queryTokens.length === 0) return [];

      // Smooth BM25+ IDF calibrated for small per-resume corpora (n = 1..80):
      // Adding a 0.5 floor prevents a term appearing in the only document of a
      // sparse profile (df = n = 1) from being penalized 5x relative to absent
      // query terms when normalizing into [0, 1].
      let maxTheoretical = 0;
      const idfByTerm = new Map<string, number>();
      const singleDocIdf = Math.log(1 + (Math.max(1, n) - 0.5) / 1.5) + 0.5;
      for (const term of queryTokens) {
        const df = docFreq.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5)) + 0.5;
        idfByTerm.set(term, idf);
        const refIdf = df > 0 ? idf : singleDocIdf;
        maxTheoretical += refIdf * (k1 + 1);
      }

      const ranked: RankedIRMatch[] = [];
      for (const entry of docTermFreqs) {
        if (entry.length === 0) continue;
        let score = 0;
        for (const term of queryTokens) {
          const f = entry.tf.get(term) ?? 0;
          if (f === 0) continue;
          const idf = idfByTerm.get(term) ?? 0;
          const denom = f + k1 * (1 - b + (b * entry.length) / avgDocLen);
          score += idf * ((f * (k1 + 1)) / denom);
        }
        if (score > 0) {
          const normalized = maxTheoretical > 0 ? Math.min(1, score / (maxTheoretical * 0.55)) : 0;
          ranked.push({
            id: entry.id,
            score: Math.round(score * 1000) / 1000,
            normalizedScore: Math.round(normalized * 1000) / 1000,
          });
        }
      }

      ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
      return ranked.slice(0, topK);
    },
  };
}

/**
 * Pure TF-IDF cosine similarity ranker over the same IRDocument corpus (used in
 * Phase 6 evaluation benchmarks alongside BM25 and dense semantic vectors).
 */
export function rankByTfIdfCosine(
  query: string,
  docs: readonly IRDocument[],
  topK = 5,
): RankedIRMatch[] {
  if (docs.length === 0) return [];
  const queryTokens = tokenizeForIR(query);
  if (queryTokens.length === 0) return [];

  const n = docs.length;
  const docFreq = new Map<string, number>();
  const docTfs = docs.map((doc) => {
    const tf = new Map<string, number>();
    for (const tok of tokenizeForIR(doc.text)) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    for (const term of tf.keys()) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
    return { id: doc.id, tf };
  });

  const qTf = new Map<string, number>();
  for (const tok of queryTokens) {
    qTf.set(tok, (qTf.get(tok) ?? 0) + 1);
  }

  let qNormSq = 0;
  const qWeights = new Map<string, number>();
  for (const [term, count] of qTf.entries()) {
    const df = docFreq.get(term) ?? 0;
    const idf = Math.log((n + 1) / (df + 1)) + 1;
    const w = (1 + Math.log(count)) * idf;
    qWeights.set(term, w);
    qNormSq += w * w;
  }
  const qNorm = Math.sqrt(qNormSq);
  if (qNorm <= 1e-12) return [];

  const ranked: RankedIRMatch[] = [];
  for (const doc of docTfs) {
    let dot = 0;
    let dNormSq = 0;
    for (const [term, count] of doc.tf.entries()) {
      const df = docFreq.get(term) ?? 0;
      const idf = Math.log((n + 1) / (df + 1)) + 1;
      const w = (1 + Math.log(count)) * idf;
      dNormSq += w * w;
      const qw = qWeights.get(term);
      if (qw !== undefined) dot += qw * w;
    }
    const dNorm = Math.sqrt(dNormSq);
    if (dot > 0 && dNorm > 1e-12) {
      const cos = Math.max(0, Math.min(1, dot / (qNorm * dNorm)));
      ranked.push({
        id: doc.id,
        score: Math.round(cos * 1000) / 1000,
        normalizedScore: Math.round(cos * 1000) / 1000,
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return ranked.slice(0, topK);
}
