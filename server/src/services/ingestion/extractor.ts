import * as cheerio from 'cheerio';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PROCESSING_VERSION } from '../../models/IngestionJob.js';
import type {
  DocumentParserService,
  ExtractedDocumentContent,
  ExtractedTextPage,
} from '../interfaces/index.js';
import { AppError } from '../../utils/errors.js';

export const EXTRACTOR_VERSION = PROCESSING_VERSION;
const MIN_TOTAL_NON_WHITESPACE_CHARS = 20;
const MIN_CHARS_PER_PAGE_MULTI_PAGE = 40;

interface PositionedToken {
  x: number;
  y: number;
  width: number;
  str: string;
  hasEOL: boolean;
}

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function countNonWhitespace(text: string): number {
  return text.replace(/\s+/g, '').length;
}

/**
 * Reconstructs readable lines from positioned PDF.js text items,
 * preserving basic tabular spacing and line breaks.
 */
function reconstructPdfPageLines(items: unknown[]): string {
  const tokens: PositionedToken[] = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object' || !('str' in raw)) {
      continue;
    }
    const item = raw as {
      str?: string;
      transform?: number[];
      width?: number;
      hasEOL?: boolean;
    };
    const str = item.str ?? '';
    if (!str && !item.hasEOL) {
      continue;
    }
    const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
    tokens.push({
      x: Number(transform[4] ?? 0),
      y: Number(transform[5] ?? 0),
      width: Number(item.width ?? 0),
      str,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (tokens.length === 0) {
    return '';
  }

  // Group items sharing a similar Y baseline into lines (PDF coordinates have Y increasing upward)
  const lines: Array<{ y: number; items: PositionedToken[] }> = [];
  const Y_TOLERANCE = 2.5;

  for (const token of tokens) {
    let targetLine = lines.find((line) => Math.abs(line.y - token.y) <= Y_TOLERANCE);
    if (!targetLine) {
      targetLine = { y: token.y, items: [] };
      lines.push(targetLine);
    }
    targetLine.items.push(token);
  }

  lines.sort((a, b) => b.y - a.y);

  const renderedLines: string[] = [];
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    let lineText = '';
    let prevEndX: number | null = null;

    for (const item of line.items) {
      const piece = item.str;
      if (!piece.trim() && lineText.endsWith(' ')) {
        continue;
      }
      if (prevEndX !== null) {
        const gap = item.x - prevEndX;
        if (gap > 18) {
          lineText += '  ';
        } else if (gap > 2 && !lineText.endsWith(' ') && !piece.startsWith(' ')) {
          lineText += ' ';
        }
      }
      lineText += piece;
      prevEndX = item.x + item.width;
    }

    const trimmed = lineText.trimEnd();
    if (trimmed.length > 0) {
      renderedLines.push(trimmed);
    }
  }

  return normalizeWhitespace(renderedLines.join('\n'));
}

/**
 * Extracts page-indexed text from official PDF buffers using PDF.js.
 */
async function extractPdfContent(buffer: Buffer): Promise<ExtractedDocumentContent> {
  if (buffer.byteLength === 0) {
    return {
      pages: [],
      plainText: '',
      pageCount: 0,
      charCount: 0,
      extractorVersion: EXTRACTOR_VERSION,
      warnings: ['Uploaded or fetched PDF is empty (0 bytes).'],
      needsReview: true,
    };
  }

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
    useSystemFonts: true,
    disableFontFace: true,
  });

  try {
    const pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;
    const pages: ExtractedTextPage[] = [];
    const warnings: string[] = [];

    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const pageText = reconstructPdfPageLines(textContent.items as unknown[]);
        pages.push({
          pageNumber: pageNum,
          text: pageText,
        });
      } finally {
        page.cleanup();
      }
    }

    const plainText = normalizeWhitespace(
      pages
        .map((p) => p.text)
        .filter(Boolean)
        .join('\n\n')
    );
    const charCount = plainText.length;
    const nonWhitespaceChars = countNonWhitespace(plainText);

    let needsReview = false;
    if (pageCount === 0 || nonWhitespaceChars < MIN_TOTAL_NON_WHITESPACE_CHARS) {
      needsReview = true;
      warnings.push(
        'Possible scanned or image-only PDF — near-zero extractable text detected. OCR or manual inspection required.'
      );
    } else if (pageCount > 1 && nonWhitespaceChars / pageCount < MIN_CHARS_PER_PAGE_MULTI_PAGE) {
      needsReview = true;
      warnings.push(
        `Low extracted text density (${Math.round(nonWhitespaceChars / pageCount)} non-whitespace chars/page across ${pageCount} pages) — possible partially scanned PDF; manual inspection recommended.`
      );
    }

    return {
      pages,
      plainText,
      pageCount,
      charCount,
      extractorVersion: EXTRACTOR_VERSION,
      warnings,
      needsReview,
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

/**
 * Extracts structured text from official HTML documents, stripping scripts/styles/nav chrome
 * while preserving headings, lists, paragraphs, and tables.
 */
function extractHtmlContent(buffer: Buffer): ExtractedDocumentContent {
  const rawHtml = buffer.toString('utf8');
  if (!rawHtml.trim()) {
    return {
      pages: [],
      plainText: '',
      pageCount: 0,
      charCount: 0,
      extractorVersion: EXTRACTOR_VERSION,
      warnings: ['HTML source is empty.'],
      needsReview: true,
    };
  }

  const $ = cheerio.load(rawHtml);
  $('script, style, noscript, svg, iframe, template, nav, footer, .navbar, .breadcrumb').remove();

  const root = $('main').length > 0 ? $('main').first() : $('article').length > 0 ? $('article').first() : $('body');
  const lines: string[] = [];

  const blocks = root.find('h1, h2, h3, h4, h5, h6, p, li, blockquote, pre, tr');

  blocks.each((_idx, el) => {
    const $el = $(el);
    const tag = el.tagName?.toLowerCase() ?? '';

    // Skip block elements nested inside table cells or list items that are already formatted by parent
    if (tag === 'p' && $el.closest('li, td, th, blockquote').length > 0) {
      return;
    }

    if (/^h([1-6])$/.test(tag)) {
      const level = Number(tag[1]);
      const headingText = $el.text().replace(/\s+/g, ' ').trim();
      if (headingText) {
        lines.push(`${'#'.repeat(level)} ${headingText}`);
      }
      return;
    }

    if (tag === 'tr') {
      const cells = $el
        .children('th, td')
        .map((_i, cell) => $(cell).text().replace(/\s+/g, ' ').trim())
        .get()
        .filter(Boolean);
      if (cells.length > 0) {
        lines.push(cells.join(' | '));
      }
      return;
    }

    if (tag === 'li') {
      const itemText = $el.text().replace(/\s+/g, ' ').trim();
      if (itemText) {
        lines.push(`- ${itemText}`);
      }
      return;
    }

    if (tag === 'pre') {
      const preText = $el.text().trim();
      if (preText) {
        lines.push(preText);
      }
      return;
    }

    const text = $el.text().replace(/\s+/g, ' ').trim();
    if (text) {
      lines.push(text);
    }
  });

  // Fallback if document has plain body text without standard block tags
  let plainText = normalizeWhitespace(lines.join('\n\n'));
  if (!plainText) {
    plainText = normalizeWhitespace(root.text().replace(/[ \t]+/g, ' '));
  }

  const warnings: string[] = [];
  const nonWhitespaceChars = countNonWhitespace(plainText);
  let needsReview = false;

  if (nonWhitespaceChars < MIN_TOTAL_NON_WHITESPACE_CHARS) {
    needsReview = true;
    warnings.push(
      'Extracted HTML text is empty or suspiciously sparse — page may require JavaScript rendering or manual PDF download.'
    );
  }

  const pages: ExtractedTextPage[] = plainText ? [{ pageNumber: 1, text: plainText }] : [];

  return {
    pages,
    plainText,
    pageCount: pages.length,
    charCount: plainText.length,
    extractorVersion: EXTRACTOR_VERSION,
    warnings,
    needsReview,
  };
}

/**
 * Concrete Phase 2 PDF & HTML text extraction service.
 */
export class DocumentExtractionService implements DocumentParserService {
  public async extract(buffer: Buffer, mimeType: string): Promise<ExtractedDocumentContent> {
    if (mimeType === 'application/pdf') {
      return extractPdfContent(buffer);
    }
    if (mimeType === 'text/html') {
      return extractHtmlContent(buffer);
    }
    throw new AppError(400, 'UNSUPPORTED_MIME_TYPE', `Unsupported document MIME type: ${mimeType}`);
  }
}
