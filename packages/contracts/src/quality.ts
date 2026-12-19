import { z } from 'zod';

export const qualityCriteria = ['accuracy', 'relevance', 'writing', 'usefulness', 'satisfaction'] as const;
export const qualityIssues = ['invented_facts', 'missing_information', 'tone', 'clarity', 'format', 'other'] as const;
export const qualityOutcomes = ['as_is', 'minor_edits', 'major_rewrite', 'unusable'] as const;
const rating = z.number().int().min(1).max(5);
export const qualityEvaluationSchema = z.object({
  schemaVersion: z.literal('1.0'), requestId: z.uuid(),
  proposalVersion: z.number().int().positive(), sourceVersion: z.number().int().positive(),
  ratings: z.object({accuracy: rating, relevance: rating, writing: rating, usefulness: rating, satisfaction: rating}).strict(),
  outcome: z.enum(qualityOutcomes),
  issues: z.array(z.enum(qualityIssues)).max(6).refine(items => new Set(items).size === items.length, 'duplicate_issue'),
  comment: z.string().trim().max(2000),
}).strict();
export type QualityEvaluationInput = z.infer<typeof qualityEvaluationSchema>;
export const qualityReportQuerySchema = z.object({
  since: z.iso.datetime().optional(), until: z.iso.datetime().optional(),
  application: z.string().trim().min(1).max(128).optional(),
  model: z.string().trim().min(1).max(200).optional(),
}).strict().refine(value => !value.since || !value.until || Date.parse(value.since) < Date.parse(value.until), 'invalid_period');
export type QualityReportQuery = z.infer<typeof qualityReportQuerySchema>;
export interface QualityEvaluation {
  id: string; proposalId: string; proposalVersion: number; sourceVersion: number;
  ratings: QualityEvaluationInput['ratings']; outcome: QualityEvaluationInput['outcome'];
  issues: QualityEvaluationInput['issues']; comment: string; createdAt: string;
}
export interface QualityGroup {
  application: string; workflow: string; provider: string; model: string; simulated: boolean;
  responses: number; proposals: number; obsoleteResponses: number;
  averages: Record<typeof qualityCriteria[number], number>;
  outcomes: Record<typeof qualityOutcomes[number], number>;
  issues: Record<typeof qualityIssues[number], number>;
  easyUsePercent: number; averagePreparationMs: number; estimatedCostUsd: number | null;
}
export interface QualityReport {
  since: string; until: string; groups: QualityGroup[];
  responses: number; evaluatedProposals: number; costsAreEstimates: true;
}
