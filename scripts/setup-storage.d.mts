export interface BucketSetupClient {
  storage: {
    listBuckets(): PromiseLike<{
      data: { name: string; public: boolean }[] | null;
      error: unknown;
    }>;
    createBucket(
      name: string,
      options: { public: boolean },
    ): PromiseLike<{ error: unknown }>;
    updateBucket(
      name: string,
      options: { public: boolean },
    ): PromiseLike<{ error: unknown }>;
  };
}

export class StorageSetupError extends Error {}

export function setupStorage(options?: {
  argv?: readonly string[];
  environment?: {
    NODE_ENV?: string;
    STORAGE_URL?: string;
    STORAGE_KEY?: string;
    MOCK_MODE?: string;
  };
  createStorageClient?: (
    url: string,
    key: string,
  ) => PromiseLike<BucketSetupClient>;
  log?: (line: string) => void;
}): Promise<void>;
