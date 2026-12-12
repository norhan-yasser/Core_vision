/**
 * Predictor Metadata Types.
 *
 * Defines predictor identity, family, implementation status, configuration schema and documented capabilities.
 */
import type { ConfigFieldSchema, PredictorConfig } from './PredictorConfig.js';
import type { PredictorInputFeature } from './PredictorInput.js';

/** High-level family used to group predictors in the catalog. */
export type PredictorFamily = 'static' | 'dynamic' | 'neural' | 'tage';
/** Indicates implementation fidelity and validation scope, not availability alone. */
export type ImplementationStatus = 'complete' | 'educational' | 'approximate' | 'experimental' | 'planned';

/** Evidence level claimed for correspondence with a named publication. */
export type ResearchFidelity =
  | 'unverified'
  | 'not-a-paper-reproduction'
  | 'paper-algorithm-faithful'
  | 'paper-configuration-faithful'
  | 'reference-equivalent'
  | 'microarchitecture-faithful'
  | 'planned';

/** Provenance and outcome of a source-level or paper-level research comparison. */
export type ResearchEvidenceSourceKind =
  | 'author-implementation'
  | 'independent-implementation'
  | 'published-paper'
  | 'official-proceedings'
  | 'project-defined';

/** A result is intentionally distinct from implementationStatus and researchFidelity. */
export type ResearchEvidenceResult =
  | 'matches'
  | 'algorithm-level-match'
  | 'partial-match'
  | 'diverges'
  | 'not-compared'
  | 'not-applicable';

export interface ResearchEvidence {
  readonly sourceKind: ResearchEvidenceSourceKind;
  readonly result: ResearchEvidenceResult;
  readonly url?: string;
  readonly revision?: string;
  readonly details: string;
}

/** Bibliographic identity of the precise publication/revision being implemented. */
export interface PredictorPaperReference {
  readonly title: string;
  readonly authors: readonly string[];
  readonly venue: string;
  readonly year: number;
  readonly doi?: string;
  readonly url: string;
  readonly artifactUrl?: string;
  readonly version?: string;
}

/**
 * Algorithm metadata owned by each predictor module and aggregated by the catalog for UI display, validation and factory creation.
 */
export interface PredictorMetadata {
  readonly id: string;
  readonly displayName: string;
  readonly family: PredictorFamily;
  readonly description: string;
  readonly implementationStatus: ImplementationStatus;
  readonly enabled: boolean;
  readonly defaultConfig: PredictorConfig;
  readonly configSchema: readonly ConfigFieldSchema[];
  readonly capabilities: readonly string[];
  readonly requiredStaticMetadata: readonly string[];
  readonly limitations: readonly string[];
  readonly paperReference?: string;
  /** Signals that must be supplied for the selected published configuration. */
  readonly requiredInputs?: readonly PredictorInputFeature[];
  /** Extra signals that improve fidelity but are not required for a usable fallback. */
  readonly optionalInputs?: readonly PredictorInputFeature[];
  /** Explicit evidence level; absence means the old status is not a paper-fidelity claim. */
  readonly researchFidelity?: ResearchFidelity;
  /** Source-level comparison notes supporting the researchFidelity value. */
  readonly researchEvidence?: readonly ResearchEvidence[];
  /** Structured citation for an exact named publication/revision. */
  readonly paper?: PredictorPaperReference;
}