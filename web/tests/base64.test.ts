import { describe, expect, it } from "vitest";
import { decodeBase64Utf8, encodeBase64Utf8 } from "../src/lib/base64";

describe("base64 UTF-8 helpers", () => {
  it("round-trips Unicode text", () => {
    const input = "héllo 世界\n";
    expect(decodeBase64Utf8(encodeBase64Utf8(input))).toBe(input);
  });

  it("handles empty input", () => {
    expect(encodeBase64Utf8("")).toBe("");
    expect(decodeBase64Utf8("")).toBe("");
  });
});
