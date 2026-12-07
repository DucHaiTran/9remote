// The crypto the connect path needs, on pages without WebCrypto. A plain-http LAN origin
// (the Next dev server, http://<lan-ip>:2200) has no `crypto.subtle`, which used to make
// every check below fail closed — another host's key could not be verified, so it could
// not be reached at all. These do the SAME operations in audited pure-JS (@noble) instead;
// nothing is skipped or loosened. WebCrypto is still used whenever the page has it.
// getRandomValues works on insecure origins too, so the randomness source is unchanged.
import { sha256 } from "@noble/hashes/sha2";
import { hkdf } from "@noble/hashes/hkdf";
import { x25519, ed25519 } from "@noble/curves/ed25519";
import { gcm } from "@noble/ciphers/aes";

export const hasSubtle = () => typeof crypto !== "undefined" && !!crypto.subtle;

export async function sha256Bytes(data) {
  if (hasSubtle()) return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return sha256(data);
}

/** Ed25519 signature check over `message` (bytes); false on any malformed input. */
export async function ed25519Verify(publicKey, signature, message) {
  if (hasSubtle()) {
    const key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, signature, message);
  }
  try {
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

/**
 * Pure-JS twin of tailSeal's WebCrypto path: ephemeral X25519 → HKDF-SHA256 (salt =
 * epk ‖ hostPub, info) → AES-256-GCM with the tag appended, the layout the host expects.
 */
export function sealWithNoble(plaintext, hostPubRaw, info, ivBytes) {
  const ephPriv = x25519.utils.randomPrivateKey();
  const epkRaw = x25519.getPublicKey(ephPriv);
  const shared = x25519.getSharedSecret(ephPriv, hostPubRaw);
  const salt = new Uint8Array(epkRaw.length + hostPubRaw.length);
  salt.set(epkRaw, 0);
  salt.set(hostPubRaw, epkRaw.length);
  const key = hkdf(sha256, shared, salt, new TextEncoder().encode(info), 32);
  const iv = crypto.getRandomValues(new Uint8Array(ivBytes));
  const ct = gcm(key, iv).encrypt(new TextEncoder().encode(plaintext));
  return { epkRaw, iv, ct };
}
