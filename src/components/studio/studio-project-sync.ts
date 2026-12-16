/**
 * Pure helpers bridging the in-memory Studio workspace and cloud project
 * history: timeline serialization (prose only, never code blobs) and exact
 * restoration of a project or of one specific version.
 */
import {
  composeStudioReply,
  stripStudioCode,
} from "@/components/studio/studio-code-extractor";
import {
  INITIAL_SESSION_STATE,
  type HandoffMarker,
  type StudioSessionState,
} from "@/components/studio/studio-handoff";
import type { StudioVersion } from "@/components/studio/studio-versions";
import {
  MAX_STUDIO_PROMPT_SUMMARY_CHARS,
  normalizeTimeline,
  sanitizeTimelineText,
  type StudioProjectDetail,
  type StudioProjectVersionDto,
  type StudioTimelineEntry,
} from "@/lib/studio/projects";

export interface SyncMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | "handoff";
  readonly content: string;
  readonly status: "streaming" | "done" | "stopped" | "error";
  readonly handoff?: HandoffMarker;
}

/** Lightweight timeline: user prompts, assistant prose, handoff dividers. */
export function serializeTimeline(
  messages: readonly SyncMessage[],
  versions: readonly Pick<StudioVersion, "id" | "versionNumber">[],
): StudioTimelineEntry[] {
  const versionById = new Map(versions.map((v) => [v.id, v.versionNumber]));
  const entries: StudioTimelineEntry[] = [];
  for (const m of messages) {
    if (m.role === "handoff") {
      if (m.handoff) {
        entries.push({
          type: "handoff",
          sessionNumber: m.handoff.sessionNumber,
          versionNumber: m.handoff.versionNumber,
        });
      }
    } else if (m.role === "user") {
      entries.push({ type: "user", text: m.content });
    } else if (m.status === "done" || m.status === "stopped") {
      const versionNumber = versionById.get(m.id);
      const text = stripStudioCode(m.content);
      entries.push(versionNumber ? { type: "assistant", text, versionNumber } : { type: "assistant", text });
    }
  }
  return normalizeTimeline(entries);
}

/** Timeline snapshot ending at (and including) the message that built `versionId`. */
export function serializeVersionTimeline(
  messages: readonly SyncMessage[],
  versions: readonly Pick<StudioVersion, "id" | "versionNumber">[],
  versionId: string,
): StudioTimelineEntry[] {
  const end = messages.findIndex((m) => m.id === versionId);
  return serializeTimeline(end < 0 ? messages : messages.slice(0, end + 1), versions);
}

export function toPromptSummary(prompt: string): string {
  return sanitizeTimelineText(prompt.replace(/\s+/g, " "), MAX_STUDIO_PROMPT_SUMMARY_CHARS);
}

export function fromVersionDto(dto: StudioProjectVersionDto): StudioVersion {
  const createdAt = Date.parse(dto.createdAt);
  return {
    id: dto.id,
    versionNumber: dto.versionNumber,
    promptSummary: dto.promptSummary,
    code: dto.code,
    lineCount: dto.lineCount,
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
    sessionNumber: dto.sessionNumber,
    timeline: dto.timeline,
  };
}

/**
 * Rebuilds transcript messages from a timeline. Assistant turns linked to a
 * loaded version get that version's id and its code re-attached, so the
 * project card, version selection and follow-up history all work.
 */
export function restoreTimelineMessages(
  timeline: readonly StudioTimelineEntry[],
  versions: readonly StudioVersion[],
  createId: () => string,
): SyncMessage[] {
  const byNumber = new Map(versions.map((v) => [v.versionNumber, v]));
  const used = new Set<string>();
  return timeline.map((entry): SyncMessage => {
    if (entry.type === "handoff") {
      return {
        id: createId(),
        role: "handoff",
        content: "",
        status: "done",
        handoff: { sessionNumber: entry.sessionNumber, versionNumber: entry.versionNumber },
      };
    }
    if (entry.type === "user") {
      return { id: createId(), role: "user", content: entry.text, status: "done" };
    }
    const version = entry.versionNumber ? byNumber.get(entry.versionNumber) : undefined;
    if (version && !used.has(version.id)) {
      used.add(version.id);
      return {
        id: version.id,
        role: "assistant",
        content: composeStudioReply(entry.text, version.code, true),
        status: "done",
      };
    }
    return { id: createId(), role: "assistant", content: entry.text, status: "done" };
  });
}

export interface RestoredProject {
  readonly messages: SyncMessage[];
  readonly versions: StudioVersion[];
  readonly session: StudioSessionState;
  readonly conversationId: string | null;
}

/**
 * Restores a cloud project at its latest version. With a live conversation the
 * current session resumes after its last divider; without one the segment is
 * empty, so the next prompt performs a clean "carry" handoff.
 */
export function restoreProject(
  project: StudioProjectDetail,
  versionDtos: readonly StudioProjectVersionDto[],
  createId: () => string,
): RestoredProject {
  const versions = [...versionDtos]
    .sort((a, b) => a.versionNumber - b.versionNumber)
    .map(fromVersionDto);
  const latest = versions[versions.length - 1];
  const timeline =
    project.timeline.length > 0 ? project.timeline : (latest?.timeline ?? []);
  const messages = restoreTimelineMessages(timeline, versions, createId);
  // Always surface the latest build, even if its timeline entry was trimmed.
  if (latest && !messages.some((m) => m.id === latest.id)) {
    messages.push({
      id: latest.id,
      role: "assistant",
      content: composeStudioReply("", latest.code, true),
      status: "done",
    });
  }

  let lastDivider = -1;
  messages.forEach((m, i) => {
    if (m.role === "handoff") lastDivider = i;
  });
  const conversationId = project.activeConversationId;
  const session: StudioSessionState = {
    ...INITIAL_SESSION_STATE,
    sessionNumber: Math.max(1, project.sessionNumber),
    segmentStartIndex: conversationId ? Math.max(0, lastDivider) : messages.length,
  };
  return { messages, versions, session, conversationId };
}

export interface VersionContext {
  readonly code: string;
  readonly timeline: readonly StudioTimelineEntry[];
  readonly sessionNumber: number;
  readonly versionNumber: number;
}

/** The exact code + timeline + session context saved with one version. */
export function restoreVersionContext(
  versions: readonly StudioVersion[],
  versionId: string,
  fallbackSessionNumber = 1,
): VersionContext | null {
  const version = versions.find((v) => v.id === versionId);
  if (!version) return null;
  return {
    code: version.code,
    timeline: version.timeline ?? [],
    sessionNumber: version.sessionNumber ?? fallbackSessionNumber,
    versionNumber: version.versionNumber,
  };
}

/** User turns of a version's timeline, used as the handoff goal/edits. */
export function timelineUserTurns(
  timeline: readonly StudioTimelineEntry[],
): { role: "user"; content: string }[] {
  return timeline
    .filter((e): e is Extract<StudioTimelineEntry, { type: "user" }> => e.type === "user")
    .map((e) => ({ role: "user", content: e.text }));
}
