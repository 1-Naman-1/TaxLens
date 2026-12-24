import { apiRequest } from './client';
import type {
  ClarifyPayload,
  ResearchAnalyzeResponse,
  ResearchSessionDetailResponse,
} from '../types/research';

export async function analyzeResearchQuery(payload: {
  query: string;
  sessionId?: string;
  includePreview?: boolean;
}): Promise<ResearchAnalyzeResponse> {
  return apiRequest<ResearchAnalyzeResponse>('/api/research/analyze', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitResearchClarification(
  sessionId: string,
  payload: ClarifyPayload
): Promise<ResearchAnalyzeResponse> {
  return apiRequest<ResearchAnalyzeResponse>(`/api/research/${sessionId}/clarify`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchResearchSession(
  sessionId: string
): Promise<ResearchSessionDetailResponse> {
  return apiRequest<ResearchSessionDetailResponse>(`/api/research/${sessionId}`);
}
