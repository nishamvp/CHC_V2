import { isAllowedAttachmentType } from '@repo/shared';
import {
  buildStorageKey,
  matchesSignature,
  sanitizeFilename,
} from './attachment-utils';

describe('attachment utils', () => {
  it('builds unique org and request scoped keys', () => {
    const a = buildStorageKey('o1', 'r1');
    const b = buildStorageKey('o1', 'r1');
    expect(a).toMatch(/^org\/o1\/requests\/r1\/[0-9a-f-]{36}$/);
    expect(a).not.toBe(b);
  });

  it('sanitizes filenames', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('a"b<c>.pdf')).toBe('abc.pdf');
    expect(sanitizeFilename('   ')).toBe('file');
    expect(sanitizeFilename('x'.repeat(500)).length).toBe(200);
  });

  it('checks mime against the extension', () => {
    expect(isAllowedAttachmentType('application/pdf', 'a.PDF')).toBe(true);
    expect(isAllowedAttachmentType('application/pdf', 'a.exe')).toBe(false);
    expect(isAllowedAttachmentType('image/svg+xml', 'a.svg')).toBe(false);
    expect(isAllowedAttachmentType('constructor', 'a.pdf')).toBe(false);
  });
  it('checks file signatures', () => {
    const pdf = Buffer.from('%PDF-1.7 rest');
    const exe = Buffer.from('MZ\x90\x00 not a pdf');
    const webp = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.alloc(4),
      Buffer.from('WEBP'),
    ]);
    expect(matchesSignature('application/pdf', pdf)).toBe(true);
    expect(matchesSignature('application/pdf', exe)).toBe(false);
    expect(matchesSignature('image/webp', webp)).toBe(true);
    expect(matchesSignature('image/png', pdf)).toBe(false);
    expect(matchesSignature('image/svg+xml', pdf)).toBe(false);
  });
});
