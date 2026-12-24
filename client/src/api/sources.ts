import { API_BASE_URL, apiRequest } from './client';
import type {
  ApplicablePeriods,
  CorpusStats,
  ExtractionStatus,
  IngestionJobDTO,
  IngestionJobStatus,
  IngestionMutationResponse,
  LegalDocumentSummary,
  LegalDocumentType,
  SourceDetailResponse,
  VerificationStatus,
} from '../types/sources';

export interface ListSourcesParams {
  documentType?: LegalDocumentType | '';
  extractionStatus?: ExtractionStatus | '';
  verificationStatus?: VerificationStatus | '';
  search?: string;
}

export interface ListSourcesResponse {
  documents: LegalDocumentSummary[];
  stats: CorpusStats;
}

export interface FetchUrlSourcePayload {
  officialUrl: string;
  title: string;
  documentType: LegalDocumentType;
  issuingAuthority: string;
  actOrRulesName?: string | null;
  legalStatusNote?: string | null;
  publicationDate?: string | null;
  commencementDate?: string | null;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentInfo?: string | null;
}

export interface ReviewSourcePayload {
  verificationStatus: VerificationStatus;
  title?: string;
  documentType?: LegalDocumentType;
  issuingAuthority?: string;
  actOrRulesName?: string | null;
  legalStatusNote?: string | null;
  officialUrl?: string | null;
  publicationDate?: string | null;
  commencementDate?: string | null;
  effectiveFrom?: string | null;
  effectiveUntil?: string | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentInfo?: string | null;
}

export function fetchSources(params: ListSourcesParams = {}): Promise<ListSourcesResponse> {
  const qs = new URLSearchParams();
  if (params.documentType) qs.set('documentType', params.documentType);
  if (params.extractionStatus) qs.set('extractionStatus', params.extractionStatus);
  if (params.verificationStatus) qs.set('verificationStatus', params.verificationStatus);
  if (params.search?.trim()) qs.set('search', params.search.trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiRequest<ListSourcesResponse>(`/api/sources${suffix}`, { method: 'GET' });
}

export function fetchSourceDetail(
  id: string,
  page = 1,
  limit = 5
): Promise<SourceDetailResponse> {
  return apiRequest<SourceDetailResponse>(`/api/sources/${id}?page=${page}&limit=${limit}`, {
    method: 'GET',
  });
}

export function uploadSourceFile(formData: FormData): Promise<IngestionMutationResponse> {
  return apiRequest<IngestionMutationResponse>('/api/sources/upload', {
    method: 'POST',
    body: formData,
  });
}

export function fetchSourceFromUrl(
  payload: FetchUrlSourcePayload
): Promise<IngestionMutationResponse> {
  return apiRequest<IngestionMutationResponse>('/api/sources/fetch-url', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function reingestSource(id: string, file?: File): Promise<IngestionMutationResponse> {
  if (file) {
    const formData = new FormData();
    formData.append('file', file);
    return apiRequest<IngestionMutationResponse>(`/api/sources/${id}/reingest`, {
      method: 'POST',
      body: formData,
    });
  }

  return apiRequest<IngestionMutationResponse>(`/api/sources/${id}/reingest`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function reviewSource(
  id: string,
  payload: ReviewSourcePayload
): Promise<{ document: LegalDocumentSummary }> {
  return apiRequest<{ document: LegalDocumentSummary }>(`/api/sources/${id}/review`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchIngestionJobs(params?: {
  status?: IngestionJobStatus | '';
  limit?: number;
}): Promise<{ jobs: IngestionJobDTO[] }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiRequest<{ jobs: IngestionJobDTO[] }>(`/api/ingestion-jobs${suffix}`, {
    method: 'GET',
  });
}

export function getOriginalSourceUrl(id: string): string {
  return `${API_BASE_URL}/api/sources/${encodeURIComponent(id)}/original`;
}
