import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  verifyOwnerIdentity,
  isOriginAllowed,
  validateGoogleMediaUrl,
  validatePickerSessionId,
  sanitizeHeaderFilename,
  sanitizeAlbumTitle,
  DEFAULT_ALBUM_TITLE,
} = require('../../../functions/googlePhotos.js');

describe('functions/googlePhotos server security & validators', () => {
  describe('verifyOwnerIdentity', () => {
    it('rejects requests without App Check', () => {
      const res = verifyOwnerIdentity({
        authToken: { email: 'owner@example.com', email_verified: true },
        appCheckPresent: false,
        ownerEmail: 'owner@example.com',
      });
      expect(res.ok).toBe(false);
      expect(res.code).toBe('failed-precondition');
    });

    it('rejects when GOOGLE_PHOTOS_OWNER_EMAIL is missing', () => {
      const res = verifyOwnerIdentity({
        authToken: { email: 'owner@example.com', email_verified: true },
        appCheckPresent: true,
        ownerEmail: '',
      });
      expect(res.ok).toBe(false);
      expect(res.status).toBe(503);
    });

    it('rejects anonymous or unauthenticated callers', () => {
      const res = verifyOwnerIdentity({
        authToken: null,
        appCheckPresent: true,
        ownerEmail: 'owner@example.com',
      });
      expect(res.ok).toBe(false);
      expect(res.code).toBe('unauthenticated');
    });

    it('rejects unverified emails and non-owner emails', () => {
      expect(
        verifyOwnerIdentity({
          authToken: { email: 'owner@example.com', email_verified: false },
          appCheckPresent: true,
          ownerEmail: 'owner@example.com',
        }).ok
      ).toBe(false);

      const other = verifyOwnerIdentity({
        authToken: { email: 'stranger@gmail.com', email_verified: true },
        appCheckPresent: true,
        ownerEmail: 'owner@example.com',
      });
      expect(other.ok).toBe(false);
      expect(other.code).toBe('permission-denied');
      expect(other.status).toBe(403);
    });

    it('accepts verified owner email case-insensitively', () => {
      const res = verifyOwnerIdentity({
        authToken: { email: 'Owner@Example.com ', email_verified: true },
        appCheckPresent: true,
        ownerEmail: 'owner@example.com',
      });
      expect(res).toEqual({ ok: true, email: 'owner@example.com' });
    });
  });

  describe('validateGoogleMediaUrl (SSRF allowlist)', () => {
    it('accepts legitimate googleusercontent.com baseUrls and appends canonical sizing suffix', () => {
      const clean = validateGoogleMediaUrl(
        'https://lh3.googleusercontent.com/lr/AFBm1_sample_media_id_12345',
        '=w4096-h4096'
      );
      expect(clean).toBe(
        'https://lh3.googleusercontent.com/lr/AFBm1_sample_media_id_12345=w4096-h4096'
      );

      const raw = validateGoogleMediaUrl(
        'https://lh3.googleusercontent.com/lr/AFBm1_sample_media_id_12345=w200-h200',
        '=d'
      );
      expect(raw).toBe('https://lh3.googleusercontent.com/lr/AFBm1_sample_media_id_12345=d');
    });

    it('blocks non-HTTPS, metadata IPs, lookalike domains, embedded credentials, and bad suffixes', () => {
      const badUrls = [
        'http://lh3.googleusercontent.com/lr/abc',
        'https://evil.com/lr/abc',
        'https://googleusercontent.com.evil.com/lr/abc',
        'https://169.254.169.254/latest/meta-data/',
        'https://user:pass@lh3.googleusercontent.com/lr/abc',
        'https://lh3.googleusercontent.com:8443/lr/abc',
        'https://lh3.googleusercontent.com/',
      ];
      for (const bad of badUrls) {
        expect(() => validateGoogleMediaUrl(bad, '=d')).toThrow();
      }
      expect(() =>
        validateGoogleMediaUrl('https://lh3.googleusercontent.com/lr/abc', '=evil?x=1')
      ).toThrow();
    });
  });

  describe('isOriginAllowed & metadata sanitizers', () => {
    const origins = ['https://brookjacob.studio', /https:\/\/.*\.brookjacob\.studio$/, /http:\/\/localhost:\d+$/];

    it('matches exact and regex origins safely', () => {
      expect(isOriginAllowed('https://developer.brookjacob.studio', origins)).toBe(true);
      expect(isOriginAllowed('http://localhost:4323', origins)).toBe(true);
      expect(isOriginAllowed('https://evil.example.com', origins)).toBe(false);
      expect(isOriginAllowed(undefined, origins)).toBe(false);
    });

    it('validates picker session IDs and sanitizes filenames and album titles', () => {
      expect(validatePickerSessionId('abc_123-XYZ.9')).toBe('abc_123-XYZ.9');
      expect(() => validatePickerSessionId('../etc/passwd')).toThrow();
      expect(() => validatePickerSessionId('a')).toThrow();

      expect(sanitizeHeaderFilename('proof\r\n/01')).toBe('proof-01.png');
      expect(sanitizeAlbumTitle('')).toBe(DEFAULT_ALBUM_TITLE);
      expect(sanitizeAlbumTitle('  Linocut Proofs\n2026  ')).toBe('Linocut Proofs 2026');
    });
  });
});
