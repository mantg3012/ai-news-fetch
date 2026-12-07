import { describe, expect, it } from 'vitest';
import type { RawItem } from '../src/collectors/types';
import type { KeywordsConfig } from '../src/config';
import { canonicalizeUrl, normalizeItem } from '../src/pipeline/normalize';

const BASE_KEYWORDS: KeywordsConfig = {
  include: ['policy', 'deadline', 'targetSdk', 'privacy manifest'],
  exclude: ['job', 'hiring'],
};

function makeRawItem(overrides: Partial<RawItem> = {}): RawItem {
  return {
    sourceId: 'play_policy_deadlines',
    url: 'https://support.google.com/googleplay/android-developer/table/12921780/?hl=en#row-1',
    title: '  Android   Policy   Update  ',
    body: 'Apps must meet the new targetSdk deadline by August 31.',
    ...overrides,
  };
}

describe('canonicalizeUrl', () => {
  it('strips utm_*, hl, authuser, visit_id, and rd query params while preserving other params', () => {
    const raw =
      'https://support.google.com/googleplay/answer/123?utm_source=email&utm_medium=cpc&UTM_CAMPAIGN=fall&hl=en&authuser=0&visit_id=638123&rd=1&id=42&tab=overview';
    expect(canonicalizeUrl(raw)).toBe(
      'https://support.google.com/googleplay/answer/123?id=42&tab=overview',
    );
  });

  it('strips trailing slash on non-root paths and preserves root slash', () => {
    expect(canonicalizeUrl('https://developer.apple.com/app-store/review/guidelines/')).toBe(
      'https://developer.apple.com/app-store/review/guidelines',
    );
    expect(canonicalizeUrl('https://developer.apple.com/')).toBe('https://developer.apple.com/');
    expect(canonicalizeUrl('https://developer.apple.com/?hl=en&rd=1')).toBe(
      'https://developer.apple.com/',
    );
  });

  it('preserves #anchor fragments after stripping tracking params and trailing slash', () => {
    expect(
      canonicalizeUrl(
        'https://support.google.com/googleplay/android-developer/table/12921780/?hl=en&visit_id=abc#section-billing',
      ),
    ).toBe(
      'https://support.google.com/googleplay/android-developer/table/12921780#section-billing',
    );
  });
});

describe('normalizeItem', () => {
  it('produces a stable lowercase sha256 contentHash invariant to whitespace and tracking params', async () => {
    const fixedNow = new Date('2026-12-07T12:00:00.000Z');
    const a = await normalizeItem(
      makeRawItem({
        url: 'https://support.google.com/googleplay/table/12921780/?utm_source=x&hl=vi#sec-1',
        body: '  Target   API\n\tdeadline   extended  ',
      }),
      BASE_KEYWORDS,
      fixedNow,
    );
    const b = await normalizeItem(
      makeRawItem({
        url: 'https://support.google.com/googleplay/table/12921780?authuser=1&rd=2#sec-1',
        body: 'Target API deadline extended',
      }),
      BASE_KEYWORDS,
      fixedNow,
    );
    const differentBody = await normalizeItem(
      makeRawItem({
        url: 'https://support.google.com/googleplay/table/12921780#sec-1',
        body: 'Target API deadline changed',
      }),
      BASE_KEYWORDS,
      fixedNow,
    );

    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(differentBody).not.toBeNull();
    expect(a?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a?.contentHash).toBe(b?.contentHash);
    expect(a?.contentHash).not.toBe(differentBody?.contentHash);
    expect(a?.canonicalUrl).toBe('https://support.google.com/googleplay/table/12921780#sec-1');
    expect(a?.title).toBe('Android Policy Update');
    expect(a?.body).toBe('Target API deadline extended');
    expect(a?.fetchedAt).toBe('2026-12-07T12:00:00.000Z');
  });

  it('matches keywordHits case-insensitively in config order and deduplicates them', async () => {
    const keywords: KeywordsConfig = {
      include: ['policy', 'deadline', 'targetSdk', 'deadline', 'POLICY', 'privacy manifest'],
      exclude: ['job'],
    };
    const result = await normalizeItem(
      makeRawItem({
        title: 'PRIVACY MANIFEST and TARGETSDK reminder',
        body: 'Read the deadline details in the Policy center before the DEADLINE.',
      }),
      keywords,
      new Date('2026-12-07T00:00:00.000Z'),
    );

    expect(result).not.toBeNull();
    expect(result?.keywordHits).toEqual(['policy', 'deadline', 'targetSdk', 'privacy manifest']);
  });

  it('returns null when an exclude keyword matches and keywordHits is empty', async () => {
    const result = await normalizeItem(
      makeRawItem({
        title: 'We are HIRING mobile engineers',
        body: 'Join our team to build awesome apps.',
      }),
      BASE_KEYWORDS,
    );

    expect(result).toBeNull();
  });

  it('keeps the item when both exclude and include keywords match', async () => {
    const result = await normalizeItem(
      makeRawItem({
        title: 'Job posting for Play Policy specialist',
        body: 'Review upcoming deadline compliance.',
      }),
      BASE_KEYWORDS,
    );

    expect(result).not.toBeNull();
    expect(result?.keywordHits).toEqual(['policy', 'deadline']);
  });

  it('truncates body longer than 8000 characters to exact length 8000 ending with ellipsis', async () => {
    const longBody = 'a'.repeat(8500);
    const result = await normalizeItem(
      makeRawItem({
        title: null,
        body: `   ${longBody}   `,
      }),
      BASE_KEYWORDS,
    );

    expect(result).not.toBeNull();
    expect(result?.title).toBeNull();
    expect(result?.body).toHaveLength(8000);
    expect(result?.body.endsWith('\u2026')).toBe(true);
    expect(result?.body.slice(0, 7999)).toBe('a'.repeat(7999));

    const exactBody = 'b'.repeat(8000);
    const exactResult = await normalizeItem(makeRawItem({ body: exactBody }), BASE_KEYWORDS);
    expect(exactResult?.body).toHaveLength(8000);
    expect(exactResult?.body.endsWith('\u2026')).toBe(false);
  });

  it('sets fetchedAt from provided Date and preserves optional RawItem fields', async () => {
    const now = new Date('2026-12-07T08:30:00.000Z');
    const result = await normalizeItem(
      makeRawItem({
        diffBefore: 'Old policy text',
        author: 'Play Team',
        publishedAt: '2026-12-06T00:00:00.000Z',
      }),
      BASE_KEYWORDS,
      now,
    );

    expect(result).not.toBeNull();
    expect(result?.fetchedAt).toBe('2026-12-07T08:30:00.000Z');
    expect(result?.diffBefore).toBe('Old policy text');
    expect(result?.author).toBe('Play Team');
    expect(result?.publishedAt).toBe('2026-12-06T00:00:00.000Z');
  });
});
