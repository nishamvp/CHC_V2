export interface PresignedUpload {
  url: string;
  headers: Record<string, string>;
  expiresInSeconds: number;
}

export interface StoredObjectInfo {
  size: number;
  contentType: string | undefined;
}

export abstract class StorageProvider {
  abstract presignUpload(args: {
    key: string;
    contentType: string;
    size: number;
  }): Promise<PresignedUpload>;

  abstract presignDownload(args: {
    key: string;
    filename: string;
    contentType: string;
  }): Promise<string>;

  abstract head(key: string): Promise<StoredObjectInfo | null>;

  abstract delete(key: string): Promise<void>;
  abstract readRange(key: string, start: number, end: number): Promise<Buffer>;
}
