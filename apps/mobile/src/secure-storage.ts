/** Small chunks stay below SecureStore's historical per-value limits. No session
 * is written to AsyncStorage or logs. The adapter accepts native SecureStore. */
export interface NativeStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}
type Manifest = { generation: string; count: number };

export function createSessionStorage(store: NativeStore) {
  const queues = new Map<string, Promise<unknown>>();
  function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
    const result = (queues.get(key) ?? Promise.resolve()).then(work, work);
    queues.set(
      key,
      result.catch(() => {}),
    );
    return result;
  }
  const base = (key: string) => `amf.${key.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  async function readManifest(key: string): Promise<Manifest | null> {
    const value = await store.getItemAsync(key);
    if (!value) return null;
    try {
      const data = JSON.parse(value) as Manifest;
      return typeof data.generation === 'string' &&
        /^[a-z0-9-]+$/.test(data.generation) &&
        Number.isInteger(data.count) &&
        data.count > 0 &&
        data.count <= 128
        ? data
        : null;
    } catch {
      return null;
    }
  }
  async function removeChunks(key: string, manifest: Manifest | null) {
    if (!manifest) return;
    for (let i = 0; i < manifest.count; i++)
      await store.deleteItemAsync(`${key}.${manifest.generation}.${i}`);
  }
  return {
    getItem(key: string): Promise<string | null> {
      return serial(key, async () => {
        const prefix = base(key),
          manifest = await readManifest(prefix);
        if (!manifest) return null;
        let result = '';
        for (let i = 0; i < manifest.count; i++) {
          const part = await store.getItemAsync(`${prefix}.${manifest.generation}.${i}`);
          if (part === null) return null;
          result += part;
        }
        return result;
      });
    },
    setItem(key: string, value: string): Promise<void> {
      return serial(key, async () => {
        if (value.length > 51200)
          throw new Error('The sign-in session is too large to store securely.');
        const prefix = base(key),
          previous = await readManifest(prefix);
        // Unicode mode keeps surrogate pairs together across the native bridge.
        const parts = value.match(/[\s\S]{1,400}/gu) ?? [''];
        const manifest = {
          generation: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
          count: parts.length,
        };
        try {
          for (let i = 0; i < parts.length; i++)
            await store.setItemAsync(`${prefix}.${manifest.generation}.${i}`, parts[i]);
          await store.setItemAsync(prefix, JSON.stringify(manifest));
        } catch (error) {
          await removeChunks(prefix, manifest).catch(() => {});
          throw error;
        }
        await removeChunks(prefix, previous);
      });
    },
    removeItem(key: string): Promise<void> {
      return serial(key, async () => {
        const prefix = base(key),
          manifest = await readManifest(prefix);
        await store.deleteItemAsync(prefix);
        await removeChunks(prefix, manifest);
      });
    },
  };
}
