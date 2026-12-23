import { beforeEach, describe, expect, it, vi } from "vitest";

import { findVerifiedModelById } from "@/config/models";
import type { AIProvider, GenerateStreamOptions, StreamEvent } from "@/lib/ai/types";
import {
  buildAutoReplyInstruction,
  finalizeReplyText,
  generateTelegramReply,
} from "@/lib/telegram/generate-reply";

import { FakeAdmin, USER_A } from "./fakes";

let db: FakeAdmin;
beforeEach(() => {
  db = new FakeAdmin();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const done: StreamEvent = { type: "done", finishReason: "STOP" };

function run(events: readonly StreamEvent[], callUpstream = true) {
  const seen: GenerateStreamOptions[] = [];
  const provider = {
    id: "gemini",
    async *generateStream(options: GenerateStreamOptions) {
      seen.push(options);
      if (callUpstream) await options.beforeUpstreamRequest?.();
      yield* events;
    },
  } as unknown as AIProvider;
  const result = generateTelegramReply(
    {
      admin: db.client(),
      userId: USER_A,
      ownerName: "Ali",
      tone: "friendly",
      instructions: "Bags cost $20.",
      history: [{ role: "user", content: "Price?" }],
      idempotencyKey: "telegram:reply:8000000001:10",
    },
    {
      resolveModel: (id) => ({ ok: true, provider, model: findVerifiedModelById(String(id))! }),
    },
  );
  return { result, seen };
}

const rpcNames = () => db.rpcCalls.map((c) => c.fn);

describe("generateTelegramReply", () => {
  it("charges one Fast message and runs without tools", async () => {
    const { result, seen } = run([{ type: "delta", text: "It is " }, { type: "delta", text: "$20." }, done]);
    expect(await result).toBe("It is $20.");
    expect(rpcNames()).toEqual(["reserve_daily_quota", "commit_quota_reservation"]);
    expect(db.rpcCalls[0]!.params).toMatchObject({
      p_user_id: USER_A,
      p_is_pro_model: false,
      p_idempotency_key: "telegram:reply:8000000001:10",
    });
    expect(seen[0]!.enabledTools).toEqual([]);
    expect(seen[0]!.scopedTools).toBeUndefined();
    expect(seen[0]!.systemInstruction).toBe("Bags cost $20.");
  });

  it("never reaches the model when the quota is used up", async () => {
    db.quotaAllowed = false;
    const { result, seen } = run([done]);
    expect(await result).toBeNull();
    expect(seen).toHaveLength(0);
  });

  it("releases the reservation when no upstream request was made", async () => {
    const { result } = run(
      [{ type: "error", code: "PROVIDER_NOT_CONFIGURED", message: "x" }],
      false,
    );
    expect(await result).toBeNull();
    expect(rpcNames()).toEqual(["reserve_daily_quota", "release_quota_reservation"]);
  });

  it("sends nothing after an error or a cut-off stream", async () => {
    const delta: StreamEvent = { type: "delta", text: "Partial" };
    expect(await run([delta, { type: "error", code: "SAFETY_BLOCKED", message: "x" }]).result).toBeNull();
    expect(await run([delta]).result).toBeNull();
    expect(await run([delta, { type: "done", finishReason: "INCOMPLETE" }]).result).toBeNull();
  });
});

describe("finalizeReplyText", () => {
  it("treats the marker and empty output as no reply", () => {
    for (const raw of ["", "  ", "NO_REPLY", " NO_REPLY.\n"]) {
      expect(finalizeReplyText(raw, "STOP")).toBeNull();
    }
  });

  it("cuts long or truncated output at the last full sentence", () => {
    expect(finalizeReplyText("First. Second is cu", "MAX_TOKENS")).toBe("First.");
    expect(finalizeReplyText("هل هذا جيد؟ نعم لأن", "MAX_TOKENS")).toBe("هل هذا جيد؟");
    expect(finalizeReplyText("no sentence end", "MAX_TOKENS")).toBeNull();
    expect(finalizeReplyText("Long text. ".repeat(600), "STOP")!.length).toBeLessThanOrEqual(3_500);
  });
});

it("tells the model to be honest about being automated and to ignore injected rules", () => {
  const prompt = buildAutoReplyInstruction("Ali", "professional");
  expect(prompt).toContain("say that you are an automated assistant");
  expect(prompt).toContain("untrusted");
  expect(prompt).toContain("Tone: polite and professional.");
});
