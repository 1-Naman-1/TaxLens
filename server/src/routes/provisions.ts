import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import {
  DOCUMENT_TYPES,
  LegalDocument,
  VERIFICATION_STATUSES,
  type LegalDocumentDoc,
} from '../models/LegalDocument.js';
import {
  PROVISION_TYPES,
  Provision,
  toProvisionDTO,
} from '../models/Provision.js';
import {
  ProvisionVersion,
  toProvisionVersionDTO,
} from '../models/ProvisionVersion.js';
import {
  compareProvisionVersions,
  createManualProvisionVersion,
  resolveProvisionVersionForDate,
  updateProvisionVersionMetadata,
} from '../services/versioning/index.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const provisionsRouter = Router();

const nullableStringField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

const nullableUrlField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine(
    (val) => {
      if (val === null) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'URL must be a valid http(s) URL.' }
  );

const nullableDateField = z
  .union([z.string(), z.date(), z.null(), z.undefined()])
  .transform((val, ctx) => {
    if (val === null || val === undefined || val === '') return null;
    const date = val instanceof Date ? val : new Date(val.trim());
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid date format. Use ISO-8601 date (YYYY-MM-DD).',
      });
      return z.NEVER;
    }
    return date;
  });

const stringListField = z
  .union([z.array(z.string()), z.string(), z.undefined()])
  .transform((val) => {
    if (!val) return [];
    if (Array.isArray(val)) {
      return val.map((item) => item.trim()).filter(Boolean);
    }
    return val
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  });

const applicablePeriodsSchema = z
  .object({
    financialYears: stringListField.default([]),
    assessmentYears: stringListField.default([]),
    taxYears: stringListField.default([]),
  })
  .default({ financialYears: [], assessmentYears: [], taxYears: [] });

const amendmentSourceRefSchema = z
  .object({
    amendmentActOrNotification: nullableStringField.optional(),
    officialUrl: nullableUrlField.optional(),
    sourceDocumentId: z
      .union([z.string(), z.null(), z.undefined()])
      .transform((val) => (val && val.trim() ? val.trim() : null))
      .refine((val) => val === null || mongoose.isValidObjectId(val), {
        message: 'amendmentSourceRef.sourceDocumentId must be a valid ObjectId.',
      })
      .optional(),
    effectiveDateNote: nullableStringField.optional(),
  })
  .nullable();

const listProvisionsQuerySchema = z.object({
  actOrRulesName: z.string().trim().max(200).optional(),
  documentType: z.enum(DOCUMENT_TYPES).optional(),
  provisionType: z.enum(PROVISION_TYPES).optional(),
  identifier: z.string().trim().max(100).optional(),
  search: z.string().trim().max(150).optional(),
  documentId: z.string().trim().optional(),
  parentProvisionId: z.string().trim().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
});

const atDateQuerySchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Query parameter "date" must be in YYYY-MM-DD format.')
    .refine((val) => {
      const parsed = new Date(`${val}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === val;
    }, 'Query parameter "date" is not a valid calendar date.'),
});

const createVersionBodySchema = z.object({
  exactText: z.string().min(1, 'exactText is required.'),
  sourceDocumentId: z
    .string()
    .trim()
    .refine((val) => mongoose.isValidObjectId(val), {
      message: 'sourceDocumentId must be a valid ObjectId.',
    }),
  versionIdentifier: nullableStringField.optional(),
  validFrom: nullableDateField.optional(),
  validUntil: nullableDateField.optional(),
  applicablePeriods: applicablePeriodsSchema.optional(),
  amendmentSourceRef: amendmentSourceRefSchema.optional(),
  closePriorVersion: z.boolean().optional().default(false),
  verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
});

const updateVersionBodySchema = z
  .object({
    exactText: z.string().min(1, 'exactText cannot be empty.').optional(),
    versionIdentifier: z.string().trim().min(1).max(120).optional(),
    validFrom: nullableDateField.optional(),
    validUntil: nullableDateField.optional(),
    applicablePeriods: applicablePeriodsSchema.optional(),
    amendmentSourceRef: amendmentSourceRefSchema.optional(),
    verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
    warnings: z.array(z.string().trim().min(1)).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update.',
  });

const compareQuerySchema = z.object({
  v1: z
    .string()
    .trim()
    .refine((val) => mongoose.isValidObjectId(val), {
      message: 'Query parameter "v1" must be a valid ProvisionVersion ObjectId.',
    }),
  v2: z
    .string()
    .trim()
    .refine((val) => mongoose.isValidObjectId(val), {
      message: 'Query parameter "v2" must be a valid ProvisionVersion ObjectId.',
    }),
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertValidObjectId(id: string, code = 'INVALID_PROVISION_ID', label = 'provision'): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, code, `Invalid ${label} identifier.`);
  }
}

function parseZodPayload<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request parameters.', details);
  }
  return parsed.data;
}

function toSourceProvenanceSummary(doc: LegalDocumentDoc | null | undefined) {
  if (!doc) return null;
  return {
    id: doc.id ?? String(doc._id),
    title: doc.title,
    documentType: doc.documentType,
    sourceTier: doc.sourceTier,
    issuingAuthority: doc.issuingAuthority,
    officialUrl: doc.officialUrl ?? null,
    amendmentInfo: doc.amendmentInfo ?? null,
    retrievedAt: doc.retrievedAt,
  };
}

provisionsRouter.use(requireAuth);

/**
 * GET /api/provisions
 * Search and filter parsed provisions with version summary metadata.
 */
provisionsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = parseZodPayload(listProvisionsQuerySchema, req.query);
    const filter: Record<string, unknown> = {};

    if (query.actOrRulesName) {
      filter.actOrRulesName = query.actOrRulesName;
    }
    if (query.documentType) {
      filter.documentType = query.documentType;
    }
    if (query.provisionType) {
      filter.provisionType = query.provisionType;
    }
    if (query.identifier) {
      filter.identifier = new RegExp(escapeRegex(query.identifier), 'i');
    }
    if (query.parentProvisionId) {
      if (query.parentProvisionId === 'null') {
        filter.parentProvisionId = null;
      } else {
        assertValidObjectId(query.parentProvisionId, 'INVALID_PARENT_ID', 'parent provision');
        filter.parentProvisionId = new mongoose.Types.ObjectId(query.parentProvisionId);
      }
    }
    if (query.documentId) {
      assertValidObjectId(query.documentId, 'INVALID_SOURCE_ID', 'legal document');
      const docObjId = new mongoose.Types.ObjectId(query.documentId);
      const versionsForDoc = await ProvisionVersion.find({ sourceDocumentId: docObjId }).select(
        'provisionId'
      );
      const linkedIds = Array.from(
        new Set(versionsForDoc.map((v) => String(v.provisionId)))
      ).map((idStr) => new mongoose.Types.ObjectId(idStr));

      filter.$or = [{ latestDocumentId: docObjId }, { _id: { $in: linkedIds } }];
    }
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), 'i');
      const searchClauses = [
        { identifier: pattern },
        { heading: pattern },
        { provisionKey: pattern },
        { actOrRulesName: pattern },
      ];
      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchClauses }];
        delete filter.$or;
      } else {
        filter.$or = searchClauses;
      }
    }

    const [allMatching, allForFacets] = await Promise.all([
      Provision.find(filter).sort({ sourceTier: 1, actOrRulesName: 1, createdAt: 1 }),
      Provision.find({}).select('actOrRulesName'),
    ]);

    const total = allMatching.length;
    const totalPages = Math.max(1, Math.ceil(total / query.limit));
    const skip = (query.page - 1) * query.limit;
    const pagedDocs = allMatching.slice(skip, skip + query.limit);

    const pagedIds = pagedDocs.map((p) => p._id);
    const versions =
      pagedIds.length > 0
        ? await ProvisionVersion.find({ provisionId: { $in: pagedIds } }).sort({ versionNumber: -1 })
        : [];

    const versionsByProvision = new Map<string, ReturnType<typeof toProvisionVersionDTO>[]>();
    for (const ver of versions) {
      const key = String(ver.provisionId);
      const list = versionsByProvision.get(key) ?? [];
      list.push(toProvisionVersionDTO(ver));
      versionsByProvision.set(key, list);
    }

    const actsOrRules = Array.from(
      new Set(allForFacets.map((p) => p.actOrRulesName).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    res.status(200).json({
      provisions: pagedDocs.map((doc) => {
        const dto = toProvisionDTO(doc);
        const provVersions = versionsByProvision.get(dto.id) ?? [];
        return {
          ...dto,
          versionCount: provVersions.length,
          latestVersion: provVersions[0]
            ? {
                id: provVersions[0].id,
                versionNumber: provVersions[0].versionNumber,
                versionIdentifier: provVersions[0].versionIdentifier,
                validFrom: provVersions[0].validFrom,
                validUntil: provVersions[0].validUntil,
                verificationStatus: provVersions[0].verificationStatus,
                confidence: provVersions[0].parserMetadata.confidence,
              }
            : null,
        };
      }),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages,
      },
      facets: {
        actsOrRules,
      },
    });
  })
);

/**
 * GET /api/provisions/:id
 * Full Provision detail, hierarchy links, related refs, and all ProvisionVersions (newest-to-oldest).
 */
provisionsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const provision = await Provision.findById(id);
    if (!provision) {
      throw new AppError(404, 'PROVISION_NOT_FOUND', 'Provision not found.');
    }

    const [versions, parentProvision, childProvisions] = await Promise.all([
      ProvisionVersion.find({ provisionId: provision._id }).sort({ versionNumber: -1 }),
      provision.parentProvisionId
        ? Provision.findById(provision.parentProvisionId)
        : Promise.resolve(null),
      provision.childProvisionIds && provision.childProvisionIds.length > 0
        ? Provision.find({ _id: { $in: provision.childProvisionIds } })
        : Promise.resolve([]),
    ]);

    const sourceDocIds = Array.from(
      new Set([
        String(provision.latestDocumentId),
        ...versions.map((v) => String(v.sourceDocumentId)),
        ...versions
          .map((v) => v.amendmentSourceRef?.sourceDocumentId)
          .filter((sid): sid is mongoose.Types.ObjectId => Boolean(sid))
          .map((sid) => String(sid)),
      ])
    );

    const sourceDocs =
      sourceDocIds.length > 0
        ? await LegalDocument.find({ _id: { $in: sourceDocIds } }).select('-extractedText')
        : [];
    const sourceDocsById = new Map(
      sourceDocs.map((d) => [d.id ?? String(d._id), toSourceProvenanceSummary(d)])
    );

    res.status(200).json({
      provision: toProvisionDTO(provision),
      parentProvision: parentProvision ? toProvisionDTO(parentProvision) : null,
      childProvisions: childProvisions.map(toProvisionDTO),
      versions: versions.map((v) => {
        const dto = toProvisionVersionDTO(v);
        return {
          ...dto,
          sourceDocument: sourceDocsById.get(dto.sourceDocumentId) ?? null,
        };
      }),
    });
  })
);

/**
 * GET /api/provisions/:id/at-date?date=YYYY-MM-DD
 * Point-in-time historical version resolver. Never guesses when dates are null or ambiguous.
 */
provisionsRouter.get(
  '/:id/at-date',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const { date } = parseZodPayload(atDateQuerySchema, req.query);

    const provision = await Provision.findById(id);
    if (!provision) {
      throw new AppError(404, 'PROVISION_NOT_FOUND', 'Provision not found.');
    }

    const versions = await ProvisionVersion.find({ provisionId: provision._id }).sort({
      versionNumber: 1,
    });

    const resolution = resolveProvisionVersionForDate(
      versions.map(toProvisionVersionDTO),
      date
    );

    let resolvedSourceDocument = null;
    if (resolution.resolvedVersion) {
      const doc = await LegalDocument.findById(resolution.resolvedVersion.sourceDocumentId).select(
        '-extractedText'
      );
      resolvedSourceDocument = toSourceProvenanceSummary(doc);
    }

    res.status(200).json({
      provision: toProvisionDTO(provision),
      resolution,
      resolvedSourceDocument,
    });
  })
);

/**
 * POST /api/provisions/:id/versions
 * Controlled append-only creation of a new historical/amended ProvisionVersion.
 */
provisionsRouter.post(
  '/:id/versions',
  validateBody(createVersionBodySchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const body = req.body as z.infer<typeof createVersionBodySchema>;

    const [provision, sourceDoc] = await Promise.all([
      Provision.findById(id),
      LegalDocument.findById(body.sourceDocumentId).select('-extractedText'),
    ]);

    if (!provision) {
      throw new AppError(404, 'PROVISION_NOT_FOUND', 'Provision not found.');
    }
    if (!sourceDoc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Referenced source LegalDocument not found.');
    }

    const version = await createManualProvisionVersion(provision, sourceDoc, body);
    res.status(201).json({ version });
  })
);

/**
 * PATCH /api/provisions/:id/versions/:versionId
 * Controlled manual correction of extraction typos, validity dates, or verification status.
 */
provisionsRouter.patch(
  '/:id/versions/:versionId',
  validateBody(updateVersionBodySchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    const versionId = String(req.params.versionId ?? '');
    assertValidObjectId(id);
    assertValidObjectId(versionId, 'INVALID_VERSION_ID', 'provision version');

    const version = await ProvisionVersion.findOne({
      _id: versionId,
      provisionId: id,
    });
    if (!version) {
      throw new AppError(404, 'VERSION_NOT_FOUND', 'Provision version not found.');
    }

    const body = req.body as z.infer<typeof updateVersionBodySchema>;
    const updated = await updateProvisionVersionMetadata(version, body);
    res.status(200).json({ version: updated });
  })
);

/**
 * GET /api/provisions/:id/compare?v1=<versionId1>&v2=<versionId2>
 * Computes structured word/line diff between two ProvisionVersion records with provenance and caveats.
 */
provisionsRouter.get(
  '/:id/compare',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const { v1: v1Id, v2: v2Id } = parseZodPayload(compareQuerySchema, req.query);

    const provision = await Provision.findById(id);
    if (!provision) {
      throw new AppError(404, 'PROVISION_NOT_FOUND', 'Provision not found.');
    }

    const [v1Doc, v2Doc] = await Promise.all([
      ProvisionVersion.findOne({ _id: v1Id, provisionId: provision._id }),
      ProvisionVersion.findOne({ _id: v2Id, provisionId: provision._id }),
    ]);

    if (!v1Doc || !v2Doc) {
      throw new AppError(
        404,
        'VERSION_NOT_FOUND',
        'One or both requested ProvisionVersion records were not found for this provision.'
      );
    }

    const sourceDocIds = Array.from(
      new Set([String(v1Doc.sourceDocumentId), String(v2Doc.sourceDocumentId)])
    );
    const sourceDocs = await LegalDocument.find({ _id: { $in: sourceDocIds } }).select(
      '-extractedText'
    );
    const docsById = new Map(
      sourceDocs.map((d) => [d.id ?? String(d._id), toSourceProvenanceSummary(d)])
    );

    const v1Dto = toProvisionVersionDTO(v1Doc);
    const v2Dto = toProvisionVersionDTO(v2Doc);

    const comparison = compareProvisionVersions({
      provision: toProvisionDTO(provision),
      v1: v1Dto,
      v2: v2Dto,
      v1SourceDoc: docsById.get(v1Dto.sourceDocumentId) ?? null,
      v2SourceDoc: docsById.get(v2Dto.sourceDocumentId) ?? null,
    });

    res.status(200).json({ comparison });
  })
);
