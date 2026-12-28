/**
 * VAULT Client-Side Encrypted Message Engine (VAULT-MESSAGE-V1)
 *
 * Pure Web Crypto API implementation — runs 100% locally in the browser.
 * Plaintext messages and passphrases are never transmitted to the backend,
 * never logged, and never persisted to localStorage, sessionStorage, or Firestore.
 *
 * Format:
 *   VAULT-MESSAGE-V1
 *   <base64url-encoded JSON envelope, wrapped at 64 chars/line for WhatsApp>
 *
 * Envelope JSON fields:
 *   v    : format version (1)
 *   alg  : encryption algorithm identifier ("AES-256-GCM")
 *   kdf  : key derivation identifier ("PBKDF2-SHA256")
 *   iter : PBKDF2 iteration count (default 600,000)
 *   salt : 16-byte random salt (base64url)
 *   iv   : 12-byte random 96-bit IV (base64url)
 *   ct   : ciphertext + 16-byte GCM authentication tag (base64url)
 *
 * Additional Authenticated Data (AAD) cryptographically binds the format
 * version, algorithm identifiers, iteration count, and salt to the GCM tag.
 */

export const VAULT_MESSAGE_HEADER = "VAULT-MESSAGE-V1";
export const VAULT_MESSAGE_VERSION = 1;
export const VAULT_MESSAGE_ALG = "AES-256-GCM";
export const VAULT_MESSAGE_KDF = "PBKDF2-SHA256";

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const MAX_PBKDF2_ITERATIONS = 5_000_000;

export const SALT_BYTES = 16; // 128-bit random salt
export const IV_BYTES = 12; // 96-bit random IV (recommended for AES-GCM)
export const GCM_TAG_BITS = 128; // 16-byte authentication tag
export const GCM_TAG_BYTES = 16;

export const MAX_WHATSAPP_ENVELOPE_CHARS = 1800;
export const MAX_WHATSAPP_URL_LENGTH = 3200;
export const MAX_MESSAGE_BYTES = 1_000_000; // 1 MB safety cap for text messages
export const MAX_ENVELOPE_INPUT_CHARS = 2_000_000;

const ALLOWED_ENVELOPE_KEYS = ["v", "alg", "kdf", "iter", "salt", "iv", "ct"] as const;
const LINE_WRAP_WIDTH = 64;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export type MessageCryptoErrorCode =
  | "CRYPTO_UNAVAILABLE"
  | "EMPTY_MESSAGE"
  | "MESSAGE_TOO_LARGE"
  | "EMPTY_PASSPHRASE"
  | "INVALID_ITERATIONS"
  | "INVALID_FORMAT"
  | "UNSUPPORTED_VERSION"
  | "UNSUPPORTED_ALGORITHM"
  | "DECRYPTION_FAILED"
  | "CORRUPTED_PAYLOAD";

export class MessageCryptoError extends Error {
  code: MessageCryptoErrorCode;

  constructor(message: string, code: MessageCryptoErrorCode) {
    super(message);
    this.name = "MessageCryptoError";
    this.code = code;
  }
}

export interface VaultMessageEnvelope {
  v: 1;
  alg: "AES-256-GCM";
  kdf: "PBKDF2-SHA256";
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

export interface EncryptMessageResult {
  /** Full WhatsApp-ready VAULT-MESSAGE-V1 text block. */
  envelope: string;
  /** Parsed metadata (contains zero plaintext or passphrase). */
  metadata: {
    version: number;
    algorithm: string;
    kdf: string;
    iterations: number;
    saltBytes: number;
    ivBytes: number;
    plaintextBytes: number;
    ciphertextBytes: number;
    envelopeLength: number;
    durationMs: number;
  };
  /** Safe WhatsApp deep-link details (never auto-sends). */
  whatsapp: {
    url: string;
    isTooLargeForLink: boolean;
  };
}

export interface DecryptMessageResult {
  plaintext: string;
  metadata: {
    version: number;
    algorithm: string;
    kdf: string;
    iterations: number;
    plaintextBytes: number;
    ciphertextBytes: number;
    durationMs: number;
  };
}

export interface PassphraseStrength {
  label: "Empty" | "Weak" | "Fair" | "Strong" | "Very Strong";
  score: 0 | 1 | 2 | 3 | 4;
  entropyBits: number;
  meetsRecommended: boolean;
}

function getSubtleCrypto(): SubtleCrypto {
  const g = typeof globalThis !== "undefined" ? globalThis : undefined;
  if (!g?.crypto?.subtle || !g.crypto.getRandomValues) {
    throw new MessageCryptoError(
      "Your browser does not support Web Crypto API encryption. Please use a modern HTTPS browser.",
      "CRYPTO_UNAVAILABLE"
    );
  }
  return g.crypto.subtle;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(b64u: string): Uint8Array {
  if (typeof b64u !== "string" || b64u.length === 0) {
    throw new MessageCryptoError(
      "The encrypted payload is missing required data.",
      "CORRUPTED_PAYLOAD"
    );
  }
  if (!/^[A-Za-z0-9\-_]+$/.test(b64u)) {
    throw new MessageCryptoError(
      "The encrypted payload contains invalid characters or was modified.",
      "CORRUPTED_PAYLOAD"
    );
  }
  if (b64u.length % 4 === 1) {
    throw new MessageCryptoError(
      "The encrypted payload appears truncated or corrupted.",
      "CORRUPTED_PAYLOAD"
    );
  }
  const padded = b64u.replace(/-/g, "+").replace(/_/g, "/").padEnd(
    Math.ceil(b64u.length / 4) * 4,
    "="
  );
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new MessageCryptoError(
      "The encrypted payload could not be decoded.",
      "CORRUPTED_PAYLOAD"
    );
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function wrapLines(value: string, width = LINE_WRAP_WIDTH): string {
  const lines: string[] = [];
  for (let i = 0; i < value.length; i += width) {
    lines.push(value.slice(i, i + width));
  }
  return lines.join("\n");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function buildAdditionalData(
  version: number,
  alg: string,
  kdf: string,
  iterations: number,
  saltB64u: string
): Uint8Array {
  return utf8Encoder.encode(
    `VAULT-MESSAGE-V${version}|${alg}|${kdf}|${iterations}|${saltB64u}`
  );
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usage: KeyUsage
): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const baseKey = await subtle.importKey(
    "raw",
    toArrayBuffer(utf8Encoder.encode(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    [usage]
  );
}

/**
 * Estimates passphrase strength purely locally using character pool entropy.
 */
export function evaluatePassphraseStrength(passphrase: string): PassphraseStrength {
  if (!passphrase) {
    return { label: "Empty", score: 0, entropyBits: 0, meetsRecommended: false };
  }
  let pool = 0;
  if (/[a-z]/.test(passphrase)) pool += 26;
  if (/[A-Z]/.test(passphrase)) pool += 26;
  if (/[0-9]/.test(passphrase)) pool += 10;
  if (/[^a-zA-Z0-9\s]/.test(passphrase)) pool += 32;
  if (/\s/.test(passphrase)) pool += 16;

  // Discount slightly for obvious single-char repeats
  const uniqueChars = new Set(passphrase).size;
  const diversityFactor = Math.min(1, uniqueChars / Math.min(8, passphrase.length));
  const rawBits = passphrase.length * Math.log2(Math.max(1, pool));
  const entropyBits = Math.round(rawBits * (0.55 + 0.45 * diversityFactor));

  if (passphrase.length < 8 || entropyBits < 40) {
    return { label: "Weak", score: 1, entropyBits, meetsRecommended: false };
  }
  if (entropyBits < 60) {
    return { label: "Fair", score: 2, entropyBits, meetsRecommended: false };
  }
  if (entropyBits < 82) {
    return { label: "Strong", score: 3, entropyBits, meetsRecommended: true };
  }
  return { label: "Very Strong", score: 4, entropyBits, meetsRecommended: true };
}

/**
 * Builds a manual WhatsApp prefill URL. Never sends automatically.
 */
export function buildWhatsAppShareUrl(envelope: string): {
  url: string;
  isTooLargeForLink: boolean;
} {
  const url = `https://wa.me/?text=${encodeURIComponent(envelope)}`;
  const isTooLargeForLink =
    envelope.length > MAX_WHATSAPP_ENVELOPE_CHARS ||
    url.length > MAX_WHATSAPP_URL_LENGTH;
  return { url, isTooLargeForLink };
}

/**
 * Strips WhatsApp formatting noise (BOM, zero-width chars, CRLF, whitespace)
 * and extracts the versioned VAULT-MESSAGE-V1 envelope payload.
 */
export function parseVaultMessageEnvelope(rawInput: string): {
  envelope: VaultMessageEnvelope;
  saltBytes: Uint8Array;
  ivBytes: Uint8Array;
  ciphertextBytes: Uint8Array;
} {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    throw new MessageCryptoError(
      "Paste a VAULT-MESSAGE-V1 encrypted message to decrypt.",
      "INVALID_FORMAT"
    );
  }
  if (rawInput.length > MAX_ENVELOPE_INPUT_CHARS) {
    throw new MessageCryptoError(
      "The pasted payload exceeds the maximum supported size.",
      "INVALID_FORMAT"
    );
  }

  // Remove BOM and common invisible zero-width characters sometimes added by chat apps
  const cleaned = rawInput.replace(/[\uFEFF\u200B-\u200D\u2060]/g, "");

  // Match header flexibly in case a sender added a short greeting before pasting
  const headerIndex = cleaned.indexOf(VAULT_MESSAGE_HEADER);
  if (headerIndex === -1) {
    const anyVersionMatch = /VAULT-MESSAGE-V(\d+)/.exec(cleaned);
    if (anyVersionMatch) {
      throw new MessageCryptoError(
        `Unsupported message format version (V${anyVersionMatch[1]}). This build supports ${VAULT_MESSAGE_HEADER}.`,
        "UNSUPPORTED_VERSION"
      );
    }
    throw new MessageCryptoError(
      `Invalid format. Expected a message starting with "${VAULT_MESSAGE_HEADER}".`,
      "INVALID_FORMAT"
    );
  }

  const afterHeader = cleaned.slice(headerIndex + VAULT_MESSAGE_HEADER.length);

  // Take contiguous base64url + whitespace section directly after header.
  // Stop if a trailing non-base64url sentence was appended after a blank line.
  const firstBreakMatch = /^\s+/.exec(afterHeader);
  const bodySection = firstBreakMatch
    ? afterHeader.slice(firstBreakMatch[0].length)
    : afterHeader;

  // Allow line breaks / spaces inside the wrapped base64url block, stopping at any
  // trailing paragraph separated by a blank line that contains non-base64url chars.
  const paragraphs = bodySection.split(/\r?\n\s*\r?\n/);
  const compactB64u = (paragraphs[0] ?? "").replace(/[\s\r\n\t]+/g, "");

  if (!compactB64u) {
    throw new MessageCryptoError(
      "Found the VAULT-MESSAGE-V1 header, but the encrypted payload body is missing.",
      "INVALID_FORMAT"
    );
  }

  const envelopeBytes = base64UrlToBytes(compactB64u);
  let jsonText: string;
  try {
    jsonText = utf8Decoder.decode(envelopeBytes);
  } catch {
    throw new MessageCryptoError(
      "The encrypted payload envelope is corrupted (invalid UTF-8).",
      "CORRUPTED_PAYLOAD"
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new MessageCryptoError(
      "The encrypted payload envelope is corrupted or was truncated during copying.",
      "CORRUPTED_PAYLOAD"
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MessageCryptoError(
      "The encrypted payload structure is invalid.",
      "CORRUPTED_PAYLOAD"
    );
  }

  const record = parsed as Record<string, unknown>;
  const keys = Object.keys(record);
  const hasOnlyAllowed = keys.every((k) =>
    (ALLOWED_ENVELOPE_KEYS as readonly string[]).includes(k)
  );
  const hasAllRequired = ALLOWED_ENVELOPE_KEYS.every((k) => k in record);
  if (!hasOnlyAllowed || !hasAllRequired) {
    throw new MessageCryptoError(
      "The encrypted payload is missing fields or contains unexpected metadata.",
      "CORRUPTED_PAYLOAD"
    );
  }

  if (record.v !== VAULT_MESSAGE_VERSION) {
    throw new MessageCryptoError(
      `Unsupported payload version (${String(record.v)}). Expected version ${VAULT_MESSAGE_VERSION}.`,
      "UNSUPPORTED_VERSION"
    );
  }
  if (record.alg !== VAULT_MESSAGE_ALG) {
    throw new MessageCryptoError(
      `Unsupported encryption algorithm (${String(record.alg)}).`,
      "UNSUPPORTED_ALGORITHM"
    );
  }
  if (record.kdf !== VAULT_MESSAGE_KDF) {
    throw new MessageCryptoError(
      `Unsupported key derivation algorithm (${String(record.kdf)}).`,
      "UNSUPPORTED_ALGORITHM"
    );
  }
  if (
    typeof record.iter !== "number" ||
    !Number.isInteger(record.iter) ||
    record.iter < MIN_PBKDF2_ITERATIONS ||
    record.iter > MAX_PBKDF2_ITERATIONS
  ) {
    throw new MessageCryptoError(
      `Invalid or unsafe PBKDF2 iteration count (${String(record.iter)}).`,
      "INVALID_ITERATIONS"
    );
  }

  const saltB64u = record.salt;
  const ivB64u = record.iv;
  const ctB64u = record.ct;
  if (
    typeof saltB64u !== "string" ||
    typeof ivB64u !== "string" ||
    typeof ctB64u !== "string"
  ) {
    throw new MessageCryptoError(
      "The encrypted payload contains malformed cryptographic parameters.",
      "CORRUPTED_PAYLOAD"
    );
  }

  const saltBytes = base64UrlToBytes(saltB64u);
  const ivBytes = base64UrlToBytes(ivB64u);
  const ciphertextBytes = base64UrlToBytes(ctB64u);

  if (saltBytes.byteLength !== SALT_BYTES) {
    throw new MessageCryptoError(
      "The encrypted payload has an invalid salt length.",
      "CORRUPTED_PAYLOAD"
    );
  }
  if (ivBytes.byteLength !== IV_BYTES) {
    throw new MessageCryptoError(
      "The encrypted payload has an invalid IV length.",
      "CORRUPTED_PAYLOAD"
    );
  }
  if (ciphertextBytes.byteLength < GCM_TAG_BYTES) {
    throw new MessageCryptoError(
      "The encrypted payload is truncated and cannot pass integrity verification.",
      "CORRUPTED_PAYLOAD"
    );
  }

  return {
    envelope: {
      v: VAULT_MESSAGE_VERSION,
      alg: VAULT_MESSAGE_ALG,
      kdf: VAULT_MESSAGE_KDF,
      iter: record.iter,
      salt: saltB64u,
      iv: ivB64u,
      ct: ctB64u,
    },
    saltBytes,
    ivBytes,
    ciphertextBytes,
  };
}

/**
 * Encrypts a UTF-8 plaintext message locally in the browser using
 * AES-256-GCM + PBKDF2-SHA256 (600,000 iterations by default) with a fresh
 * 128-bit salt and 96-bit IV on every call.
 */
export async function encryptVaultMessage(params: {
  message: string;
  passphrase: string;
  iterations?: number;
}): Promise<EncryptMessageResult> {
  const start = performance.now();
  const subtle = getSubtleCrypto();

  if (typeof params.message !== "string" || params.message.length === 0) {
    throw new MessageCryptoError(
      "Enter a message to encrypt before continuing.",
      "EMPTY_MESSAGE"
    );
  }
  if (typeof params.passphrase !== "string" || params.passphrase.length === 0) {
    throw new MessageCryptoError(
      "Enter an encryption passphrase before continuing.",
      "EMPTY_PASSPHRASE"
    );
  }

  const iterations = params.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new MessageCryptoError(
      `PBKDF2 iterations must be an integer between ${MIN_PBKDF2_ITERATIONS.toLocaleString()} and ${MAX_PBKDF2_ITERATIONS.toLocaleString()}.`,
      "INVALID_ITERATIONS"
    );
  }

  const plaintextBytes = utf8Encoder.encode(params.message);
  if (plaintextBytes.byteLength > MAX_MESSAGE_BYTES) {
    throw new MessageCryptoError(
      "Message exceeds the 1 MB maximum size for browser encryption.",
      "MESSAGE_TOO_LARGE"
    );
  }

  const salt = new Uint8Array(SALT_BYTES);
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const saltB64u = bytesToBase64Url(salt);
  const ivB64u = bytesToBase64Url(iv);

  const key = await deriveAesGcmKey(params.passphrase, salt, iterations, "encrypt");
  const aad = buildAdditionalData(
    VAULT_MESSAGE_VERSION,
    VAULT_MESSAGE_ALG,
    VAULT_MESSAGE_KDF,
    iterations,
    saltB64u
  );

  const cipherBuffer = await subtle.encrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: GCM_TAG_BITS,
    },
    key,
    toArrayBuffer(plaintextBytes)
  );
  const ciphertextBytes = new Uint8Array(cipherBuffer);

  const payloadObject: VaultMessageEnvelope = {
    v: VAULT_MESSAGE_VERSION,
    alg: VAULT_MESSAGE_ALG,
    kdf: VAULT_MESSAGE_KDF,
    iter: iterations,
    salt: saltB64u,
    iv: ivB64u,
    ct: bytesToBase64Url(ciphertextBytes),
  };

  const encodedEnvelope = bytesToBase64Url(
    utf8Encoder.encode(JSON.stringify(payloadObject))
  );
  const envelope = `${VAULT_MESSAGE_HEADER}\n${wrapLines(encodedEnvelope)}`;
  const durationMs = Math.max(1, Math.round(performance.now() - start));

  return {
    envelope,
    metadata: {
      version: VAULT_MESSAGE_VERSION,
      algorithm: VAULT_MESSAGE_ALG,
      kdf: VAULT_MESSAGE_KDF,
      iterations,
      saltBytes: SALT_BYTES,
      ivBytes: IV_BYTES,
      plaintextBytes: plaintextBytes.byteLength,
      ciphertextBytes: ciphertextBytes.byteLength,
      envelopeLength: envelope.length,
      durationMs,
    },
    whatsapp: buildWhatsAppShareUrl(envelope),
  };
}

/**
 * Decrypts and authenticates a VAULT-MESSAGE-V1 envelope locally in the browser.
 * Fails safely if the passphrase is incorrect or any bit of the payload/header was altered.
 */
export async function decryptVaultMessage(params: {
  payload: string;
  passphrase: string;
}): Promise<DecryptMessageResult> {
  const start = performance.now();
  const subtle = getSubtleCrypto();

  if (typeof params.passphrase !== "string" || params.passphrase.length === 0) {
    throw new MessageCryptoError(
      "Enter the encryption passphrase to decrypt this message.",
      "EMPTY_PASSPHRASE"
    );
  }

  const { envelope, saltBytes, ivBytes, ciphertextBytes } =
    parseVaultMessageEnvelope(params.payload);

  const key = await deriveAesGcmKey(
    params.passphrase,
    saltBytes,
    envelope.iter,
    "decrypt"
  );
  const aad = buildAdditionalData(
    envelope.v,
    envelope.alg,
    envelope.kdf,
    envelope.iter,
    envelope.salt
  );

  let plaintextBuffer: ArrayBuffer;
  try {
    plaintextBuffer = await subtle.decrypt(
      {
        name: "AES-GCM",
        iv: toArrayBuffer(ivBytes),
        additionalData: toArrayBuffer(aad),
        tagLength: GCM_TAG_BITS,
      },
      key,
      toArrayBuffer(ciphertextBytes)
    );
  } catch {
    throw new MessageCryptoError(
      "Invalid passphrase or corrupted payload. Authentication verification failed, so no message was released.",
      "DECRYPTION_FAILED"
    );
  }

  let plaintext: string;
  try {
    plaintext = utf8Decoder.decode(new Uint8Array(plaintextBuffer));
  } catch {
    throw new MessageCryptoError(
      "Decrypted bytes failed UTF-8 validation. The payload may be corrupted.",
      "CORRUPTED_PAYLOAD"
    );
  }

  const durationMs = Math.max(1, Math.round(performance.now() - start));

  return {
    plaintext,
    metadata: {
      version: envelope.v,
      algorithm: envelope.alg,
      kdf: envelope.kdf,
      iterations: envelope.iter,
      plaintextBytes: plaintextBuffer.byteLength,
      ciphertextBytes: ciphertextBytes.byteLength,
      durationMs,
    },
  };
}
