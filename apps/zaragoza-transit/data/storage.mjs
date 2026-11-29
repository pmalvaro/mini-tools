const prefix = 'zaragoza-transit:';
const version = 1;

export function createStorage({ getStorage = () => globalThis.localStorage } = {}) {
  const pending = new Map();

  function read(key, validate) {
    key = prefix + key;
    let raw;
    let storageError = pending.get(key)?.error ?? null;
    try {
      raw = pending.has(key) ? pending.get(key).raw : getStorage().getItem(key);
    } catch (error) {
      return { value: null, storageError: { kind: 'read', cause: error } };
    }
    if (raw === null) return { value: null, storageError };

    try {
      const entry = JSON.parse(raw);
      if (entry?.version === version && validate(entry.value)) return { value: entry.value, storageError };
      throw new Error('Invalid or unsupported stored entry.');
    } catch (error) {
      return { value: null, storageError: { kind: 'invalid-data', cause: error } };
    }
  }

  function write(key, value, validate) {
    key = prefix + key;
    if (!validate(value)) throw new TypeError('Invalid value for transit storage.');
    const raw = JSON.stringify({ version, value });
    try {
      getStorage().setItem(key, raw);
      pending.delete(key);
      return null;
    } catch (cause) {
      const error = { kind: 'write', cause };
      pending.set(key, { raw, error });
      return error;
    }
  }

  function remove(key) {
    key = prefix + key;
    try {
      getStorage().removeItem(key);
      pending.delete(key);
      return null;
    } catch (cause) {
      const error = { kind: 'remove', cause };
      pending.set(key, { raw: null, error });
      return error;
    }
  }

  return { read, write, remove };
}
