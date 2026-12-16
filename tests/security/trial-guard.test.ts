import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const maybeSingle = vi.fn();
const eq = vi.fn(() => ({ maybeSingle }));
const select = vi.fn(() => ({ eq }));
const from = vi.fn(() => ({ select }));
const createClient = vi.fn(() => ({ from }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => createClient(),
}));

import {
  TRIAL_MAX_MESSAGES,
  loadUserTrialSummary,
  normalizeGmail,
} from "@/lib/trialGuard";

const ORIGINAL_ENV = { ...process.env };

const INELIGIBLE = {
  status: "ineligible",
  messagesUsed: 0,
  messagesLimit: TRIAL_MAX_MESSAGES,
  messagesRemaining: 0,
  expiresAt: null,
} as const;

describe("loadUserTrialSummary", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    maybeSingle.mockReset();
    eq.mockClear();
    select.mockClear();
    from.mockClear();
    createClient.mockClear();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("returns null without touching Supabase when service-role env is missing", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    await expect(loadUserTrialSummary("u1", "user@gmail.com")).resolves.toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns ineligible for a missing email", async () => {
    await expect(loadUserTrialSummary("u1", null)).resolves.toEqual(INELIGIBLE);
    await expect(loadUserTrialSummary("u1", undefined)).resolves.toEqual(INELIGIBLE);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns ineligible for non-Gmail and plus-addressed emails", async () => {
    await expect(loadUserTrialSummary("u1", "user@example.com")).resolves.toEqual(INELIGIBLE);
    await expect(loadUserTrialSummary("u1", "user+tag@gmail.com")).resolves.toEqual(INELIGIBLE);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("returns eligible when no claim exists, querying by normalized Gmail", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(loadUserTrialSummary("u1", " First.Last@Gmail.com ")).resolves.toEqual({
      status: "eligible",
      messagesUsed: 0,
      messagesLimit: TRIAL_MAX_MESSAGES,
      messagesRemaining: TRIAL_MAX_MESSAGES,
      expiresAt: null,
    });
    expect(from).toHaveBeenCalledWith("pro_trial_claims");
    expect(eq).toHaveBeenCalledWith("normalized_email", "firstlast@gmail.com");
  });

  it("returns active with remaining messages for a partially used claim", async () => {
    maybeSingle.mockResolvedValue({ data: { messages_used: 1 }, error: null });
    const result = await loadUserTrialSummary("u1", "user@gmail.com");
    expect(result).toEqual({
      status: TRIAL_MAX_MESSAGES > 1 ? "active" : "exhausted",
      messagesUsed: 1,
      messagesLimit: TRIAL_MAX_MESSAGES,
      messagesRemaining: Math.max(0, TRIAL_MAX_MESSAGES - 1),
      expiresAt: null,
    });
  });

  it("returns exhausted and clamps remaining at 0 when usage exceeds the limit", async () => {
    maybeSingle.mockResolvedValue({
      data: { messages_used: TRIAL_MAX_MESSAGES + 5 },
      error: null,
    });
    const result = await loadUserTrialSummary("u1", "user@gmail.com");
    expect(result?.status).toBe("exhausted");
    expect(result?.messagesRemaining).toBe(0);
    expect(result?.messagesUsed).toBe(TRIAL_MAX_MESSAGES + 5);
  });

  it("treats a null messages_used as 0", async () => {
    maybeSingle.mockResolvedValue({ data: { messages_used: null }, error: null });
    const result = await loadUserTrialSummary("u1", "user@gmail.com");
    expect(result?.messagesUsed).toBe(0);
    expect(result?.messagesRemaining).toBe(TRIAL_MAX_MESSAGES);
  });

  it("returns null when the Supabase query throws", async () => {
    maybeSingle.mockRejectedValue(new Error("network down"));
    await expect(loadUserTrialSummary("u1", "user@gmail.com")).resolves.toBeNull();
  });

  it("does not depend on the optional now argument", async () => {
    maybeSingle.mockResolvedValue({ data: { messages_used: 1 }, error: null });
    const withDefault = await loadUserTrialSummary("u1", "user@gmail.com");
    const past = await loadUserTrialSummary("u1", "user@gmail.com", new Date(0));
    const future = await loadUserTrialSummary(
      "u1",
      "user@gmail.com",
      new Date("2100-01-01T00:00:00Z"),
    );
    expect(past).toEqual(withDefault);
    expect(future).toEqual(withDefault);
  });
});

describe("normalizeGmail", () => {
  it("strips dots and lowercases valid Gmail addresses", () => {
    expect(normalizeGmail("A.B.C@GMAIL.com")).toEqual({
      valid: true,
      normalized: "abc@gmail.com",
    });
  });

  it("rejects non-Gmail, plus-addressed, and malformed inputs", () => {
    for (const input of ["a@yahoo.com", "a+b@gmail.com", "a@b@gmail.com", "@gmail.com", "..."]) {
      expect(normalizeGmail(input)).toEqual({ valid: false, normalized: null });
    }
  });
});
