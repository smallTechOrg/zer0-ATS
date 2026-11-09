import { describe, it, expect } from "vitest";
import { CryptoError, decrypt, encrypt } from "@/lib/crypto";

describe("crypto (AES-256-GCM, HKDF from SESSION_SECRET)", () => {
  it("round-trips plaintext and emits the v1 payload format", () => {
    const payload = encrypt("1//refresh-token-value");
    const parts = payload.split(":");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("v1");
    // 12-byte IV, 16-byte tag
    expect(Buffer.from(parts[1], "base64")).toHaveLength(12);
    expect(Buffer.from(parts[3], "base64")).toHaveLength(16);
    expect(payload).not.toContain("refresh-token-value");
    expect(decrypt(payload)).toBe("1//refresh-token-value");
  });

  it("uses a fresh IV per call and handles empty / unicode input", () => {
    expect(encrypt("same")).not.toBe(encrypt("same"));
    expect(decrypt(encrypt(""))).toBe("");
    expect(decrypt(encrypt("token-ünïcødé-🔑"))).toBe("token-ünïcødé-🔑");
  });

  it("throws CryptoError on malformed payloads", () => {
    expect(() => decrypt("not-a-payload")).toThrow(CryptoError);
    expect(() => decrypt("v2:a:b:c")).toThrow(CryptoError);
    expect(() => decrypt("v1:AAAA:AAAA:AAAA")).toThrow(CryptoError);
  });

  it("throws CryptoError when the ciphertext is tampered or the secret rotated", () => {
    const payload = encrypt("secret");
    const [v, iv, ct, tag] = payload.split(":");
    const flipped = Buffer.from(ct, "base64");
    flipped[0] ^= 0xff;
    expect(() => decrypt([v, iv, flipped.toString("base64"), tag].join(":"))).toThrow(CryptoError);

    const original = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "a-completely-different-secret-that-is-32-chars";
    try {
      expect(() => decrypt(payload)).toThrow(CryptoError);
    } finally {
      process.env.SESSION_SECRET = original;
    }
    expect(decrypt(payload)).toBe("secret");
  });
});
