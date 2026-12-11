import { describe, expect, it } from "vitest";
import { decideKyc } from "./kyc-decision";

describe("e-KYC decision", () => {
  it("verifies when same person above threshold", () => {
    expect(decideKyc({ samePerson: true, confidence: 0.9, reason: "" }, 0.85).kycStatus).toBe("VERIFIED");
  });
  it("sends to manual review when not the same person", () => {
    expect(decideKyc({ samePerson: false, confidence: 0.95, reason: "" }, 0.85)).toEqual({ kycStatus: "UNVERIFIED", reviewStatus: "MANUAL_REVIEW" });
  });
  it("sends to manual review when confidence is too low or check could not run", () => {
    expect(decideKyc({ samePerson: true, confidence: 0.6, reason: "" }, 0.85).reviewStatus).toBe("MANUAL_REVIEW");
    expect(decideKyc(null, 0.85).kycStatus).toBe("UNVERIFIED");
  });
});
