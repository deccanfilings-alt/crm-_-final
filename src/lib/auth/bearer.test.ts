import { describe, expect, it } from "vitest";

import { isValidBearer } from "./bearer";

describe("isValidBearer", () => {
  it("accepts the exact Bearer header", () => {
    expect(isValidBearer("Bearer s3cret", "s3cret")).toBe(true);
  });

  it("rejects wrong, partial, differently-cased or missing headers", () => {
    expect(isValidBearer("Bearer wrong", "s3cret")).toBe(false);
    expect(isValidBearer("Bearer s3cre", "s3cret")).toBe(false);
    expect(isValidBearer("Bearer s3cret ", "s3cret")).toBe(false);
    expect(isValidBearer("bearer s3cret", "s3cret")).toBe(false);
    expect(isValidBearer("s3cret", "s3cret")).toBe(false);
    expect(isValidBearer(null, "s3cret")).toBe(false);
    expect(isValidBearer(undefined, "s3cret")).toBe(false);
  });

  it("never matches when no secret is configured", () => {
    expect(isValidBearer("Bearer ", "")).toBe(false);
    expect(isValidBearer("Bearer undefined", undefined)).toBe(false);
    expect(isValidBearer("Bearer null", null)).toBe(false);
  });
});
