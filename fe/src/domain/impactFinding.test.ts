import { describe, it, expect } from "vitest";
import { toImpactFinding, needsAttention } from "./impactFinding";

describe("impactFinding", () => {
  it("maps raw", () => {
    const f = toImpactFinding({ id: "1", provider: "Stripe", severity: "breaking", headline: "h", changeLine: "c", repoId: "r", repoFullName: "o/r", impactCount: 2, detectedAt: "d" });
    expect(f.id).toBe("1");
    expect(f.impactCount).toBe(2);
  });
  it("needsAttention", () => {
    const f = toImpactFinding({ id: "1", classification: "affected", remediationStatus: "proposed", investigationStatus: null });
    expect(needsAttention(f)).toBe(true);
    const f2 = toImpactFinding({ id: "2", classification: "affected", remediationStatus: "proven", investigationStatus: null });
    expect(needsAttention(f2)).toBe(false);
  });
});
