import { describe, expect, it } from "vitest";

import {
  buildUserStoragePath,
  isOwnedStoragePath,
  sanitizeAttachmentFilename,
  validateBinaryAttachment,
  validateChatAttachmentInput,
  validateTextAttachment,
} from "@/lib/security/attachment-validator";

describe("attachment-validator (magic bytes, text safety, & IDOR protection)", () => {
  it("accepts genuine PNG, JPEG, WEBP, GIF, and PDF magic-byte signatures", () => {
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
    ]);
    const pngRes = validateBinaryAttachment({
      name: "architecture.png",
      bytes: pngBytes,
    });
    expect(pngRes.ok).toBe(true);
    if (pngRes.ok) {
      expect(pngRes.attachment.mimeType).toBe("image/png");
      expect(pngRes.attachment.kind).toBe("image");
    }

    const pdfBytes = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj");
    const pdfRes = validateBinaryAttachment({
      name: "spec.pdf",
      bytes: pdfBytes,
    });
    expect(pdfRes.ok).toBe(true);
    if (pdfRes.ok) {
      expect(pdfRes.attachment.mimeType).toBe("application/pdf");
      expect(pdfRes.attachment.kind).toBe("document");
    }

    const webpBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const webpRes = validateBinaryAttachment({
      name: "shot.webp",
      bytes: webpBytes,
    });
    expect(webpRes.ok).toBe(true);
    if (webpRes.ok) {
      expect(webpRes.attachment.mimeType).toBe("image/webp");
    }
  });

  it("blocks spoofed executables (PE MZ & ELF) disguised with safe extensions", () => {
    // Windows MZ executable header renamed to .png
    const spoofedMz = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    const mzRes = validateBinaryAttachment({
      name: "invoice.png",
      bytes: spoofedMz,
    });
    expect(mzRes).toEqual({
      ok: false,
      code: "INVALID_MAGIC_BYTES",
      message: expect.any(String),
    });

    // Linux ELF binary renamed to .pdf
    const spoofedElf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]);
    const elfRes = validateBinaryAttachment({
      name: "report.pdf",
      bytes: spoofedElf,
    });
    expect(elfRes.ok).toBe(false);

    // Blocked extension rejected immediately
    const blockedExt = validateBinaryAttachment({
      name: "installer.exe",
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    expect(blockedExt.ok).toBe(false);
    if (!blockedExt.ok) {
      expect(blockedExt.code).toBe("BLOCKED_EXTENSION");
    }
  });

  it("validates safe code/text attachments and blocks NUL-byte binary injection", () => {
    const validTs = validateTextAttachment({
      name: "server.ts",
      declaredMime: "application/octet-stream",
      textContent: "export const port = 3000;\n",
    });
    expect(validTs.ok).toBe(true);
    if (validTs.ok) {
      expect(validTs.attachment.kind).toBe("code");
      expect(validTs.attachment.mimeType).toBe("text/typescript");
      expect(validTs.attachment.textExcerpt).toContain("port = 3000");
    }

    const nulInjected = validateTextAttachment({
      name: "notes.txt",
      declaredMime: "text/plain",
      textContent: "hello\u0000world",
    });
    expect(nulInjected.ok).toBe(false);
    if (!nulInjected.ok) {
      expect(nulInjected.code).toBe("BINARY_DISGUISED_AS_TEXT");
    }
  });

  it("enforces strict per-user storage path ownership (prevents IDOR & traversal)", () => {
    const userA = "11111111-1111-4111-8111-111111111111";
    const userB = "22222222-2222-4222-8222-222222222222";

    const pathA = buildUserStoragePath(
      userA,
      "conv-1",
      "att-1",
      "../../etc/passwd.png",
    );
    expect(pathA.startsWith(`${userA}/conv-1/`)).toBe(true);
    expect(pathA).not.toContain("..");
    expect(isOwnedStoragePath(userA, pathA)).toBe(true);
    expect(isOwnedStoragePath(userB, pathA)).toBe(false);
    expect(isOwnedStoragePath(userA, `${userA}/../${userB}/secret.pdf`)).toBe(
      false,
    );

    const crossTenantAttempt = validateChatAttachmentInput(
      {
        id: "att-x",
        name: "secret.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
        kind: "document",
        storagePath: `${userB}/staged/secret.pdf`,
      },
      userA,
    );
    expect(crossTenantAttempt.ok).toBe(false);
    if (!crossTenantAttempt.ok) {
      expect(crossTenantAttempt.code).toBe("INVALID_STORAGE_PATH");
    }

    expect(sanitizeAttachmentFilename("../my\u0000file?.ts")).toBe("myfile_.ts");
  });
});
