import type {
  RerankCandidateInput,
  RerankScoreOutput,
  RerankerService,
  RetrievalFilters,
} from '../interfaces/index.js';
import { dateToUtcEndTs, dateToUtcStartTs, matchesTemporalFilter } from '../vector/temporalFilter.js';
import {
  doesIdentifierMatch,
  extractExplicitQueryIdentifiers,
  tokenizeLegalText,
} from './tokenizer.js';

/**
 * Deterministic multi-feature legal reranker operating behind the RerankerService
 * interface so a cross-encoder or LLM reranker can be plugged in later without
 * rewriting retrieval orchestration.
 *
 * Scoring factors:
 * 1. Base RRF + source authority tier adjustment
 * 2. Exact statutory phrase coverage inside verbatim chunkText / contextualizedText
 * 3. Section/rule identifier alignment (exact vs base match)
 * 4. Temporal date-match precision (verified exact window > open-ended > unknown date)
 */
export class DeterministicLegalReranker implements RerankerService {
  readonly name = 'deterministic-legal-reranker-v1';

  async rerank(
    query: string,
    candidates: RerankCandidateInput[],
    filters?: RetrievalFilters
  ): Promise<Map<string, RerankScoreOutput>> {
    const scores = new Map<string, RerankScoreOutput>();
    const lowerQuery = query.toLowerCase().trim();
    const queryTerms = Array.from(new Set(tokenizeLegalText(query)));
    const queryIdentifiers = extractExplicitQueryIdentifiers(query);

    for (const candidate of candidates) {
      const reasons: string[] = [];
      let rerankBonus = 0;

      const bodyLower = candidate.chunk.contextualizedText.toLowerCase();

      // 1. Term coverage ratio
      if (queryTerms.length > 0) {
        let covered = 0;
        for (const term of queryTerms) {
          if (bodyLower.includes(term)) covered++;
        }
        const coverage = covered / queryTerms.length;
        const coverageBoost = coverage * 0.012;
        rerankBonus += coverageBoost;
        if (coverage >= 0.6) {
          reasons.push(`High term coverage (${Math.round(coverage * 100)}%)`);
        }
      }

      // 2. Exact phrase match bonus (when query is 2+ words)
      if (lowerQuery.includes(' ') && lowerQuery.length >= 6 && bodyLower.includes(lowerQuery)) {
        rerankBonus += 0.01;
        reasons.push('Exact phrase match');
      }

      // 3. Explicit section/rule identifier alignment
      const idMatch = doesIdentifierMatch(candidate.chunk.metadata.identifier, queryIdentifiers);
      if (idMatch.exact) {
        rerankBonus += 0.03;
        reasons.push(`Exact identifier match (${candidate.chunk.metadata.identifier})`);
      } else if (idMatch.baseMatch) {
        rerankBonus += 0.012;
        reasons.push(`Base identifier match (${candidate.chunk.metadata.identifier})`);
      }

      // 4. Temporal precision boost (verified date match > open-ended > unknown)
      if (filters?.targetDate) {
        const temporal = matchesTemporalFilter(
          dateToUtcStartTs(candidate.chunk.metadata.validFrom),
          dateToUtcEndTs(candidate.chunk.metadata.validUntil),
          filters
        );
        if (temporal.dateMatchStatus === 'EXACT_WINDOW') {
          rerankBonus += 0.008;
          reasons.push('Verified validity window match');
        } else if (temporal.dateMatchStatus === 'OPEN_ENDED_MATCH') {
          rerankBonus += 0.004;
          reasons.push('Open-ended validity match');
        } else if (temporal.dateMatchStatus === 'UNKNOWN_DATE') {
          rerankBonus -= 0.006;
          reasons.push('Unverified/unknown validity dates');
        }
      }

      const finalScore = candidate.rrfScore * candidate.sourceTierBoost + rerankBonus;
      scores.set(candidate.chunk.id, {
        rerankScore: Number(rerankBonus.toFixed(6)),
        finalScore: Number(finalScore.toFixed(6)),
        reasons,
      });
    }

    return scores;
  }
}
