import type { Metadata } from "next";

import { LegalDocumentView } from "@/components/settings/legal-document-view";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How ChatPhoton AI protects your account data, conversations, multimodal attachments, and daily usage quotas.",
  alternates: {
    canonical: "/privacy",
  },
};

export default function PrivacyPage() {
  return <LegalDocumentView docType="privacy" />;
}
