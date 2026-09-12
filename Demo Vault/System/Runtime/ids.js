"use strict";

/**
 * Identity helpers. Persistent record IDs are UUID strings issued once at
 * creation; short IDs are derived prefixes used in filenames only.
 */

/** @returns {string} RFC 4122 version 4 UUID */
function uuid() {
  const cryptoObj =
    typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return (
    hex.slice(0, 8) +
    "-" +
    hex.slice(8, 12) +
    "-" +
    hex.slice(12, 16) +
    "-" +
    hex.slice(16, 20) +
    "-" +
    hex.slice(20)
  );
}

/**
 * @param {string} id UUID
 * @param {number} [length]
 * @returns {string} lowercase hex prefix used in filenames
 */
function shortId(id, length = 8) {
  return String(id).replace(/-/g, "").slice(0, length).toLowerCase();
}

module.exports = { uuid, shortId };
