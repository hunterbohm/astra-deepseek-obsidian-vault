"use strict";

/**
 * Per-key promise serializer: operations that touch the same record or
 * period run one at a time, in submission order.
 * @returns {{ run: <T>(key: string, fn: () => Promise<T>) => Promise<T> }}
 */
function createSerializer() {
  /** @type {Map<string, Promise<unknown>>} */
  const chains = new Map();
  return {
    run(key, fn) {
      const previous = chains.get(key) || Promise.resolve();
      const next = previous.then(
        () => fn(),
        () => fn()
      );
      chains.set(
        key,
        next.catch(() => undefined)
      );
      return next;
    },
  };
}

module.exports = { createSerializer };
