import { describe, expect, it } from 'vitest';

import { parseMediaCdnHost } from '../../lib/media-host';

describe('parseMediaCdnHost', () => {
  it('accepts bare hostnames and normalizes the case', () => {
    expect(parseMediaCdnHost('assets.example.com')).toEqual({
      ok: true,
      hostname: 'assets.example.com',
    });
    expect(parseMediaCdnHost('  Pub-Example.r2.dev  ')).toEqual({
      ok: true,
      hostname: 'pub-example.r2.dev',
    });
    expect(parseMediaCdnHost('localhost')).toEqual({ ok: true, hostname: 'localhost' });
  });

  it('reports a missing or empty value without calling it malformed', () => {
    expect(parseMediaCdnHost(undefined)).toEqual({ ok: false, reason: 'missing' });
    expect(parseMediaCdnHost('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseMediaCdnHost('   ')).toEqual({ ok: false, reason: 'empty' });
  });

  it.each([
    ['scheme', 'https://assets.example.com'],
    ['userinfo', 'user@assets.example.com'],
    ['path', 'assets.example.com/cdn'],
    ['query', 'assets.example.com?x=1'],
    ['fragment', 'assets.example.com#x'],
    ['port', 'assets.example.com:8443'],
  ])('rejects %s', (_label, value) => {
    const result = parseMediaCdnHost(value);
    expect(result.ok).toBe(false);
  });

  it.each(['*', '-bad.example.com', 'bad..example.com', 'a'.repeat(300), 'assets example.com'])(
    'rejects an invalid hostname (%p)',
    (value) => {
      expect(parseMediaCdnHost(value)).toEqual({ ok: false, reason: 'invalid' });
    },
  );
});
