import {
  PresignedUpload,
  StorageProvider,
  StoredObjectInfo,
} from '../../src/modules/storage/storage.provider';

export class FakeStorageProvider extends StorageProvider {
  readonly objects = new Map<string, StoredObjectInfo>();
  readonly bytes = new Map<string, Buffer>();
  readonly failDeleteFor = new Set<string>();
  // Tests call this to pretend the browser finished the upload
  put(key: string, size: number, contentType?: string, content?: Buffer) {
    this.objects.set(key, { size, contentType });
    if (content) this.bytes.set(key, content);
  }

  readRange(key: string, start: number, end: number): Promise<Buffer> {
    const content = this.bytes.get(key);
    return Promise.resolve(
      content ? content.subarray(start, end + 1) : Buffer.alloc(0),
    );
  }

  delete(key: string): Promise<void> {
    if (this.failDeleteFor.has(key)) {
      return Promise.reject(new Error('simulated delete failure'));
    }
    this.objects.delete(key);
    this.bytes.delete(key);
    return Promise.resolve();
  }

  presignUpload(args: {
    key: string;
    contentType: string;
    size: number;
  }): Promise<PresignedUpload> {
    return Promise.resolve({
      url: `http://fake-storage/upload/${args.key}`,
      headers: { 'Content-Type': args.contentType },
      expiresInSeconds: 300,
    });
  }

  presignDownload(args: { key: string }): Promise<string> {
    return Promise.resolve(`http://fake-storage/download/${args.key}`);
  }

  head(key: string): Promise<StoredObjectInfo | null> {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
}
