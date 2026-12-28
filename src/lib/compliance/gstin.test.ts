import { describe, expect, it } from "vitest";
import { cleanBusinessName, cleanGstin, linkKey, registrationLabel } from "./gstin";

describe("cleanGstin", () => {
  it("tidies case and spaces; blank is the main registration", () => {
    expect(cleanGstin(" 36abcde1234f1z5 ")).toBe("36ABCDE1234F1Z5");
    expect(cleanGstin("36 ABCDE 1234F1Z5")).toBe("36ABCDE1234F1Z5");
    expect(cleanGstin("")).toBe("");
    expect(cleanGstin(undefined)).toBe("");
    expect(cleanGstin(null)).toBe("");
  });
  it("rejects what isn't a GSTIN", () => {
    expect(cleanGstin("ABCDE1234F")).toBeNull();
    expect(cleanGstin("AB1234567890123")).toBeNull();
    expect(cleanGstin("36ABCDE1234F1Z5X")).toBeNull();
    expect(cleanGstin(36)).toBeNull();
  });
});

describe("labels and keys", () => {
  it("business name, else the GSTIN; nothing for the main one", () => {
    expect(registrationLabel("36ABCDE1234F1Z5", " Sai Foods ")).toBe("Sai Foods");
    expect(registrationLabel("36ABCDE1234F1Z5", null)).toBe("36ABCDE1234F1Z5");
    expect(registrationLabel("", "Sai Foods")).toBe("");
    expect(cleanBusinessName("  Sri   Sai  ")).toBe("Sri Sai");
    expect(cleanBusinessName("  ")).toBeNull();
    expect(linkKey("c", "t", undefined)).toBe("c|t|");
  });
});
