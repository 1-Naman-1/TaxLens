import {
  AlertCircle,
  BookOpen,
  Database,
  Eye,
  GitBranch,
  Globe,
  Layers,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import { parseSourceDocument } from '../api/provisions';
import {
  fetchChunkStats,
  indexSourceDocument,
  rebuildAllEmbeddings,
} from '../api/retrieval';
import {
  fetchIngestionJobs,
  fetchSourceFromUrl,
  fetchSources,
  reingestSource,
  uploadSourceFile,
} from '../api/sources';
import { EmptyState } from '../components/EmptyState';
import { RetrievalInspector } from '../components/RetrievalInspector';
import { SourceDetailDrawer } from '../components/SourceDetailDrawer';
import {
  ExtractionStatusBadge,
  JobStatusBadge,
  SourceTierBadge,
  VerificationStatusBadge,
} from '../components/StatusBadge';
import type { DocumentChunkStats } from '../types/retrieval';
import {
  DOCUMENT_TYPE_LABELS,
  type CorpusStats,
  type ExtractionStatus,
  type IngestionJobDTO,
  type LegalDocumentSummary,
  type LegalDocumentType,
  type VerificationStatus,
} from '../types/sources';

const SOURCE_HIERARCHY = [
  {
    tier: 'Tier 1',
    label: 'Enacted Legislation & Statutory Text',
    examples: 'Income-tax Act, 1961; Income-tax Act, 2025; Finance Acts & Schedules',
  },
  {
    tier: 'Tier 2',
    label: 'Rules & Delegated Legislation',
    examples: 'Income-tax Rules, 1962; Income-tax Rules, 2026',
  },
  {
    tier: 'Tier 3',
    label: 'Official Notifications & Circulars',
    examples: 'CBDT Circulars and Notifications (with legal scope labelled)',
  },
  {
    tier: 'Tier 4',
    label: 'Official Forms, Instructions & Guidance',
    examples: 'Statutory return forms and departmental instructions',
  },
  {
    tier: 'Tier 5',
    label: 'Official FAQs & Explanatory Material',
    examples: 'Explanatory notes — never treated as statutory provisions',
  },
];

type IntakeMode = 'upload' | 'url';

export function SourcesPage() {
  const [documents, setDocuments] = useState<LegalDocumentSummary[]>([]);
  const [stats, setStats] = useState<CorpusStats | null>(null);
  const [jobs, setJobs] = useState<IngestionJobDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState<LegalDocumentType | ''>('');
  const [filterExtraction, setFilterExtraction] = useState<ExtractionStatus | ''>('');
  const [filterVerification, setFilterVerification] = useState<VerificationStatus | ''>('');

  // Intake panel state
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeMode, setIntakeMode] = useState<IntakeMode>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [officialUrl, setOfficialUrl] = useState('');
  const [title, setTitle] = useState('');
  const [documentType, setDocumentType] = useState<LegalDocumentType>('STATUTE');
  const [issuingAuthority, setIssuingAuthority] = useState('Parliament of India');
  const [actOrRulesName, setActOrRulesName] = useState('');
  const [legalStatusNote, setLegalStatusNote] = useState('');
  const [publicationDate, setPublicationDate] = useState('');
  const [commencementDate, setCommencementDate] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveUntil, setEffectiveUntil] = useState('');
  const [financialYears, setFinancialYears] = useState('');
  const [assessmentYears, setAssessmentYears] = useState('');
  const [amendmentInfo, setAmendmentInfo] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitBanner, setSubmitBanner] = useState<string | null>(null);

  // Drawer & row actions
  const [activeTab, setActiveTab] = useState<'corpus' | 'retrieval'>('corpus');
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [reingestingId, setReingestingId] = useState<string | null>(null);
  const [parsingId, setParsingId] = useState<string | null>(null);
  const [indexingId, setIndexingId] = useState<string | null>(null);
  const [parsedCountsByDoc, setParsedCountsByDoc] = useState<Record<string, number>>({});
  const [chunkStatsByDoc, setChunkStatsByDoc] = useState<Record<string, DocumentChunkStats>>({});
  const [rebuildDialogOpen, setRebuildDialogOpen] = useState(false);
  const [rebuildForce, setRebuildForce] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  const loadCorpus = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [sourcesRes, jobsRes, chunkStatsRes] = await Promise.all([
        fetchSources({
          documentType: filterType,
          extractionStatus: filterExtraction,
          verificationStatus: filterVerification,
          search: searchTerm,
        }),
        fetchIngestionJobs({ limit: 15 }),
        fetchChunkStats().catch(() => ({ statsByDocumentId: {} })),
      ]);
      setDocuments(sourcesRes.documents);
      setStats(sourcesRes.stats);
      setJobs(jobsRes.jobs);
      setChunkStatsByDoc(chunkStatsRes.statsByDocumentId);
    } catch (err) {
      setLoadError(
        err instanceof ApiClientError ? err.message : 'Unable to load source corpus.'
      );
    } finally {
      setLoading(false);
    }
  }, [filterType, filterExtraction, filterVerification, searchTerm]);

  useEffect(() => {
    void loadCorpus();
  }, [loadCorpus]);

  const resetIntakeForm = () => {
    setSelectedFile(null);
    setOfficialUrl('');
    setTitle('');
    setActOrRulesName('');
    setLegalStatusNote('');
    setPublicationDate('');
    setCommencementDate('');
    setEffectiveFrom('');
    setEffectiveUntil('');
    setFinancialYears('');
    setAssessmentYears('');
    setAmendmentInfo('');
  };

  const handleSubmitIntake = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitBanner(null);

    if (!title.trim() || !issuingAuthority.trim()) {
      setSubmitError('Title and Issuing Authority are required.');
      return;
    }

    const periods = {
      financialYears: financialYears
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      assessmentYears: assessmentYears
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      taxYears: [],
    };

    setSubmitting(true);
    try {
      if (intakeMode === 'upload') {
        if (!selectedFile) {
          setSubmitError('Select a .pdf, .html, or .htm official file to upload.');
          setSubmitting(false);
          return;
        }
        const formData = new FormData();
        formData.append('file', selectedFile);
        formData.append('title', title.trim());
        formData.append('documentType', documentType);
        formData.append('issuingAuthority', issuingAuthority.trim());
        if (actOrRulesName.trim()) formData.append('actOrRulesName', actOrRulesName.trim());
        if (legalStatusNote.trim()) formData.append('legalStatusNote', legalStatusNote.trim());
        if (officialUrl.trim()) formData.append('officialUrl', officialUrl.trim());
        if (publicationDate) formData.append('publicationDate', publicationDate);
        if (commencementDate) formData.append('commencementDate', commencementDate);
        if (effectiveFrom) formData.append('effectiveFrom', effectiveFrom);
        if (effectiveUntil) formData.append('effectiveUntil', effectiveUntil);
        if (amendmentInfo.trim()) formData.append('amendmentInfo', amendmentInfo.trim());
        formData.append('applicablePeriods', JSON.stringify(periods));

        const res = await uploadSourceFile(formData);
        setSubmitBanner(
          `Ingested "${res.document.title}" — outcome: ${res.outcome} (${res.document.extractionStatus}).`
        );
      } else {
        if (!officialUrl.trim()) {
          setSubmitError('Enter an official government URL to fetch.');
          setSubmitting(false);
          return;
        }
        const res = await fetchSourceFromUrl({
          officialUrl: officialUrl.trim(),
          title: title.trim(),
          documentType,
          issuingAuthority: issuingAuthority.trim(),
          actOrRulesName: actOrRulesName.trim() || null,
          legalStatusNote: legalStatusNote.trim() || null,
          publicationDate: publicationDate || null,
          commencementDate: commencementDate || null,
          effectiveFrom: effectiveFrom || null,
          effectiveUntil: effectiveUntil || null,
          applicablePeriods: periods,
          amendmentInfo: amendmentInfo.trim() || null,
        });
        setSubmitBanner(
          `Fetched "${res.document.title}" — outcome: ${res.outcome} (${res.document.extractionStatus}).`
        );
      }

      resetIntakeForm();
      setIntakeOpen(false);
      await loadCorpus();
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError ? err.message : 'Ingestion request failed.'
      );
      await loadCorpus();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRowReingest = async (docId: string) => {
    setReingestingId(docId);
    setSubmitBanner(null);
    setLoadError(null);
    try {
      const res = await reingestSource(docId);
      setSubmitBanner(`Re-ingested "${res.document.title}" — outcome: ${res.outcome}.`);
      await loadCorpus();
    } catch (err) {
      setLoadError(err instanceof ApiClientError ? err.message : 'Re-ingestion failed.');
    } finally {
      setReingestingId(null);
    }
  };

  const handleRowParse = async (doc: LegalDocumentSummary) => {
    setParsingId(doc.id);
    setSubmitBanner(null);
    setLoadError(null);
    try {
      const res = await parseSourceDocument(doc.id);
      const { summary } = res;
      const totalTouched = summary.provisionsCreated + summary.provisionsMatched;
      setParsedCountsByDoc((prev) => ({ ...prev, [doc.id]: totalTouched }));
      setSubmitBanner(
        `Parsed "${doc.title}" — ${summary.provisionsCreated} created, ${summary.provisionsMatched} matched, ${summary.versionsCreated} version(s) added, ${summary.unchangedSkipped} unchanged skipped (${summary.overallConfidence} confidence).`
      );
    } catch (err) {
      setLoadError(err instanceof ApiClientError ? err.message : 'Provision parsing failed.');
    } finally {
      setParsingId(null);
    }
  };

  const handleRowIndex = async (doc: LegalDocumentSummary) => {
    setIndexingId(doc.id);
    setSubmitBanner(null);
    setLoadError(null);
    try {
      const res = await indexSourceDocument(doc.id);
      const { summary } = res;
      setSubmitBanner(
        `Indexed "${doc.title}" — ${summary.totalChunks} chunk(s): ${summary.newlyEmbedded} embedded, ${summary.skippedUnchanged} unchanged skipped, ${summary.deletedObsolete} obsolete removed (${summary.embeddingModel}, ${summary.durationMs}ms).`
      );
      await loadCorpus();
    } catch (err) {
      setLoadError(
        err instanceof ApiClientError ? err.message : 'Indexing for retrieval failed.'
      );
      await loadCorpus();
    } finally {
      setIndexingId(null);
    }
  };

  const handleConfirmRebuild = async () => {
    setRebuilding(true);
    setSubmitBanner(null);
    setLoadError(null);
    try {
      const res = await rebuildAllEmbeddings({ forceReembed: rebuildForce });
      const { summary } = res;
      setSubmitBanner(
        `Corpus rebuild complete — ${summary.documentsSucceeded}/${summary.documentsProcessed} documents indexed, ${summary.newlyEmbedded} embedded, ${summary.skippedUnchanged} skipped unchanged, ${summary.documentsFailed} failed (${summary.durationMs}ms).`
      );
      setRebuildDialogOpen(false);
      setRebuildForce(false);
      await loadCorpus();
    } catch (err) {
      setLoadError(
        err instanceof ApiClientError ? err.message : 'Corpus embedding rebuild failed.'
      );
    } finally {
      setRebuilding(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
            Sources &amp; Official Corpus
          </h1>
          <p className="mt-1 text-[13px] text-[#52525B]">
            Traceable official Income Tax Department documents with SHA-256 provenance, structured
            chunking, and hybrid retrieval indexing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 font-mono text-[11px] text-[#52525B]">
            {stats
              ? `${stats.totalDocuments} docs · ${stats.extractedCount} extracted · ${stats.needsReviewCount} review`
              : 'Loading corpus...'}
          </span>
          <button
            type="button"
            onClick={() => setRebuildDialogOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Rebuild Embeddings</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('corpus');
              setIntakeOpen((prev) => !prev);
              setSubmitError(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{intakeOpen ? 'Close Intake Form' : 'Add Official Source'}</span>
          </button>
        </div>
      </header>

      {/* Sub-navigation Tabs */}
      <div className="mt-4 flex items-center gap-1 border-b border-[#E4E4E7]">
        <button
          type="button"
          onClick={() => setActiveTab('corpus')}
          className={[
            'border-b-2 px-3 py-2 text-xs font-medium transition-colors',
            activeTab === 'corpus'
              ? 'border-[#18181B] text-[#09090B]'
              : 'border-transparent text-[#52525B] hover:text-[#09090B]',
          ].join(' ')}
        >
          Corpus Documents
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('retrieval')}
          className={[
            'inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors',
            activeTab === 'retrieval'
              ? 'border-[#18181B] text-[#09090B]'
              : 'border-transparent text-[#52525B] hover:text-[#09090B]',
          ].join(' ')}
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Retrieval Inspector</span>
        </button>
      </div>

      {rebuildDialogOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rebuild-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
            <h2 id="rebuild-dialog-title" className="text-sm font-semibold text-[#09090B]">
              Rebuild Corpus Embeddings
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#52525B]">
              Re-chunks and indexes all extracted documents sequentially to respect free-tier Gemini
              rate limits. Unchanged chunks already indexed under the current embedding model are
              skipped automatically unless forced.
            </p>
            <label className="mt-4 flex items-center gap-2 text-xs text-[#09090B]">
              <input
                type="checkbox"
                checked={rebuildForce}
                onChange={(e) => setRebuildForce(e.target.checked)}
                className="rounded border-[#D4D4D8]"
              />
              <span>Force re-embed all chunks (consumes API quota)</span>
            </label>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={rebuilding}
                onClick={() => {
                  setRebuildDialogOpen(false);
                  setRebuildForce(false);
                }}
                className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rebuilding}
                onClick={() => void handleConfirmRebuild()}
                className="rounded-md bg-[#18181B] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
              >
                {rebuilding ? 'Rebuilding...' : 'Start Rebuild'}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'retrieval' ? (
        <div className="mt-6">
          <RetrievalInspector />
        </div>
      ) : (
      <div className="mt-6 space-y-6">
        {submitBanner && (
          <div className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 font-mono text-xs text-[#09090B]">
            {submitBanner}
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
        )}

        {/* Intake Modal / Expandable Panel */}
        {intakeOpen && (
          <section
            aria-labelledby="intake-panel-heading"
            className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-3">
              <h2 id="intake-panel-heading" className="text-sm font-semibold text-[#09090B]">
                Ingest Official Source Document
              </h2>
              <div className="inline-flex rounded-md border border-[#E4E4E7] bg-[#F4F4F5] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setIntakeMode('upload');
                    setSubmitError(null);
                  }}
                  className={[
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium',
                    intakeMode === 'upload'
                      ? 'bg-[#FFFFFF] text-[#09090B]'
                      : 'text-[#52525B] hover:text-[#09090B]',
                  ].join(' ')}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload Official File (PDF/HTML)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIntakeMode('url');
                    setSubmitError(null);
                  }}
                  className={[
                    'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium',
                    intakeMode === 'url'
                      ? 'bg-[#FFFFFF] text-[#09090B]'
                      : 'text-[#52525B] hover:text-[#09090B]',
                  ].join(' ')}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Fetch Official URL</span>
                </button>
              </div>
            </div>

            {submitError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleSubmitIntake(e)} className="mt-4 space-y-4">
              {intakeMode === 'upload' ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-[#09090B]">
                      Official File (.pdf, .html, .htm, max 25 MB) *
                    </label>
                    <input
                      type="file"
                      accept=".pdf,.html,.htm"
                      onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                      className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FAFAFA] px-2.5 py-1.5 text-xs text-[#09090B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#09090B]">
                      Official URL <span className="text-[#71717A]">(optional if offline file)</span>
                    </label>
                    <input
                      type="url"
                      value={officialUrl}
                      onChange={(e) => setOfficialUrl(e.target.value)}
                      placeholder="https://incometaxindia.gov.in/..."
                      className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Official Government URL *{' '}
                    <span className="text-[#71717A]">
                      (allowlist: incometaxindia.gov.in, indiacode.nic.in, egazette.gov.in,
                      cbdt.gov.in, finmin.nic.in, incometax.gov.in)
                    </span>
                  </label>
                  <input
                    type="url"
                    required
                    value={officialUrl}
                    onChange={(e) => setOfficialUrl(e.target.value)}
                    placeholder="https://www.indiacode.nic.in/..."
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#09090B]">
                    Document Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. The Income-tax Act, 1961 (As amended by Finance Act, 2025)"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Source Hierarchy / Document Type *
                  </label>
                  <select
                    value={documentType}
                    onChange={(e) => setDocumentType(e.target.value as LegalDocumentType)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  >
                    {Object.entries(DOCUMENT_TYPE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Issuing Authority *
                  </label>
                  <input
                    type="text"
                    required
                    value={issuingAuthority}
                    onChange={(e) => setIssuingAuthority(e.target.value)}
                    placeholder="Parliament of India / CBDT"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Act / Rules Name <span className="text-[#71717A]">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={actOrRulesName}
                    onChange={(e) => setActOrRulesName(e.target.value)}
                    placeholder="Income-tax Act, 1961"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Legal Status Note <span className="text-[#71717A]">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={legalStatusNote}
                    onChange={(e) => setLegalStatusNote(e.target.value)}
                    placeholder="e.g. CBDT Circular binding on Dept."
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Publication Date <span className="text-[#71717A]">(Leave blank if unknown)</span>
                  </label>
                  <input
                    type="date"
                    value={publicationDate}
                    onChange={(e) => setPublicationDate(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Commencement Date <span className="text-[#71717A]">(Leave blank if unknown)</span>
                  </label>
                  <input
                    type="date"
                    value={commencementDate}
                    onChange={(e) => setCommencementDate(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Effective From <span className="text-[#71717A]">(Leave blank if unknown)</span>
                  </label>
                  <input
                    type="date"
                    value={effectiveFrom}
                    onChange={(e) => setEffectiveFrom(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Effective Until <span className="text-[#71717A]">(Leave blank if unknown)</span>
                  </label>
                  <input
                    type="date"
                    value={effectiveUntil}
                    onChange={(e) => setEffectiveUntil(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Applicable Financial Years
                  </label>
                  <input
                    type="text"
                    value={financialYears}
                    onChange={(e) => setFinancialYears(e.target.value)}
                    placeholder="FY 2024-25, FY 2025-26"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Applicable Assessment Years
                  </label>
                  <input
                    type="text"
                    value={assessmentYears}
                    onChange={(e) => setAssessmentYears(e.target.value)}
                    placeholder="AY 2025-26, AY 2026-27"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Amendment / Version Info
                  </label>
                  <input
                    type="text"
                    value={amendmentInfo}
                    onChange={(e) => setAmendmentInfo(e.target.value)}
                    placeholder="e.g. Consolidated up to Finance Act, 2025"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#E4E4E7] pt-3">
                <button
                  type="button"
                  onClick={() => setIntakeOpen(false)}
                  className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-[#18181B] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
                >
                  {submitting
                    ? intakeMode === 'upload'
                      ? 'Uploading & Extracting...'
                      : 'Fetching & Extracting...'
                    : intakeMode === 'upload'
                      ? 'Upload & Ingest'
                      : 'Fetch & Ingest'}
                </button>
              </div>
            </form>
          </section>
        )}

        {/* Filters */}
        <section
          aria-label="Corpus filters"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-3.5"
        >
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#71717A]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by title, Act/Rules, or authority..."
              className="block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            />
          </div>
          <select
            aria-label="Filter by document type"
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as LegalDocumentType | '')}
            className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
          >
            <option value="">All Tiers / Types</option>
            {Object.entries(DOCUMENT_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by extraction status"
            value={filterExtraction}
            onChange={(e) => setFilterExtraction(e.target.value as ExtractionStatus | '')}
            className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
          >
            <option value="">All Extraction Statuses</option>
            <option value="EXTRACTED">EXTRACTED</option>
            <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
            <option value="FAILED">FAILED</option>
            <option value="PENDING">PENDING</option>
          </select>
          <select
            aria-label="Filter by verification status"
            value={filterVerification}
            onChange={(e) => setFilterVerification(e.target.value as VerificationStatus | '')}
            className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
          >
            <option value="">All Verification States</option>
            <option value="UNVERIFIED">UNVERIFIED</option>
            <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
            <option value="VERIFIED">VERIFIED</option>
          </select>
        </section>

        {/* Corpus Table or Empty State */}
        {loading ? (
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 font-mono text-xs text-[#52525B]">
            Loading official corpus...
          </div>
        ) : documents.length === 0 ? (
          <EmptyState
            icon={<Database className="h-4 w-4" aria-hidden="true" />}
            title="No official documents match your corpus view"
            badge="0 documents"
            description="TaxLens does not seed synthetic or placeholder legal documents. Upload an official Indian Income-tax PDF/HTML file, fetch from an allowlisted government URL, or run `npm run ingest:batch`."
            action={
              <button
                type="button"
                onClick={() => setIntakeOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add Official Source</span>
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]">
            <table className="min-w-full divide-y divide-[#E4E4E7] text-left text-xs">
              <thead className="bg-[#F4F4F5] text-[11px] font-medium text-[#52525B]">
                <tr>
                  <th className="px-4 py-2.5">Title &amp; Act</th>
                  <th className="px-4 py-2.5">Source Tier</th>
                  <th className="px-4 py-2.5">Extraction</th>
                  <th className="px-4 py-2.5">Verification</th>
                  <th className="px-4 py-2.5">Retrieval Index</th>
                  <th className="px-4 py-2.5">SHA-256</th>
                  <th className="px-4 py-2.5">Retrieved / Verified</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7]">
                {documents.map((doc) => {
                  const cStats = chunkStatsByDoc[doc.id];
                  return (
                  <tr key={doc.id} className="hover:bg-[#FAFAFA]">
                    <td className="max-w-xs px-4 py-3">
                      <div className="font-medium text-[#09090B]">{doc.title}</div>
                      <div className="mt-0.5 text-[11px] text-[#71717A]">
                        {doc.actOrRulesName ? `${doc.actOrRulesName} · ` : ''}
                        {doc.issuingAuthority}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <SourceTierBadge tier={doc.sourceTier} documentType={doc.documentType} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <ExtractionStatusBadge status={doc.extractionStatus} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <VerificationStatusBadge status={doc.verificationStatus} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px]">
                      {!cStats || cStats.totalChunks === 0 ? (
                        <span className="text-[#71717A]">Not indexed</span>
                      ) : cStats.failedChunks > 0 ? (
                        <span className="rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-0.5 text-[#991B1B]">
                          {cStats.indexedChunks}/{cStats.totalChunks} ({cStats.failedChunks} failed)
                        </span>
                      ) : cStats.pendingChunks > 0 ? (
                        <span className="rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-1.5 py-0.5 text-[#854D0E]">
                          {cStats.indexedChunks}/{cStats.totalChunks} pending
                        </span>
                      ) : (
                        <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 text-[#09090B]">
                          {cStats.indexedChunks} chunks
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-[#52525B]">
                      {doc.contentHash.slice(0, 12)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-[#52525B]">
                      <div>
                        {doc.lastVerifiedAt
                          ? `Verified ${new Date(doc.lastVerifiedAt).toLocaleDateString()}`
                          : `Fetched ${new Date(doc.retrievedAt).toLocaleDateString()}`}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectId(doc.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                        >
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          <span>Inspect</span>
                        </button>
                        {(doc.extractionStatus === 'EXTRACTED' ||
                          doc.extractionStatus === 'NEEDS_REVIEW') && (
                          <>
                            <button
                              type="button"
                              disabled={parsingId === doc.id}
                              onClick={() => void handleRowParse(doc)}
                              className="inline-flex items-center gap-1 rounded border border-[#18181B]/25 bg-[#18181B] px-2 py-1 text-[11px] font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-50"
                            >
                              <GitBranch
                                className={`h-3 w-3 ${parsingId === doc.id ? 'animate-pulse' : ''}`}
                                aria-hidden="true"
                              />
                              <span>
                                {parsingId === doc.id
                                  ? 'Parsing...'
                                  : parsedCountsByDoc[doc.id] !== undefined
                                    ? `Re-parse (${parsedCountsByDoc[doc.id]})`
                                    : 'Parse Provisions'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={indexingId === doc.id}
                              onClick={() => void handleRowIndex(doc)}
                              className="inline-flex items-center gap-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50"
                            >
                              <Layers
                                className={`h-3 w-3 ${indexingId === doc.id ? 'animate-pulse' : ''}`}
                                aria-hidden="true"
                              />
                              <span>
                                {indexingId === doc.id
                                  ? 'Indexing...'
                                  : 'Index for Retrieval'}
                              </span>
                            </button>
                          </>
                        )}
                        <Link
                          to={`/provisions?documentId=${encodeURIComponent(doc.id)}`}
                          className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#E4E4E7]"
                        >
                          <span>Provisions</span>
                        </Link>
                        <button
                          type="button"
                          disabled={reingestingId === doc.id}
                          onClick={() => void handleRowReingest(doc.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${reingestingId === doc.id ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>Re-ingest</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Recent Ingestion Jobs Log */}
        {jobs.length > 0 && (
          <section
            aria-labelledby="recent-jobs-heading"
            className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
          >
            <h2 id="recent-jobs-heading" className="text-sm font-semibold text-[#09090B]">
              Recent Ingestion Jobs
            </h2>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E4E4E7] text-left text-xs">
                <thead className="bg-[#F4F4F5] text-[11px] font-medium text-[#52525B]">
                  <tr>
                    <th className="px-3 py-2">Time</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Mode</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Details / Hash</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4E4E7]">
                  {jobs.map((job) => (
                    <tr key={job.id}>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[#52525B]">
                        {new Date(job.createdAt).toLocaleString()}
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 font-mono text-[11px] text-[#09090B]">
                        {job.sourceUrlOrFile}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[#52525B]">
                        {job.sourceInputType}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <JobStatusBadge status={job.status} />
                      </td>
                      <td className="px-3 py-2 text-[11px]">
                        {job.errorDetails ? (
                          <span className="text-[#991B1B]">{job.errorDetails.message}</span>
                        ) : (
                          <span className="font-mono text-[#52525B]">
                            {job.contentHash ? job.contentHash.slice(0, 12) : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Authority Hierarchy Reference */}
        <section
          aria-labelledby="source-hierarchy-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-3">
            <BookOpen className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
            <h2 id="source-hierarchy-heading" className="text-sm font-semibold text-[#09090B]">
              Configured Source Authority Hierarchy (PRD Section 4.2)
            </h2>
          </div>

          <ul className="divide-y divide-[#E4E4E7]">
            {SOURCE_HIERARCHY.map((item) => (
              <li
                key={item.tier}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-2.5">
                  <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
                    {item.tier}
                  </span>
                  <span className="text-[13px] font-medium text-[#09090B]">{item.label}</span>
                </div>
                <span className="text-xs text-[#71717A]">{item.examples}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      )}

      <SourceDetailDrawer
        sourceId={inspectId}
        onClose={() => setInspectId(null)}
        onUpdated={() => void loadCorpus()}
      />
    </div>
  );
}
