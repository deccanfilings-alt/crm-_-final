import { describe, expect, it } from "vitest";
import { compareAppVersions, isBehind, parseAppVersion } from "./app-version";

describe("app versions", () => {
  it("accepts only plain x.y.z", () => {
    expect(parseAppVersion("0.1.10")).toBe("0.1.10");
    expect(parseAppVersion(" 1.2.3 ")).toBe("1.2.3");
    for (const bad of ["", "0.1", "0.1.10-beta", "v0.1.10", "1.2.3.4", "1234.0.0", null, 5]) expect(parseAppVersion(bad)).toBeNull();
  });
  it("compares numerically, not as text", () => {
    expect(compareAppVersions("0.1.10", "0.1.9")).toBeGreaterThan(0);
    expect(compareAppVersions("0.1.9", "0.1.10")).toBeLessThan(0);
    expect(compareAppVersions("0.2.0", "0.2.0")).toBe(0);
  });
  it("knows who is behind; unknown versions aren't flagged", () => {
    expect(isBehind("0.1.9", "0.1.10")).toBe(true);
    expect(isBehind("0.1.10", "0.1.10")).toBe(false);
    expect(isBehind(null, "0.1.10")).toBe(false);
    expect(isBehind("0.1.9", null)).toBe(false);
  });
});
