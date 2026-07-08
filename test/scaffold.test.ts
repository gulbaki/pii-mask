import { describe, expect, it } from "vitest";
import { packageName } from "../src/index.js";

describe("scaffold", () => {
  it("exposes the package name placeholder", () => {
    expect(packageName).toBe("pii-mask");
  });
});
