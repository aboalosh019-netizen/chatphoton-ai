"use client";

import type { Persona } from "@/types/persona";
import {
  PERSONAS_STORAGE_KEY,
  ACTIVE_PERSONA_ID_STORAGE_KEY,
  BUILT_IN_PERSONAS,
} from "@/types/persona";

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function getStoredPersonas(): Persona[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PERSONAS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Persona[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setStoredPersonas(personas: Persona[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PERSONAS_STORAGE_KEY, JSON.stringify(personas));
  } catch {
    // Ignore quota exceeded or other storage errors
  }
}

export function loadPersonas(): Persona[] {
  const stored = getStoredPersonas();
  const builtInIds = new Set(BUILT_IN_PERSONAS.map((p) => p.id));
  const hasAllBuiltIn = BUILT_IN_PERSONAS.every((bp) =>
    stored.some((p) => p.id === bp.id && p.isBuiltIn),
  );

  if (!hasAllBuiltIn) {
    const merged = [...BUILT_IN_PERSONAS, ...stored.filter((p) => !builtInIds.has(p.id))];
    setStoredPersonas(merged);
    return merged;
  }
  return stored;
}

export function savePersonas(personas: Persona[]): void {
  setStoredPersonas(personas);
}

export function createPersona(
  data: Omit<Persona, "id" | "createdAt" | "updatedAt" | "isBuiltIn">,
): Persona {
  const now = new Date().toISOString();
  const persona: Persona = {
    ...data,
    id: generateId(),
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
  };
  const current = loadPersonas();
  savePersonas([...current, persona]);
  return persona;
}

export function updatePersona(
  id: string,
  patch: Partial<Omit<Persona, "id" | "createdAt" | "isBuiltIn">>,
): Persona | null {
  const current = loadPersonas();
  const index = current.findIndex((p) => p.id === id);
  if (index === -1) return null;
  const existing = current[index];
  if (!existing || existing.isBuiltIn) return null;
  const updated: Persona = {
    ...existing,
    ...patch,
    id: existing.id,
    createdAt: existing.createdAt,
    isBuiltIn: existing.isBuiltIn,
    updatedAt: new Date().toISOString(),
  };
  const next = [...current];
  next[index] = updated;
  savePersonas(next);
  return updated;
}

export function deletePersona(id: string): boolean {
  const current = loadPersonas();
  const persona = current.find((p) => p.id === id);
  if (!persona || persona.isBuiltIn) return false;
  const next = current.filter((p) => p.id !== id);
  savePersonas(next);
  return true;
}

export function duplicatePersona(id: string): Persona | null {
  const current = loadPersonas();
  const persona = current.find((p) => p.id === id);
  if (!persona) return null;
  const now = new Date().toISOString();
  const duplicated: Persona = {
    ...persona,
    id: generateId(),
    name: `${persona.name} (Copy)`,
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
  };
  savePersonas([...current, duplicated]);
  return duplicated;
}

export function getActivePersonaId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(ACTIVE_PERSONA_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setActivePersonaId(id: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (id) {
      window.localStorage.setItem(ACTIVE_PERSONA_ID_STORAGE_KEY, id);
    } else {
      window.localStorage.removeItem(ACTIVE_PERSONA_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getActivePersona(): Persona | null {
  const id = getActivePersonaId();
  if (!id) return null;
  const personas = loadPersonas();
  return personas.find((p) => p.id === id) ?? null;
}

export function clearActivePersona(): void {
  setActivePersonaId(null);
}