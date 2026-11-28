import type { Metadata } from "next";

import { LegalDocumentView } from "@/components/settings/legal-document-view";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms governing ChatPhoton AI multi-model access, uncensored cloud models, Fair-Use daily quotas, and Pro activation codes.",
  alternates: {
    canonical: "/terms",
  },
};

export default function TermsPage() {
  return <LegalDocumentView docType="terms" />;
}
