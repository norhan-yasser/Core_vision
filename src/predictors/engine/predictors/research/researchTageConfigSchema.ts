import type { ConfigFieldSchema } from '../../core/types/PredictorConfig.js';

export interface ResearchTageConfigDefaults {
  readonly baseTableSize: number;
  readonly taggedTableSize: number;
  readonly historyBits?: number;
  readonly tagBits: number;
}

/** Shared validated configuration surface for the standalone CBP/ISCA teaching models. */
export function createResearchTageConfigSchema(defaults: ResearchTageConfigDefaults): readonly ConfigFieldSchema[] {
  return [
    {
      key: 'baseTableSize',
      label: 'Base-table entries',
      description: 'Power-of-two entries in the PC-indexed base table.',
      type: 'number',
      defaultValue: defaults.baseTableSize,
      minimum: 256,
      maximum: 65536,
      integer: true,
    },
    {
      key: 'taggedTableSize',
      label: 'Entries per tagged bank',
      description: 'Power-of-two entries in each geometric-history tagged bank.',
      type: 'number',
      defaultValue: defaults.taggedTableSize,
      minimum: 64,
      maximum: 8192,
      integer: true,
    },
    {
      key: 'historyBits',
      label: 'Maximum global-history bits',
      description: 'Direction-history capacity; each design uses its own fixed history-length profile within this limit.',
      type: 'number',
      defaultValue: defaults.historyBits ?? 128,
      minimum: 4,
      maximum: 4096,
      integer: true,
    },
    {
      key: 'tagBits',
      label: 'Partial tag bits',
      description: 'Width of the partial tags used by the shared tagged-history substrate.',
      type: 'number',
      defaultValue: defaults.tagBits,
      minimum: 6,
      maximum: 16,
      integer: true,
    },
  ];
}
