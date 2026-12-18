import { randomUUID } from 'node:crypto';
import { S3StorageProvider } from '../src/modules/storage/s3-storage.provider';

const live = process.env.RUN_STORAGE_LIVE ? describe : describe.skip;

live('storage live (SeaweedFS)', () => {
  let storage: S3StorageProvider;
  const key = `test/${randomUUID()}`;
  const body = Buffer.from('hello-chc');

  beforeAll(() => {
    storage = new S3StorageProvider();
  });

  afterAll(async () => {
    await storage.delete(key);
  });

  it('uploads with a signed URL, confirms, and downloads as attachment', async () => {
    const up = await storage.presignUpload({
      key,
      contentType: 'text/plain',
      size: body.length,
    });
    const put = await fetch(up.url, {
      method: 'PUT',
      headers: up.headers,
      body,
    });
    expect(put.ok).toBe(true);

    const info = await storage.head(key);
    expect(info?.size).toBe(body.length);
    expect((await storage.readRange(key, 0, 4)).toString()).toBe('hello');

    const url = await storage.presignDownload({
      key,
      filename: 'a"b.txt',
      contentType: 'text/plain',
    });
    const get = await fetch(url);
    expect(await get.text()).toBe('hello-chc');
    expect(get.headers.get('content-disposition')).toMatch(/^attachment/);
  });

  it('wrong size is blocked or detected by head', async () => {
    const k2 = `test/${randomUUID()}`;
    const up = await storage.presignUpload({
      key: k2,
      contentType: 'text/plain',
      size: 5,
    });
    const res = await fetch(up.url, {
      method: 'PUT',
      headers: up.headers,
      body: Buffer.alloc(10),
    });
    if (res.ok) {
      expect((await storage.head(k2))?.size).not.toBe(5);
    }
    await storage.delete(k2);
  });

  it('head returns null for a missing object', async () => {
    expect(await storage.head(`test/${randomUUID()}`)).toBeNull();
  });
});
