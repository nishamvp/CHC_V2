import {
  PresignedUpload,
  StorageProvider,
  StoredObjectInfo,
} from '../../src/modules/storage/storage.provider';

export class FakeStorageProvider extends StorageProvider {
  readonly objects = new Map<string, StoredObjectInfo>();

  // Tests call this to pretend the browser finished the upload
  put(key: string, size: number, contentType?: string) {
    this.objects.set(key, { size, contentType });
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

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }
}
