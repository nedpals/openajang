export const AUTOSAVE_STORAGE_KEY = 'openajang:builder:autosave:v1';

export interface DraftStore {
  load(): string | null;
  save(payload: string): void;
  clear(): void;
}

/** Safe localStorage adapter that tolerates SSR, private mode, and quota failures. */
export class LocalStorageDraftStore implements DraftStore {
  private readonly key: string;
  private readonly getStorage: () => Storage | undefined;

  constructor(
    key: string = AUTOSAVE_STORAGE_KEY,
    getStorage: () => Storage | undefined = () => globalThis.localStorage,
  ) {
    this.key = key;
    this.getStorage = getStorage;
  }

  private storage(): Storage | null {
    try {
      const store = this.getStorage();
      return store ?? null;
    } catch {
      return null;
    }
  }

  load(): string | null {
    try {
      const store = this.storage();
      if (!store) return null;
      return store.getItem(this.key);
    } catch {
      return null;
    }
  }

  save(payload: string): void {
    try {
      const store = this.storage();
      if (!store) return;
      store.setItem(this.key, payload);
    } catch {
      // Ignore quota, security, or disabled storage errors so editing never breaks.
    }
  }

  clear(): void {
    try {
      const store = this.storage();
      if (!store) return;
      store.removeItem(this.key);
    } catch {
      // Ignore storage errors on clear.
    }
  }
}

/** In-memory DraftStore adapter for deterministic unit tests. */
export class InMemoryDraftStore implements DraftStore {
  private payload: string | null;

  constructor(initialPayload: string | null = null) {
    this.payload = initialPayload;
  }

  load(): string | null {
    return this.payload;
  }

  save(payload: string): void {
    this.payload = payload;
  }

  clear(): void {
    this.payload = null;
  }
}
