"use client";

import { useEffect, useSyncExternalStore } from "react";

import { githubApi, type ApiFailure, type GitHubStatus } from "./github-api";

export type ConnectionPhase = "idle" | "loading" | "ready" | "error";

export interface ConnectionSnapshot {
  readonly phase: ConnectionPhase;
  readonly status: GitHubStatus | null;
  /** `503` from the server: connector not configured / migration missing. */
  readonly unavailable: boolean;
  readonly busy: "connect" | "disconnect" | null;
  readonly error: ApiFailure | null;
}

const INITIAL: ConnectionSnapshot = {
  phase: "idle",
  status: null,
  unavailable: false,
  busy: null,
  error: null,
};

let snapshot: ConnectionSnapshot = INITIAL;
let inflightRefresh: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<ConnectionSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => snapshot;

export const getConnectionSnapshot = (): ConnectionSnapshot => snapshot;

/** Test-only: restore the module to its pristine state. */
export function resetConnectionStore(): void {
  snapshot = INITIAL;
  inflightRefresh = null;
  for (const listener of listeners) listener();
}

export function refreshConnectionStatus(): Promise<void> {
  if (inflightRefresh) return inflightRefresh;
  set({ phase: "loading", error: null });
  inflightRefresh = (async () => {
    const result = await githubApi.getStatus();
    if (result.ok) {
      set({ phase: "ready", status: result.data, unavailable: false, error: null });
    } else {
      set({
        phase: "error",
        unavailable: result.status === 503,
        error: result,
      });
    }
  })().finally(() => {
    inflightRefresh = null;
  });
  return inflightRefresh;
}

/** Sends the token once; it is never stored in this module. */
export async function connectGitHub(token: string): Promise<ApiFailure | null> {
  if (snapshot.busy) return null;
  set({ busy: "connect", error: null });
  const result = await githubApi.connect(token);
  if (result.ok) {
    set({ busy: null, phase: "ready", status: result.data, unavailable: false, error: null });
    return null;
  }
  set({ busy: null, unavailable: result.status === 503, error: result });
  return result;
}

export async function disconnectGitHub(): Promise<ApiFailure | null> {
  if (snapshot.busy) return null;
  set({ busy: "disconnect", error: null });
  const result = await githubApi.disconnect();
  if (result.ok) {
    set({ busy: null, phase: "ready", status: result.data, unavailable: false, error: null });
    return null;
  }
  set({ busy: null, unavailable: result.status === 503, error: result });
  return result;
}

/** Marks the connector as needing reconnection (e.g. after `CONNECTOR_AUTH_INVALID`). */
export function markConnectionStale(): void {
  if (snapshot.status?.connected) {
    set({ status: { ...snapshot.status, connected: false } });
  }
}

export function useGitHubConnection(options: { readonly autoLoad?: boolean } = {}) {
  const { autoLoad = true } = options;
  const state = useSyncExternalStore(subscribe, getSnapshot, () => INITIAL);

  useEffect(() => {
    if (autoLoad && snapshot.phase === "idle") void refreshConnectionStatus();
  }, [autoLoad]);

  return state;
}
