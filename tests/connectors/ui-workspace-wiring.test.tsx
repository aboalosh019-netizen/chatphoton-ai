// @vitest-environment jsdom
import "./ui-matchers";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "@/components/providers/locale-provider";
import { dictionaries } from "@/config/i18n";
import {
  NexaWorkspaceProvider,
  useNexaWorkspace,
  type NexaWorkspaceContextValue,
} from "@/hooks/use-nexa-workspace";
import { encodeChatSseEvent, type ChatSseEvent } from "@/lib/chat/sse";
import { mapDbConversationToUi } from "@/lib/supabase/server";
import { buildDefaultAccountUsage } from "@/config/plans";

import { PROPOSAL_ID } from "./ui-helpers";

const en = dictionaries.en.connectors;
const A = { provider: "github", owner: "octo", repo: "alpha", branch: "main" } as const;
const B = { provider: "github", owner: "octo", repo: "beta", branch: "dev" } as const;

let ws!: NexaWorkspaceContextValue;
function Probe() {
  const value = useNexaWorkspace();
  useEffect(() => {
    ws = value;
  });
  return null;
}

interface ChatRequest {
  readonly body: Record<string, unknown>;
}
let chatRequests: ChatRequest[] = [];
let nextEvents: ChatSseEvent[] = [];
let nextHttp: { status: number; body: unknown } | null = null;
let serverIds: string[] = [];

function sse(events: readonly ChatSseEvent[]) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) controller.enqueue(enc.encode(encodeChatSseEvent(event)));
      controller.close();
    },
  });
}

function stubNetwork() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/chat") {
        const reqBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        chatRequests.push({ body: reqBody });
        if (nextHttp) {
          return new Response(JSON.stringify(nextHttp.body), {
            status: nextHttp.status,
            headers: { "Content-Type": "application/json" },
          });
        }
        const id =
          typeof reqBody.conversationId === "string" ? reqBody.conversationId : (serverIds.shift() ?? "srv-conv");
        const events: ChatSseEvent[] = [
          { type: "meta", conversationId: id, title: "T", userMessageId: `u-${id}`, model: "gemini-3.5-flash-lite" },
          ...nextEvents,
          { type: "done", assistantMessageId: `a-${id}`, finishReason: "STOP" },
        ];
        return new Response(sse(events), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
}

async function mount() {
  await act(async () => {
    render(
      <LocaleProvider>
        <NexaWorkspaceProvider
          bootstrap={{
            supabaseConfigured: true,
            userProfile: { displayName: "T", email: null, isAuthenticated: true },
            initialConversations: [],
            initialAccountUsage: buildDefaultAccountUsage(),
            dbPreferences: null,
          }}
        >
          <Probe />
        </NexaWorkspaceProvider>
      </LocaleProvider>,
    );
  });
}

async function send(text: string) {
  await act(async () => {
    ws.setComposerDraft(text);
  });
  await act(async () => {
    ws.sendMessage();
  });
  await waitFor(() => expect(ws.isStreaming).toBe(false));
}

beforeEach(() => {
  window.localStorage.clear();
  chatRequests = [];
  nextEvents = [];
  nextHttp = null;
  serverIds = ["conv-1", "conv-2"];
  stubNetwork();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const lastBody = () => chatRequests[chatRequests.length - 1]!.body;

describe("chat request wiring (normal chat)", () => {
  it("unattached chats send a body with NO connectorContext key (zero regression)", async () => {
    await mount();
    await send("hello");
    expect(chatRequests).toHaveLength(1);
    expect("connectorContext" in lastBody()).toBe(false);
    expect(Object.keys(lastBody()).sort()).toEqual(
      ["enabledTools", "locale", "messages", "model", "regenerate", "systemInstruction"].filter(
        (k) => k in lastBody(),
      ).sort(),
    );
  });

  it("sends connectorContext only when a repository is attached, and keeps it after the server assigns an id", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    expect(ws.connectorContext).toEqual(A);
    await send("fix the bug");
    expect(lastBody().connectorContext).toEqual(A);

    // Context followed the conversation to its server id.
    expect(ws.activeConversationId).toBe("conv-1");
    expect(ws.connectorContext).toEqual(A);
    await send("and again");
    expect(lastBody().connectorContext).toEqual(A);
  });

  it("isolates repository context per conversation and starts new chats detached", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    await send("first");
    expect(ws.activeConversationId).toBe("conv-1");

    await act(async () => ws.startNewChat());
    expect(ws.connectorContext).toBeNull();
    await send("second (no repo)");
    expect("connectorContext" in lastBody()).toBe(false);
    expect(ws.activeConversationId).toBe("conv-2");
    expect(ws.connectorContext).toBeNull();

    await act(async () => ws.setConnectorContext(B));
    await send("third");
    expect(lastBody().connectorContext).toEqual(B);

    await act(async () => ws.selectConversation("conv-1"));
    expect(ws.connectorContext).toEqual(A);
    await act(async () => ws.selectConversation("conv-2"));
    expect(ws.connectorContext).toEqual(B);

    // Detaching one conversation does not touch the other.
    await act(async () => ws.setConnectorContext(null));
    await act(async () => ws.selectConversation("conv-1"));
    expect(ws.connectorContext).toEqual(A);
  });

  it("persists contexts per conversation (never the draft) and restores them on a fresh mount", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    expect(window.localStorage.getItem("cp.connectorContexts.v1")).toBeNull();
    await send("persist me");
    const stored = JSON.parse(window.localStorage.getItem("cp.connectorContexts.v1")!);
    expect(stored).toEqual({ "conv-1": A });
    cleanup();

    await mount();
    expect(ws.connectorContext).toBeNull(); // new chat after reload starts detached
  });
});

describe("tool_result data/errorCode propagation", () => {
  const proposalData = {
    kind: "connector_proposal",
    proposalId: PROPOSAL_ID,
    owner: "octo",
    repo: "alpha",
    title: "Fix bug",
    baseBranch: "main",
    targetBranch: "photon-ai/fix-bug-1",
    files: [{ path: "a.ts", action: "update", additions: 1, deletions: 0, sensitive: false }],
  };

  it("stores structured data on the live message so the card can render", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    nextEvents = [
      { type: "tool_call", callId: "c1", toolName: "github_propose_edit", args: {} },
      { type: "tool_result", callId: "c1", toolName: "github_propose_edit", ok: true, summary: "ready", durationMs: 12, data: proposalData },
    ];
    await send("propose");
    const assistant = ws.activeConversation!.messages.find((m) => m.role === "assistant")!;
    const call = (assistant.versions?.[0]?.toolInvocations ?? assistant.toolInvocations)![0]!;
    expect(call.status).toBe("success");
    expect(call.data).toEqual(proposalData);
    expect(call.errorCode).toBeUndefined();
  });

  it("surfaces CONNECTOR_AUTH_INVALID as a reconnect banner", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    nextEvents = [
      { type: "tool_call", callId: "c1", toolName: "github_read_file", args: {} },
      { type: "tool_result", callId: "c1", toolName: "github_read_file", ok: false, summary: "bad", durationMs: 1, errorCode: "CONNECTOR_AUTH_INVALID" },
    ];
    await send("read");
    expect(ws.banner?.actionKind).toBe("connect-github");
    expect(ws.banner?.description).toBe(en.toolAuthInvalid);
    const assistant = ws.activeConversation!.messages.find((m) => m.role === "assistant")!;
    const call = (assistant.versions?.[0]?.toolInvocations ?? assistant.toolInvocations)![0]!;
    expect(call.status).toBe("error");
    expect(call.errorCode).toBe("CONNECTOR_AUTH_INVALID");
  });

  it("surfaces CONNECTOR_PROPOSAL_LIMIT as an informational banner without an action", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    nextEvents = [
      { type: "tool_call", callId: "c1", toolName: "github_propose_edit", args: {} },
      { type: "tool_result", callId: "c1", toolName: "github_propose_edit", ok: false, summary: "limit", durationMs: 1, errorCode: "CONNECTOR_PROPOSAL_LIMIT" },
    ];
    await send("another");
    expect(ws.banner?.tone).toBe("info");
    expect(ws.banner?.description).toBe(en.toolProposalLimit);
    expect(ws.banner?.actionKind).toBeUndefined();
  });

  it("leaves ordinary tool results untouched (no data/errorCode keys)", async () => {
    await mount();
    nextEvents = [
      { type: "tool_call", callId: "c1", toolName: "calculator", args: {} },
      { type: "tool_result", callId: "c1", toolName: "calculator", ok: true, summary: "2", durationMs: 1 },
    ];
    await send("1+1");
    const assistant = ws.activeConversation!.messages.find((m) => m.role === "assistant")!;
    const call = (assistant.versions?.[0]?.toolInvocations ?? assistant.toolInvocations)![0]!;
    expect("data" in call).toBe(false);
    expect("errorCode" in call).toBe(false);
    expect(ws.banner).toBeNull();
  });

  it("maps an HTTP CONNECTOR_NOT_CONNECTED failure to a reconnect banner", async () => {
    await mount();
    await act(async () => ws.setConnectorContext(A));
    nextHttp = { status: 409, body: { error: "CONNECTOR_NOT_CONNECTED", message: "not connected" } };
    await send("hi");
    expect(ws.banner?.actionKind).toBe("connect-github");
    expect(ws.banner?.description).toBe(en.toolNotConnected);
  });
});

describe("persisted toolInvocations survive conversation reloads", () => {
  it("mapDbConversationToUi keeps structured data and errorCode, and drops malformed values", () => {
    const data = { kind: "connector_proposal", proposalId: PROPOSAL_ID, title: "t" };
    const conv = mapDbConversationToUi(
      { id: "c", title: "T", model: "gemini-3.5-flash-lite", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" } as never,
      [
        {
          id: "m1",
          conversation_id: "c",
          role: "assistant",
          content: "done",
          created_at: "2026-01-01T00:00:00Z",
          attachments: null,
          metadata: {
            toolInvocations: [
              { callId: "1", toolName: "github_propose_edit", args: {}, status: "success", data, errorCode: "CONNECTOR_PROPOSAL_LIMIT" },
              { callId: "2", toolName: "x", args: {}, status: "error", data: ["not", "an", "object"], errorCode: "lowercase bad" },
              { callId: "3", toolName: "calculator", args: {}, status: "success" },
            ],
          },
        },
      ] as never,
    );
    const calls = conv.messages[0]!.toolInvocations!;
    expect(calls[0]!.data).toEqual(data);
    expect(calls[0]!.errorCode).toBe("CONNECTOR_PROPOSAL_LIMIT");
    expect("data" in calls[1]!).toBe(false);
    expect("errorCode" in calls[1]!).toBe(false);
    expect("data" in calls[2]!).toBe(false);
  });
});
