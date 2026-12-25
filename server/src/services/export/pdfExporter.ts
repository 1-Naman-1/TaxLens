import PDFDocument from 'pdfkit';
import type {
  ResearchResultDTO,
  RetrievedEvidenceItem,
} from '../../models/ResearchResult.js';
import type { ResearchSessionDTO } from '../../models/ResearchSession.js';

export interface PdfExportInput {
  session: ResearchSessionDTO;
  result: ResearchResultDTO;
}

const BASIS_LABELS: Record<string, string> = {
  STATUTORY_TEXT: 'Statutory Source Text',
  DEPARTMENTAL_GUIDANCE: 'Departmental Guidance (Non-Statutory)',
  AI_INTERPRETATION: 'AI Interpretation',
  USER_FACT_ASSUMPTION: 'Assumption',
  UNRESOLVED_QUESTION: 'Unresolved Question',
};

const TIER_LABELS: Record<number, string> = {
  1: 'Tier 1 · Enacted Statute',
  2: 'Tier 2 · Rules / Delegated Legislation',
  3: 'Tier 3 · Notification / Circular',
  4: 'Tier 4 · Forms / Departmental Guidance',
  5: 'Tier 5 · FAQ / Explanatory Material',
};

function formatDateOrUnknown(val: Date | string | null | undefined): string {
  if (!val) return 'Unknown';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toISOString().slice(0, 10);
}

function formatTimestamp(val: Date | string | null | undefined): string {
  if (!val) return 'Unknown';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function safePdfText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/\u20B9/g, 'INR ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013|\u2014/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');
}

function slugifyFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'report';
}

export function buildPdfFilename(title: string): string {
  return `taxlens-research-${slugifyFilename(title)}.pdf`;
}

function isValidHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Generates an executive-grade, printable PDF research note (FR-13)
 * using zero-browser PDFKit so free-tier Node memory limits are respected.
 */
export async function generateResearchReportPdf(input: PdfExportInput): Promise<Buffer> {
  const { session, result } = input;
  const ans = result.structuredAnswer;
  const vr = result.verificationResults;
  const temporal = (result.temporalAnalysis ?? session.activeTemporalResolution) as
    | Record<string, unknown>
    | null;
  const structuredQuery = session.activeStructuredQuery as Record<string, unknown> | null;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 58, left: 48, right: 48 },
      bufferPages: true,
      compress: false,
      info: {
        Title: safePdfText(`TaxLens India Research Note - ${session.title}`),
        Author: 'TaxLens India',
        Subject: 'AI-Assisted Indian Income-Tax Research Note',
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const contentWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    const COLORS = {
      ink: '#09090B',
      secondary: '#52525B',
      muted: '#71717A',
      border: '#D4D4D8',
      hairline: '#E4E4E7',
      surface: '#F4F4F5',
      cautionBg: '#FEFCE8',
      cautionBorder: '#CA8A04',
      cautionText: '#713F12',
      accent: '#18181B',
      link: '#1D4ED8',
    };

    const ensureSpace = (neededHeight: number) => {
      const bottomLimit = doc.page.height - doc.page.margins.bottom - 18;
      if (doc.y + neededHeight > bottomLimit) {
        doc.addPage();
      }
    };

    const drawSectionHeader = (number: string, title: string) => {
      ensureSpace(40);
      doc.moveDown(0.75);
      const y = doc.y;
      doc
        .font('Helvetica-Bold')
        .fontSize(10.5)
        .fillColor(COLORS.ink)
        .text(`${number}. ${safePdfText(title)}`, leftX, y, { width: contentWidth });
      doc.moveDown(0.25);
      doc
        .moveTo(leftX, doc.y)
        .lineTo(leftX + contentWidth, doc.y)
        .strokeColor(COLORS.border)
        .lineWidth(0.75)
        .stroke();
      doc.moveDown(0.4);
    };

    const drawBox = (
      title: string,
      body: string,
      style: { bg: string; border: string; titleColor: string; textColor: string }
    ) => {
      doc.font('Helvetica-Bold').fontSize(8.5);
      const titleH = doc.heightOfString(safePdfText(title), { width: contentWidth - 20 });
      doc.font('Helvetica').fontSize(8.5);
      const bodyH = doc.heightOfString(safePdfText(body), { width: contentWidth - 20, lineGap: 2 });
      const boxH = titleH + bodyH + 18;
      ensureSpace(boxH + 6);
      const y = doc.y;
      doc
        .roundedRect(leftX, y, contentWidth, boxH, 3)
        .fillAndStroke(style.bg, style.border);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(style.titleColor)
        .text(safePdfText(title), leftX + 10, y + 8, { width: contentWidth - 20 });
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(style.textColor)
        .text(safePdfText(body), leftX + 10, y + 10 + titleH, {
          width: contentWidth - 20,
          lineGap: 2,
        });
      doc.y = y + boxH + 6;
    };

    // -----------------------------------------------------------------------
    // HEADER
    // -----------------------------------------------------------------------
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(COLORS.secondary)
      .text('TAXLENS INDIA  |  AI-ASSISTED INCOME-TAX RESEARCH NOTE', leftX, doc.y, {
        width: contentWidth,
      });
    doc.moveDown(0.35);

    doc
      .font('Helvetica-Bold')
      .fontSize(16)
      .fillColor(COLORS.ink)
      .text(safePdfText(session.title), leftX, doc.y, { width: contentWidth });
    doc.moveDown(0.35);

    const exactVerificationStatus =
      vr.overallStatus ?? result.status ?? 'UNSPECIFIED';
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(COLORS.muted)
      .text(
        safePdfText(
          `Research Date: ${formatTimestamp(result.createdAt)}   |   Run #${result.runNumber}   |   Result Status: ${result.status}   |   Verification Status: ${exactVerificationStatus}`
        ),
        leftX,
        doc.y,
        { width: contentWidth }
      );
    doc.moveDown(0.5);

    doc
      .moveTo(leftX, doc.y)
      .lineTo(leftX + contentWidth, doc.y)
      .strokeColor(COLORS.accent)
      .lineWidth(1.2)
      .stroke();
    doc.moveDown(0.6);

    // Mandatory Top Professional Disclaimer Box (FR-13 & Section 13)
    drawBox(
      'MANDATORY PROFESSIONAL DISCLAIMER',
      'This report is an AI-assisted Indian income-tax research aid generated from TaxLens India\'s indexed source corpus. It does NOT constitute legal, tax, or professional advice, does not guarantee correctness, and MUST be independently verified against original official publications by a qualified Chartered Accountant before reliance for filing, advice, or compliance decisions.',
      {
        bg: COLORS.cautionBg,
        border: COLORS.cautionBorder,
        titleColor: COLORS.cautionText,
        textColor: COLORS.cautionText,
      }
    );

    // -----------------------------------------------------------------------
    // 1. Original Query & Confirmed / Supplied Facts
    // -----------------------------------------------------------------------
    drawSectionHeader('1', 'Original Query & Facts Considered');

    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor(COLORS.secondary)
      .text('ORIGINAL QUERY', leftX, doc.y);
    doc.moveDown(0.15);
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(COLORS.ink)
      .text(safePdfText(session.originalQuery), leftX, doc.y, {
        width: contentWidth,
        lineGap: 2,
      });
    doc.moveDown(0.45);

    const factsConsidered = ans.factsConsidered ?? [];
    const confirmedFacts = factsConsidered.filter((f) => f.source === 'CONFIRMED');
    const suppliedFacts = factsConsidered.filter((f) => f.source === 'SUPPLIED');
    const inferredFacts = Array.isArray(structuredQuery?.inferredFacts)
      ? (structuredQuery.inferredFacts as Array<{ label?: string; value?: string; reason?: string }>)
      : [];

    const renderFactGroup = (heading: string, rows: string[]) => {
      if (rows.length === 0) return;
      ensureSpace(24);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text(heading, leftX, doc.y);
      doc.moveDown(0.15);
      for (const row of rows) {
        ensureSpace(14);
        doc
          .font('Helvetica')
          .fontSize(9)
          .fillColor(COLORS.ink)
          .text(safePdfText(`- ${row}`), leftX + 8, doc.y, {
            width: contentWidth - 8,
            lineGap: 1.5,
          });
      }
      doc.moveDown(0.3);
    };

    renderFactGroup(
      'USER-CONFIRMED FACTS',
      confirmedFacts.map((f) => `${f.label}: ${f.value}`)
    );
    renderFactGroup(
      'SUPPLIED FACTS (FROM QUERY)',
      suppliedFacts.map((f) => `${f.label}: ${f.value}`)
    );
    renderFactGroup(
      'INFERRED FACTS (NOT CONFIRMED - VERIFY)',
      inferredFacts.map(
        (f) => `${f.label ?? 'Fact'}: ${f.value ?? ''}${f.reason ? ` (${f.reason})` : ''}`
      )
    );

    if (
      confirmedFacts.length === 0 &&
      suppliedFacts.length === 0 &&
      inferredFacts.length === 0
    ) {
      doc
        .font('Helvetica-Oblique')
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text('No structured facts were recorded separately from the original query.', leftX, doc.y);
    }

    // -----------------------------------------------------------------------
    // 2. Applicable Period & Temporal Law Analysis
    // -----------------------------------------------------------------------
    drawSectionHeader('2', 'Applicable Period & Temporal Law Analysis');

    const periodInfo = ans.applicablePeriodAndVersion;
    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(COLORS.ink)
      .text('Period Summary: ', leftX, doc.y, { continued: true })
      .font('Helvetica')
      .text(safePdfText(periodInfo?.periodSummary || 'Not specified.'), {
        width: contentWidth,
        lineGap: 1.5,
      });
    doc.moveDown(0.2);

    doc
      .font('Helvetica-Bold')
      .fontSize(9)
      .fillColor(COLORS.ink)
      .text('Version Summary: ', leftX, doc.y, { continued: true })
      .font('Helvetica')
      .text(safePdfText(periodInfo?.versionSummary || 'Not established.'), {
        width: contentWidth,
        lineGap: 1.5,
      });
    doc.moveDown(0.25);

    if (temporal) {
      const suppliedDates = Array.isArray(temporal.suppliedDatesAndPeriods)
        ? (temporal.suppliedDatesAndPeriods as Array<{ label?: string; value?: string }>)
        : [];
      const inferredPeriods = Array.isArray(temporal.inferredPeriods)
        ? (temporal.inferredPeriods as Array<{ field?: string; value?: string; inferredFrom?: string }>)
        : [];
      const crossBoundary = Boolean(temporal.crossBoundaryTransition);

      if (suppliedDates.length > 0) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.secondary)
          .text(
            safePdfText(
              `Supplied Dates/Periods: ${suppliedDates.map((d) => `${d.label}: ${d.value}`).join(' | ')}`
            ),
            leftX,
            doc.y,
            { width: contentWidth }
          );
        doc.moveDown(0.15);
      }
      if (inferredPeriods.length > 0) {
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.secondary)
          .text(
            safePdfText(
              `Inferred Periods (verify): ${inferredPeriods.map((p) => `${p.field}: ${p.value} (from ${p.inferredFrom})`).join(' | ')}`
            ),
            leftX,
            doc.y,
            { width: contentWidth }
          );
        doc.moveDown(0.15);
      }
      if (crossBoundary) {
        doc
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .fillColor(COLORS.cautionText)
          .text(
            'Transition Note: This query touches the 1 April 2026 boundary between the Income-tax Act, 1961 and the Income-tax Act, 2025. Check savings and transitional provisions carefully.',
            leftX,
            doc.y,
            { width: contentWidth, lineGap: 1.5 }
          );
        doc.moveDown(0.2);
      }
    }

    if ((ans.potentiallyApplicableLegislation ?? []).length > 0) {
      doc.moveDown(0.15);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text('CANDIDATE LEGISLATION (1961 VS 2025 ACT RATIONALE)', leftX, doc.y);
      doc.moveDown(0.15);
      for (const leg of ans.potentiallyApplicableLegislation) {
        ensureSpace(22);
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(COLORS.ink)
          .text(safePdfText(`- ${leg.actOrRulesName} [${leg.role}]`), leftX + 8, doc.y, {
            width: contentWidth - 8,
          });
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.secondary)
          .text(safePdfText(leg.rationale), leftX + 16, doc.y, {
            width: contentWidth - 16,
            lineGap: 1.5,
          });
        doc.moveDown(0.15);
      }
    }

    const caveats = periodInfo?.dateCaveats ?? [];
    if (caveats.length > 0) {
      doc.moveDown(0.15);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text('DATE & AMENDMENT CAVEATS', leftX, doc.y);
      doc.moveDown(0.1);
      for (const c of caveats) {
        ensureSpace(14);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.cautionText)
          .text(safePdfText(`- ${c}`), leftX + 8, doc.y, {
            width: contentWidth - 8,
            lineGap: 1.5,
          });
      }
    }

    // -----------------------------------------------------------------------
    // 3. Short Answer & Findings
    // -----------------------------------------------------------------------
    drawSectionHeader('3', 'Short Answer & Findings');

    if (result.status === 'INSUFFICIENT_EVIDENCE') {
      drawBox(
        'STATUS: INSUFFICIENT_EVIDENCE (ABSTAINED)',
        ans.shortAnswer,
        {
          bg: COLORS.cautionBg,
          border: COLORS.cautionBorder,
          titleColor: COLORS.cautionText,
          textColor: COLORS.ink,
        }
      );
    } else {
      doc
        .font('Helvetica')
        .fontSize(9.5)
        .fillColor(COLORS.ink)
        .text(safePdfText(ans.shortAnswer), leftX, doc.y, {
          width: contentWidth,
          lineGap: 2.2,
        });
      doc.moveDown(0.3);
    }

    // -----------------------------------------------------------------------
    // 4. Relevant Provisions & Reasoning (4-Way Distinction)
    // -----------------------------------------------------------------------
    drawSectionHeader('4', 'Relevant Provisions & Reasoning');

    if ((ans.relevantProvisions ?? []).length > 0) {
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text('IDENTIFIED PROVISIONS', leftX, doc.y);
      doc.moveDown(0.15);
      for (const prov of ans.relevantProvisions) {
        ensureSpace(18);
        const keyList = prov.evidenceKeys.length > 0 ? ` [${prov.evidenceKeys.join(', ')}]` : '';
        const tierLabel = TIER_LABELS[prov.sourceTier] ?? `Tier ${prov.sourceTier}`;
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(COLORS.ink)
          .text(
            safePdfText(
              `- ${prov.actOrRulesName} - ${prov.identifier}${prov.heading ? ` (${prov.heading})` : ''}${keyList}`
            ),
            leftX + 8,
            doc.y,
            { width: contentWidth - 8 }
          );
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.muted)
          .text(safePdfText(tierLabel), leftX + 16, doc.y);
        doc.moveDown(0.15);
      }
      doc.moveDown(0.25);
    }

    if ((ans.reasoning ?? []).length > 0) {
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text('REASONING (DISTINGUISHING SOURCE TEXT, GUIDANCE, INTERPRETATION & ASSUMPTIONS)', leftX, doc.y, {
          width: contentWidth,
        });
      doc.moveDown(0.2);

      for (const item of ans.reasoning) {
        const basisLabel = BASIS_LABELS[item.basisType] ?? item.basisType;
        const cites = item.evidenceKeys.length > 0 ? `  [${item.evidenceKeys.join(', ')}]` : '';
        ensureSpace(34);
        const boxStart = doc.y;
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(COLORS.ink)
          .text(safePdfText(`${item.point}${cites}`), leftX + 10, doc.y, {
            width: contentWidth - 14,
          });
        doc
          .font('Helvetica-Oblique')
          .fontSize(7.5)
          .fillColor(COLORS.secondary)
          .text(safePdfText(`Classification: ${basisLabel}`), leftX + 10, doc.y, {
            width: contentWidth - 14,
          });
        doc
          .font('Helvetica')
          .fontSize(8.8)
          .fillColor(COLORS.ink)
          .text(safePdfText(item.explanation), leftX + 10, doc.y + 2, {
            width: contentWidth - 14,
            lineGap: 1.8,
          });
        const boxEnd = doc.y + 4;
        doc
          .moveTo(leftX + 2, boxStart)
          .lineTo(leftX + 2, boxEnd)
          .strokeColor(item.basisType === 'STATUTORY_TEXT' ? COLORS.accent : COLORS.border)
          .lineWidth(2)
          .stroke();
        doc.y = boxEnd + 6;
      }
    } else {
      doc
        .font('Helvetica-Oblique')
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text('No substantive reasoning items were recorded for this run.', leftX, doc.y);
    }

    // -----------------------------------------------------------------------
    // 5. Amendment & Effective-Date Analysis
    // -----------------------------------------------------------------------
    if (ans.amendmentAndEffectiveDateAnalysis) {
      drawSectionHeader('5', 'Amendment & Effective-Date Analysis');
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(COLORS.ink)
        .text(safePdfText(ans.amendmentAndEffectiveDateAnalysis.summary), leftX, doc.y, {
          width: contentWidth,
          lineGap: 1.8,
        });
      doc.moveDown(0.2);

      for (const aItem of ans.amendmentAndEffectiveDateAnalysis.amendmentItems ?? []) {
        ensureSpace(16);
        const eff = aItem.effectiveDate ? ` (effective: ${aItem.effectiveDate})` : ' (effective date: Unknown)';
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.secondary)
          .text(safePdfText(`- ${aItem.description}${eff}`), leftX + 8, doc.y, {
            width: contentWidth - 8,
            lineGap: 1.5,
          });
      }

      for (const w of ans.amendmentAndEffectiveDateAnalysis.unknownDateWarnings ?? []) {
        ensureSpace(14);
        doc
          .font('Helvetica')
          .fontSize(8.2)
          .fillColor(COLORS.cautionText)
          .text(safePdfText(`- Unknown Date Warning: ${w}`), leftX + 8, doc.y, {
            width: contentWidth - 8,
          });
      }
    }

    // -----------------------------------------------------------------------
    // 6. Supporting Official Sources & Excerpts (with clickable URLs)
    // -----------------------------------------------------------------------
    drawSectionHeader('6', 'Supporting Official Sources & Excerpts');

    const evidenceItems: RetrievedEvidenceItem[] = result.retrievedEvidence ?? [];
    if (evidenceItems.length === 0) {
      doc
        .font('Helvetica-Oblique')
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text('No supporting official source excerpts were attached to this result.', leftX, doc.y);
    } else {
      for (const ev of evidenceItems) {
        ensureSpace(70);
        const startY = doc.y;
        doc
          .roundedRect(leftX, startY, contentWidth, 18, 2)
          .fill(COLORS.surface);
        doc
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(COLORS.ink)
          .text(
            safePdfText(
              `[${ev.evidenceKey}] ${ev.documentTitle}${ev.identifier ? ` - ${ev.identifier}` : ''}`
            ),
            leftX + 6,
            startY + 5,
            { width: contentWidth - 12 }
          );
        doc.y = startY + 22;

        const tierLabel = TIER_LABELS[ev.sourceTier] ?? `Tier ${ev.sourceTier}`;
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor(COLORS.secondary)
          .text(
            safePdfText(
              `${tierLabel}  |  Authority: ${ev.issuingAuthority}  |  Valid From: ${formatDateOrUnknown(ev.validFrom)}  |  Valid Until: ${formatDateOrUnknown(ev.validUntil)}  |  Status: ${ev.verificationStatus}`
            ),
            leftX + 4,
            doc.y,
            { width: contentWidth - 8, lineGap: 1.5 }
          );

        if (isValidHttpUrl(ev.officialUrl)) {
          doc.moveDown(0.15);
          doc
            .font('Helvetica')
            .fontSize(8)
            .fillColor(COLORS.link)
            .text(`Official Source URL: ${safePdfText(ev.officialUrl)}`, leftX + 4, doc.y, {
              width: contentWidth - 8,
              link: ev.officialUrl,
              underline: true,
            });
        } else {
          doc.moveDown(0.15);
          doc
            .font('Helvetica-Oblique')
            .fontSize(8)
            .fillColor(COLORS.muted)
            .text('Official Source URL: Unavailable / Manual Upload', leftX + 4, doc.y);
        }

        doc.moveDown(0.2);
        const excerpt = ev.excerptText
          ? ev.excerptText.length > 1200
            ? `${ev.excerptText.slice(0, 1200).trim()}... [excerpt truncated for PDF readability]`
            : ev.excerptText
          : '[No excerpt text captured]';

        doc
          .font('Courier')
          .fontSize(7.8)
          .fillColor(COLORS.ink)
          .text(safePdfText(excerpt), leftX + 6, doc.y, {
            width: contentWidth - 12,
            lineGap: 1.5,
          });
        doc.moveDown(0.5);
      }
    }

    // -----------------------------------------------------------------------
    // 7. Assumptions, Verification Audit Notes & Limitations
    // -----------------------------------------------------------------------
    drawSectionHeader('7', 'Assumptions, Verification Audit Notes & Limitations');

    if ((ans.missingFactsAndAssumptions ?? []).length > 0) {
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text('MISSING FACTS & ASSUMPTIONS', leftX, doc.y);
      doc.moveDown(0.15);
      for (const m of ans.missingFactsAndAssumptions) {
        ensureSpace(16);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.ink)
          .text(safePdfText(`- [${m.type}] ${m.item} - Impact: ${m.impact}`), leftX + 8, doc.y, {
            width: contentWidth - 8,
            lineGap: 1.5,
          });
      }
      doc.moveDown(0.25);
    }

    // Verification Audit Metrics & Stripped Citations
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor(COLORS.secondary)
      .text('VERIFICATION AUDIT SUMMARY', leftX, doc.y);
    doc.moveDown(0.15);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(COLORS.ink)
      .text(
        safePdfText(
          `Stage: ${vr.stage}  |  Overall Status: ${exactVerificationStatus}  |  Checked At: ${formatTimestamp(vr.checkedAt)}`
        ),
        leftX + 8,
        doc.y,
        { width: contentWidth - 8 }
      );

    if (vr.metrics) {
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text(
          safePdfText(
            `Claims: ${vr.metrics.totalClaims} total, ${vr.metrics.supportedCount} supported, ${vr.metrics.partiallySupportedCount} partial, ${vr.metrics.unsupportedCount} unsupported, ${vr.metrics.removedCount} removed, ${vr.metrics.strippedInvalidCitations} citation(s) stripped, ${vr.metrics.conflictsDetected} conflict(s) detected.`
          ),
          leftX + 8,
          doc.y + 2,
          { width: contentWidth - 8 }
        );
    }
    doc.moveDown(0.2);

    for (const sc of vr.strippedCitations ?? []) {
      ensureSpace(14);
      doc
        .font('Helvetica')
        .fontSize(8.2)
        .fillColor(COLORS.cautionText)
        .text(
          safePdfText(`- Stripped/Flagged [${sc.kind}] "${sc.originalValue}": ${sc.reason}`),
          leftX + 8,
          doc.y,
          { width: contentWidth - 8 }
        );
    }

    for (const note of vr.notes ?? []) {
      ensureSpace(14);
      doc
        .font('Helvetica')
        .fontSize(8.2)
        .fillColor(COLORS.secondary)
        .text(safePdfText(`- Audit Note: ${note}`), leftX + 8, doc.y, {
          width: contentWidth - 8,
        });
    }

    if ((ans.uncertaintiesAndVerificationPoints ?? []).length > 0) {
      doc.moveDown(0.25);
      doc
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .fillColor(COLORS.secondary)
        .text('UNCERTAINTIES & POINTS REQUIRING PROFESSIONAL VERIFICATION', leftX, doc.y);
      doc.moveDown(0.15);
      for (const u of ans.uncertaintiesAndVerificationPoints) {
        ensureSpace(14);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(COLORS.ink)
          .text(safePdfText(`- ${u}`), leftX + 8, doc.y, {
            width: contentWidth - 8,
            lineGap: 1.5,
          });
      }
    }

    // -----------------------------------------------------------------------
    // Page Footers with Disclaimer & Page Numbers
    // -----------------------------------------------------------------------
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - doc.page.margins.bottom + 14;
      doc
        .moveTo(leftX, footerY - 6)
        .lineTo(leftX + contentWidth, footerY - 6)
        .strokeColor(COLORS.hairline)
        .lineWidth(0.5)
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(7.2)
        .fillColor(COLORS.muted)
        .text(
          'TaxLens India AI-assisted research aid — not legal/tax advice. Independent verification by a qualified Chartered Accountant is required before reliance.',
          leftX,
          footerY,
          { width: contentWidth - 70, lineBreak: false }
        );
      doc
        .font('Helvetica')
        .fontSize(7.2)
        .fillColor(COLORS.muted)
        .text(`Page ${i + 1} of ${range.count}`, leftX + contentWidth - 65, footerY, {
          width: 65,
          align: 'right',
          lineBreak: false,
        });
    }

    doc.end();
  });
}
