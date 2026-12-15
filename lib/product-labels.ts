// DD-CAT-02: Spanish labels for the controlled skin/usage vocabularies.
//
// Client-safe (no server-only import) so the admin form and the storefront PDP
// share exactly the same copy. The values themselves live in `admin-api.ts`.

import type { SkinTypeValue, UsageTypeValue } from './admin-api';

export const SKIN_TYPE_LABELS: Readonly<Record<SkinTypeValue, string>> = {
  NORMAL: 'Normal',
  DRY: 'Seca',
  OILY: 'Grasa',
  MIXED: 'Mixta',
  SENSITIVE: 'Sensible',
  MATURE: 'Madura',
};

export const USAGE_TYPE_LABELS: Readonly<Record<UsageTypeValue, string>> = {
  DAILY: 'Diario',
  NIGHTLY: 'Nocturno',
  WEEKLY: 'Semanal',
  AS_NEEDED: 'Cuando sea necesario',
};
