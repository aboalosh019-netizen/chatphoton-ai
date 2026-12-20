import type { Locale } from "@/config/i18n";

export interface LegalSection {
  readonly id: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

export interface LegalPageContent {
  readonly title: string;
  readonly subtitle: string;
  readonly effectiveDateLabel: string;
  readonly sections: readonly LegalSection[];
}

export interface BoundaryCopy {
  readonly notFoundBadge: string;
  readonly notFoundTitle: string;
  readonly notFoundDesc: string;
  readonly errorBadge: string;
  readonly errorTitle: string;
  readonly errorDesc: string;
  readonly tryAgainAction: string;
  readonly backToWorkspaceAction: string;
  readonly privacyLinkLabel: string;
  readonly termsLinkLabel: string;
  readonly pricingLinkLabel: string;
}

export const LEGAL_COPY: Record<
  Locale,
  {
    readonly privacy: LegalPageContent;
    readonly terms: LegalPageContent;
    readonly boundary: BoundaryCopy;
  }
> = {
  en: {
    privacy: {
      title: "Privacy Policy",
      subtitle:
        "How ChatPhoton AI collects, protects, and processes your account data, conversations, and attachments.",
      effectiveDateLabel: "Last updated: November 2026 · chatphoton.ai",
      sections: [
        {
          id: "account-data",
          heading: "1. Account & Authentication Data",
          paragraphs: [
            "When you create a ChatPhoton AI account, we store your verified email address, optional display name, avatar URL, interface preferences (theme, language direction, custom system instruction), subscription plan state, and daily message quota counters in Supabase PostgreSQL.",
            "Every database table enforces strict PostgreSQL Row Level Security (RLS) scoped to your server-verified session identifier (`auth.uid()`), ensuring no other user can read or modify your conversations or profile.",
          ],
        },
        {
          id: "ai-processing",
          heading: "2. AI Message Processing & Multi-Model Routing",
          paragraphs: [
            "To generate assistant responses, ChatPhoton AI transmits the trimmed recent context of your active conversation from our server-side Route Handlers to the upstream AI provider powering the model you selected — either the official Google Gemini API or a configured OpenAI-compatible cloud inference provider (for models such as Qwen 2.5 3B and Dolphin 2.9.3 12B).",
            "API keys and provider credentials live exclusively on the server and are never exposed to client browsers. When Google Search Grounding or the Safe URL Reader tool is enabled by you, relevant search queries or public HTTPS URLs are fetched server-side to ground the response.",
          ],
        },
        {
          id: "file-attachments",
          heading: "3. File Attachments & Private Storage",
          paragraphs: [
            "Uploaded images (PNG, JPEG, WEBP, GIF), PDFs, and text/code files are validated server-side against strict size caps (10 MB) and magic-byte signatures. Executable files are rejected and never executed.",
            "Accepted files are stored inside a private Supabase Storage bucket (`chat-attachments`) isolated under your user ID folder and accessed exclusively via short-lived authenticated signed URLs.",
          ],
        },
        {
          id: "quotas-and-codes",
          heading: "4. Fair-Use Quotas & Pro Activation Records",
          paragraphs: [
            "To maintain service reliability and fair access, we record daily aggregate message counts (`daily_usage`) keyed by UTC date and record redeemed Pro activation codes (`redeem_redemptions`) to prevent duplicate code reuse and calculate your active `pro_expires_at` timestamp.",
          ],
        },
        {
          id: "data-control",
          heading: "5. Data Control, Retention & Deletion",
          paragraphs: [
            "You can rename or delete individual conversations at any time from the sidebar, or clear all conversations from Workspace Settings. Deleting a conversation permanently removes its associated message records from your workspace.",
          ],
        },
      ],
    },
    terms: {
      title: "Terms of Service",
      subtitle:
        "Terms governing your access to ChatPhoton AI, multi-model AI tools, Fair-Use daily quotas, and Pro activation codes.",
      effectiveDateLabel: "Last updated: November 2026 · chatphoton.ai",
      sections: [
        {
          id: "service-scope",
          heading: "1. Service Overview & Eligibility",
          paragraphs: [
            "ChatPhoton AI (\"Your Intelligence. One Interface.\") provides a multi-model AI workspace accessible across desktop, Android, and iOS browsers. You are responsible for maintaining the confidentiality of your account credentials and all activity under your session.",
          ],
        },
        {
          id: "ai-models",
          heading: "2. AI Outputs & Uncensored / Direct Cloud Models",
          paragraphs: [
            "AI responses are generated probabilistically and may contain inaccuracies; always verify critical engineering, legal, medical, or financial outputs independently.",
            "Certain cloud models in the catalog (marked \"Direct\" / uncensored, such as Qwen 2.5 3B Uncensored and Dolphin 2.9.3 12B Uncensored) bypass local pre-flight style filtering for creative writing and direct analysis. You remain solely responsible for lawful use in your jurisdiction and must never use any model for illegal exploitation, malware distribution, cyberattacks, or real-world harm.",
          ],
        },
        {
          id: "fair-use-quotas",
          heading: "3. Plans & Fair-Use Daily Quotas",
          paragraphs: [
            "Free accounts include 10 Fast-model messages per UTC day (up to 200 Fast messages per rolling 30-day cycle, 0 Pro messages, 1,000-character input cap, and a 4,000-token context window). Eligible accounts with a verified @gmail.com address (without '+' aliases) may receive a one-time trial of 3 Pro-model messages (700-character input cap) once Pro-tier models are available. ChatPhoton Pro accounts include strictly separate Fair-Use buckets of 100 Fast-model messages plus 100 Pro-model messages per UTC day (up to 2,000 Fast + 1,500 Pro messages per rolling 30-day cycle), a 4,000-character input cap, an 8,000-token context window, and up to 2 image attachments per message. Pro-tier models are enabled as they launch, and the Pro-model bucket applies only to them.",
            "Daily counters reset automatically at 00:00 UTC, and 3-month passes grant 3 separate renewing 30-day cycles (90 days), not a lump-sum balance. Automated scraping, account sharing, disposable-email trial farming, or bypassing rate limits and quota guards is prohibited.",
          ],
        },
        {
          id: "redeem-codes",
          heading: "4. Pro Activation Codes",
          paragraphs: [
            "ChatPhoton Pro access may be activated using official `PHOTON-XXXX-XXXX` redeem codes on `/pricing`. Each code can be redeemed once per account up to its configured `max_uses` limit before expiration. Redeeming an additional valid code while Pro is active stacks the new duration onto your current `pro_expires_at` date.",
            "Activation codes carry no cash redemption value and may be revoked if obtained fraudulently or distributed in violation of these terms.",
          ],
        },
        {
          id: "security-rules",
          heading: "5. Platform Security & Acceptable Use",
          paragraphs: [
            "You may not probe internal infrastructure, attempt SSRF or privilege escalation, upload disguised executables, or interfere with service availability. We reserve the right to suspend accounts that abuse platform security or upstream AI providers.",
          ],
        },
      ],
    },
    boundary: {
      notFoundBadge: "Error 404",
      notFoundTitle: "Page not found",
      notFoundDesc:
        "The page or conversation link you requested doesn't exist or may have been moved.",
      errorBadge: "Workspace Error",
      errorTitle: "Something went wrong",
      errorDesc:
        "An unexpected client error interrupted this view. You can retry rendering or return directly to your ChatPhoton AI workspace.",
      tryAgainAction: "Try again",
      backToWorkspaceAction: "Return to workspace",
      privacyLinkLabel: "Privacy Policy",
      termsLinkLabel: "Terms of Service",
      pricingLinkLabel: "Plans & Redeem",
    },
  },
  ar: {
    privacy: {
      title: "سياسة الخصوصية",
      subtitle:
        "كيف تعالج منصة ChatPhoton AI بيانات حسابك ومحادثاتك ومرفقاتك وتحميها بأعلى معايير الأمان.",
      effectiveDateLabel: "آخر تحديث: نوفمبر 2026 · chatphoton.ai",
      sections: [
        {
          id: "account-data",
          heading: "1. بيانات الحساب والمصادقة",
          paragraphs: [
            "عند إنشاء حساب في ChatPhoton AI، نخزّن بريدك الإلكتروني الموثّق والاسم المعروض وتفضيلات الواجهة (السمة، اللغة، وتعليمات النظام المخصصة) وحالة باقة الاشتراك وعدّادات الاستخدام اليومي في قاعدة بيانات Supabase PostgreSQL.",
            "تخضع جميع الجداول لسياسات أمان صفوف صارمة (Row Level Security) مرتبطة بمعرّف جلستك الموثّق على الخادم (`auth.uid()`)، بحيث لا يمكن لأي مستخدم آخر الاطلاع على محادثاتك أو تعديلها.",
          ],
        },
        {
          id: "ai-processing",
          heading: "2. معالجة رسائل الذكاء الاصطناعي وتوجيه النماذج",
          paragraphs: [
            "لتوليد الإجابات، يرسل الخادم السياق الحديث للمحادثة النشطة إلى مزوّد النموذج الذي اخترته — سواء واجهة Google Gemini الرسمية أو مزوّد السحابة المتوافق مع OpenAI لتشغيل نماذج مثل Qwen 2.5 3B و Dolphin 2.9.3 12B.",
            "تُحفظ جميع مفاتيح واجهات البرمجة (API Keys) حصرياً على الخادم ولا تُكشف للمتصفح مطلقاً. وعند تفعيل البحث عبر Google أو قارئ الروابط الآمن، تُجلب النتائج العامة عبر الخادم لدعم الإجابة بالمصادر.",
          ],
        },
        {
          id: "file-attachments",
          heading: "3. الملفات المرفقة والتخزين الخاص",
          paragraphs: [
            "تُفحص الصور وملفات PDF والملفات النصية والبرمجية المرفوعة على الخادم للتحقق من الحجم الأقصى (10 ميغابايت) والبصمة الرقمية للملف، ويُحظر رفع أو تنفيذ أي ملفات تنفيذية.",
            "تُحفظ المرفقات المقبولة في حاوية تخزين خاصة (`chat-attachments`) معزولة داخل مجلد معرّف المستخدم الخاص بك ولا تُفتح إلا عبر روابط موقّتة ومؤمّنة.",
          ],
        },
        {
          id: "quotas-and-codes",
          heading: "4. حصص الاستخدام العادل وسجلات أكواد التفعيل",
          paragraphs: [
            "لضمان استقرار الخدمة وعدالة التوزيع، نسجّل إجمالي عدد الرسائل اليومية (`daily_usage`) وفق توقيت UTC، كما نحتفظ بسجل أكواد التفعيل المستخدمة (`redeem_redemptions`) لمنع تكرار استخدام الكود وحساب تاريخ انتهاء باقة Pro بدقة.",
          ],
        },
        {
          id: "data-control",
          heading: "5. التحكم في البيانات والحذف",
          paragraphs: [
            "يمكنك إعادة تسمية أي محادثة أو حذفها في أي وقت من الشريط الجانبي، أو مسح جميع المحادثات من إعدادات مساحة العمل، مما يؤدي إلى حذف رسائلها نهائياً من حسابك.",
          ],
        },
      ],
    },
    terms: {
      title: "شروط الخدمة",
      subtitle:
        "الشروط المنظّمة لاستخدام منصة ChatPhoton AI والنماذج السحابية وحصص الاستخدام اليومي وأكواد باقة Pro.",
      effectiveDateLabel: "آخر تحديث: نوفمبر 2026 · chatphoton.ai",
      sections: [
        {
          id: "service-scope",
          heading: "1. نطاق الخدمة وأهلية الاستخدام",
          paragraphs: [
            "توفّر منصة ChatPhoton AI (\"ذكاؤك الكامل. في واجهة واحدة.\") مساحة عمل ذكية متعددة النماذج عبر متصفحات الحاسوب وأجهزة Android و iOS. يتحمّل المستخدم مسؤولية الحفاظ على سرية بيانات دخوله وجميع الأنشطة التي تتم عبر حسابه.",
          ],
        },
        {
          id: "ai-models",
          heading: "2. مخرجات الذكاء الاصطناعي والنماذج السحابية غير المقيّدة",
          paragraphs: [
            "تُولَّد إجابات الذكاء الاصطناعي بصورة احتمالية وقد تتضمن أخطاء؛ لذا يجب دائماً مراجعة المخرجات الهندسية أو القانونية أو الطبية أو المالية بصورة مستقلة.",
            "تتضمن المنصة نماذج سحابية موسومة بـ \"غير مقيّد / Direct\" (مثل Qwen 2.5 3B Uncensored و Dolphin 2.9.3 12B Uncensored) تتجاوز فلتر الصياغة المحلي لأغراض الكتابة الإبداعية والتحليل المباشر. يظل المستخدم وحده مسؤولاً عن الالتزام بالقوانين المعمول بها، ويُحظر تماماً استخدام أي نموذج في استغلال القاصرين أو تطوير البرمجيات الخبيثة أو الهجمات السيبرانية أو إلحاق الضرر بالآخرين.",
          ],
        },
        {
          id: "fair-use-quotas",
          heading: "3. الباقات وحصص الاستخدام العادل اليومية",
          paragraphs: [
            "تمنح الباقة المجانية 10 رسائل يومياً للنماذج السريعة (حتى 200 رسالة سريعة لكل دورة متجددة مدتها 30 يوماً، و0 لرسائل Pro، بحد 1,000 حرف للرسالة ونافذة سياق 4,000 توكن). وقد تحصل الحسابات المؤهلة ببريد @gmail.com موثّق (بدون علامة +) على تجربة مجانية لمرة واحدة تشمل 3 رسائل على نماذج Pro (بحد 700 حرف للرسالة) عند توفر نماذج Pro. وتمنح باقة ChatPhoton Pro حصتين منفصلتين تماماً بواقع 100 رسالة للنماذج السريعة + 100 رسالة لنماذج Pro يومياً (وبسقف متجدد لآخر 30 يوماً قدره 2,000 Fast + 1,500 Pro)، وحد 4,000 حرف للرسالة وسياق 8,000 توكن وحتى صورتين لكل رسالة. وتُفعَّل نماذج Pro فور إطلاقها، وتنطبق حصة Pro عليها فقط.",
            "تتجدد الحصص اليومية تلقائياً عند الساعة 00:00 بتوقيت UTC، وتمنح باقة الـ 3 أشهر 3 دورات شهرية متجددة ومنفصلة (90 يوماً) وليست رصيداً مجمّعاً. ويُمنع الأتمتة المفرطة أو مشاركة الحسابات أو التحايل على ضوابط التجربة والحصص.",
          ],
        },
        {
          id: "redeem-codes",
          heading: "4. أكواد تفعيل اشتراك Pro",
          paragraphs: [
            "يمكن تفعيل باقة ChatPhoton Pro عبر أكواد التفعيل الرسمية بصيغة `PHOTON-XXXX-XXXX` من صفحة الباقات (`/pricing`). يُستخدم الكود مرة واحدة لكل حساب ضمن الحد الأقصى المسموح به قبل تاريخ انتهاء صلاحيته. وعند تفعيل كود إضافي أثناء سريان اشتراك Pro تُضاف المدة الجديدة تلقائياً فوق تاريخ الانتهاء الحالي.",
            "لا تحمل أكواد التفعيل قيمة نقدية قابلة للاسترداد، ويحق للإدارة إيقاف أي كود تم الحصول عليه بطرق غير مشروعة.",
          ],
        },
        {
          id: "security-rules",
          heading: "5. أمن المنصة والاستخدام المقبول",
          paragraphs: [
            "يُحظر فحص البنية الداخلية أو محاولة رفع الصلاحيات أو رفع ملفات تنفيذية مموّهة أو تعطيل توافر الخدمة. وتحتفظ المنصة بحق تعليق الحسابات التي تنتهك الضوابط الأمنية.",
          ],
        },
      ],
    },
    boundary: {
      notFoundBadge: "خطأ 404",
      notFoundTitle: "الصفحة غير موجودة",
      notFoundDesc:
        "الرابط أو الصفحة التي طلبتها غير موجودة أو ربما تم نقلها.",
      errorBadge: "تنبيه في الواجهة",
      errorTitle: "حدث خطأ غير متوقع",
      errorDesc:
        "تعذّر عرض هذه الصفحة بسبب خطأ طارئ. يمكنك إعادة المحاولة أو العودة مباشرة إلى مساحة عمل ChatPhoton AI.",
      tryAgainAction: "إعادة المحاولة",
      backToWorkspaceAction: "العودة إلى مساحة العمل",
      privacyLinkLabel: "سياسة الخصوصية",
      termsLinkLabel: "شروط الخدمة",
      pricingLinkLabel: "الباقات والتفعيل",
    },
  },
};
