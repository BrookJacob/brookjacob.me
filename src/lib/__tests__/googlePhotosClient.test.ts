import { afterEach, describe, expect, it } from 'vitest';
import {
  buildPickerDownloadSuffix,
  clearCachedGooglePhotosToken,
  getCachedGooglePhotosToken,
  parseDurationToMs,
  sanitizePhotosFileName,
  setCachedGooglePhotosToken,
} from '../googlePhotosClient';

describe('googlePhotosClient pure helpers', () => {
  afterEach(() => {
    clearCachedGooglePhotosToken();
  });

  describe('parseDurationToMs', () => {
    it('parses Protobuf duration strings and clamps bounds', () => {
      expect(parseDurationToMs('5s', 3000)).toBe(5000);
      expect(parseDurationToMs('2.5s', 3000)).toBe(2500);
      expect(parseDurationToMs('0.2s', 3000)).toBe(2000); // clamped to min
      expect(parseDurationToMs('90s', 3000)).toBe(15000); // clamped to max
    });

    it('falls back safely on invalid or missing durations', () => {
      expect(parseDurationToMs(undefined, 3000)).toBe(3000);
      expect(parseDurationToMs('', 3000)).toBe(3000);
      expect(parseDurationToMs('invalid', 3000)).toBe(3000);
    });
  });

  describe('buildPickerDownloadSuffix', () => {
    it('returns =d when no maxDim is specified', () => {
      expect(buildPickerDownloadSuffix()).toBe('=d');
      expect(buildPickerDownloadSuffix(0)).toBe('=d');
      expect(buildPickerDownloadSuffix(-100)).toBe('=d');
    });

    it('returns bounded =wN-hN suffix when maxDim is provided', () => {
      expect(buildPickerDownloadSuffix(4096)).toBe('=w4096-h4096');
      expect(buildPickerDownloadSuffix(100)).toBe('=w256-h256');
      expect(buildPickerDownloadSuffix(99999)).toBe('=w16384-h16384');
    });
  });

  describe('sanitizePhotosFileName', () => {
    it('strips illegal characters and preserves valid image extensions', () => {
      expect(sanitizePhotosFileName('my/proof:pass1.png')).toBe('my-proof-pass1.png');
      expect(sanitizePhotosFileName('scan\r\nheader.jpg')).toBe('scan-header.jpg');
      expect(sanitizePhotosFileName('linocut-study')).toBe('linocut-study.png');
    });

    it('falls back when empty or undefined', () => {
      expect(sanitizePhotosFileName(undefined, 'fallback.png')).toBe('fallback.png');
      expect(sanitizePhotosFileName('   ', 'fallback.png')).toBe('fallback.png');
    });
  });

  describe('in-memory token cache lifecycle', () => {
    it('stores, reads, expires, and clears tokens', () => {
      const t0 = 1_700_000_000_000;
      const sampleToken = 'ya29.a0AfH6SMC_example_google_access_token';
      expect(getCachedGooglePhotosToken(t0)).toBeNull();

      setCachedGooglePhotosToken(sampleToken, 120_000, t0);
      expect(getCachedGooglePhotosToken(t0 + 30_000)).toBe(sampleToken);
      expect(getCachedGooglePhotosToken(t0 + 120_001)).toBeNull();

      setCachedGooglePhotosToken(sampleToken, 120_000, t0);
      clearCachedGooglePhotosToken();
      expect(getCachedGooglePhotosToken(t0 + 1000)).toBeNull();
    });
  });
});
