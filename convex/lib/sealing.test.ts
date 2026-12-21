import { describe, expect, it } from "vitest";
import { seal, unseal } from "./sealing";

const KEY = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)));
const OTHER = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => 255 - i)));

describe("sealing", () => {
  it("opens what it sealed, with the same key and context, and never shows the plain text", async () => {
    const sealed = await seal("refresh-token-ä", "connection:m1:tonal", KEY);
    expect(sealed).toMatch(/^v1:/);
    expect(sealed).not.toContain("refresh");
    expect(await seal("refresh-token-ä", "connection:m1:tonal", KEY)).not.toBe(sealed);
    expect(await unseal(sealed, "connection:m1:tonal", KEY)).toBe("refresh-token-ä");
  });

  it("refuses another Connection's context, another key, and a changed value", async () => {
    const sealed = await seal("token", "connection:m1:tonal", KEY);
    const refused = "A sealed sign-in did not open: the key changed, or it belongs to another Connection";
    await expect(unseal(sealed, "connection:m2:tonal", KEY)).rejects.toThrow(refused);
    await expect(unseal(sealed, "connection:m1:tonal", OTHER)).rejects.toThrow(refused);
    const body = atob(sealed.slice(3));
    const flipped = `v1:${btoa(body.slice(0, -1) + String.fromCharCode(body.charCodeAt(body.length - 1) ^ 1))}`;
    await expect(unseal(flipped, "connection:m1:tonal", KEY)).rejects.toThrow(refused);
  });

  it("says what is wrong with the key", async () => {
    await expect(seal("x", "c", undefined)).rejects.toThrow("CONNECTOR_SEALING_KEY is not set");
    await expect(seal("x", "c", btoa("short"))).rejects.toThrow("CONNECTOR_SEALING_KEY is 5 bytes, not 32");
    await expect(seal("x", "c", "not base64!")).rejects.toThrow("CONNECTOR_SEALING_KEY is not base64");
  });
});
