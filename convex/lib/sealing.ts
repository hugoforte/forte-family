// Sealing a Connector's stored sign-in (ADR-0011): AES-256-GCM with
// WebCrypto, the key in CONNECTOR_SEALING_KEY (32 random bytes, base64). The
// additional data names the Connection, so a sealed value copied onto
// another Connection does not open. docs/guides/connectors.md says how to
// make the key.
const VERSION = "v1";
const IV_BYTES = 12;

function bytesFromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function base64FromBytes(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

async function keyFrom(setting: string | undefined): Promise<CryptoKey> {
  if (!setting) throw new Error("CONNECTOR_SEALING_KEY is not set, so no Connector can keep a sign-in; docs/guides/connectors.md says how to set it");
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = bytesFromBase64(setting.trim());
  } catch {
    throw new Error("CONNECTOR_SEALING_KEY is not base64; docs/guides/connectors.md says how to make it");
  }
  if (raw.length !== 32) throw new Error(`CONNECTOR_SEALING_KEY is ${raw.length} bytes, not 32; docs/guides/connectors.md says how to make it`);
  return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// Whether the key is set and well made, before anyone signs in to a service
// whose sign-in could then not be kept.
export async function checkSealingKey(setting: string | undefined): Promise<void> {
  await keyFrom(setting);
}

export async function seal(plain: string, context: string, setting: string | undefined): Promise<string> {
  const key = await keyFrom(setting);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(context) }, key, new TextEncoder().encode(plain)));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv);
  out.set(sealed, IV_BYTES);
  return `${VERSION}:${base64FromBytes(out)}`;
}

export async function unseal(sealed: string, context: string, setting: string | undefined): Promise<string> {
  const key = await keyFrom(setting);
  const [version, body] = sealed.split(":");
  if (version !== VERSION || !body) throw new Error(`A sealed value is not ${VERSION}`);
  const bytes = bytesFromBase64(body);
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: new TextEncoder().encode(context) }, key, bytes.slice(IV_BYTES));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("A sealed sign-in did not open: the key changed, or it belongs to another Connection");
  }
}
