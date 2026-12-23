/** In-memory stand-in for idb-keyval: async like the real one, `update` atomic like the real one. */
export function createIdbFake() {
  const data = new Map<string, unknown>();
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    data,
    async get(key: string) {
      await tick();
      return structuredClone(data.get(key));
    },
    async set(key: string, value: unknown) {
      await tick();
      data.set(key, structuredClone(value));
    },
    async del(key: string) {
      await tick();
      data.delete(key);
    },
    async update(key: string, updater: (old: unknown) => unknown) {
      await tick();
      data.set(key, structuredClone(updater(structuredClone(data.get(key)))));
    },
  };
}
