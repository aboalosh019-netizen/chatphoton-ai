/**
 * Minimal DOM matchers so UI tests need no extra dependency (jest-dom is not installed).
 * Import this module for its side effect in every `// @vitest-environment jsdom` test.
 */
import { expect } from "vitest";

interface DomMatchers<R = unknown> {
  toBeInTheDocument(): R;
  toHaveTextContent(text: string | RegExp): R;
  toHaveAttribute(name: string, value?: string): R;
  toBeDisabled(): R;
  toBeEnabled(): R;
  toHaveFocus(): R;
}

declare module "vitest" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-empty-object-type
  interface Assertion<R extends void | Promise<void> = void, T = unknown> extends DomMatchers<R> {}
}

const asElement = (received: unknown): Element => {
  if (!(received instanceof Element)) throw new TypeError("Expected a DOM element.");
  return received;
};

expect.extend({
  toBeInTheDocument(received: unknown) {
    const pass = received instanceof Element && received.ownerDocument.contains(received);
    return { pass, message: () => `expected element ${pass ? "not " : ""}to be in the document` };
  },
  toHaveTextContent(received: unknown, expected: string | RegExp) {
    const text = (asElement(received).textContent ?? "").replace(/\s+/g, " ").trim();
    const pass = typeof expected === "string" ? text.includes(expected) : expected.test(text);
    return { pass, message: () => `expected text "${text}" ${pass ? "not " : ""}to contain ${String(expected)}` };
  },
  toHaveAttribute(received: unknown, name: string, value?: string) {
    const el = asElement(received);
    const actual = el.getAttribute(name);
    const pass = value === undefined ? actual !== null : actual === value;
    return {
      pass,
      message: () => `expected attribute ${name}=${String(value)} ${pass ? "not " : ""}on element (actual: ${String(actual)})`,
    };
  },
  toBeDisabled(received: unknown) {
    const el = asElement(received) as HTMLButtonElement;
    return { pass: el.disabled === true, message: () => `expected element ${el.disabled ? "not " : ""}to be disabled` };
  },
  toBeEnabled(received: unknown) {
    const el = asElement(received) as HTMLButtonElement;
    return { pass: el.disabled === false, message: () => `expected element ${el.disabled ? "" : "not "}to be enabled` };
  },
  toHaveFocus(received: unknown) {
    const el = asElement(received);
    const pass = el.ownerDocument.activeElement === el;
    return { pass, message: () => `expected element ${pass ? "not " : ""}to have focus` };
  },
});
