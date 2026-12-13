// Type declarations for the F3 media preflight (`preflight-media.mjs`).

export type PreflightS3 = {
  send(command: unknown): Promise<unknown>;
};
export type PreflightR2 = {
  getManagedDomain(): Promise<{ domain?: string; enabled?: boolean } | undefined>;
  listCustomDomains(): Promise<
    Array<{ domain: string; enabled: boolean; status?: { ownership?: string; ssl?: string } }>
  >;
};
export type PreflightCheck = {
  id: string;
  title: string;
  status: 'pass' | 'warn' | 'fail' | 'skip';
  evidence: string;
};
export type PreflightLogger = {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
};
export type PreflightResult = {
  ok: boolean;
  checks: PreflightCheck[];
  failed: number;
  warnings: number;
  passed: number;
  skipped: number;
};

export function runPreflight(options?: {
  env?: Record<string, string | undefined>;
  s3?: PreflightS3 | null;
  r2?: PreflightR2 | null;
  fetchImpl?: typeof fetch;
  canaryPng?: Buffer | null;
  logger?: PreflightLogger;
  nextConfigPath?: string;
}): Promise<PreflightResult>;
