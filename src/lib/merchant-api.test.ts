import { describe, it, expect, beforeAll } from "vitest";
import { createMerchantAccessToken, requireMerchant } from "./merchant-api.server";
import { createUserAccessToken } from "./cbs-api.functions";

const req = (t: string) => new Request("http://x", { headers: { authorization: `Bearer ${t}` } });

describe("merchant tokens", () => {
  beforeAll(() => { process.env["CBS_USER_JWT_SECRET"] = "test-secret-1234567890"; });
  it("accepts a merchant token", () => {
    const t = createMerchantAccessToken({ merchantId: "m1", merchantCode: "MRC-1", organizationId: null });
    expect(requireMerchant(req(t)).merchantId).toBe("m1");
  });
  it("rejects a user token used as a merchant", () => {
    const t = createUserAccessToken({ userId: "u1", userCode: "U1" });
    expect(() => requireMerchant(req(t))).toThrow();
  });
});
