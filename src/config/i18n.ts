export type Locale = "en" | "ar";
export type Direction = "ltr" | "rtl";

export function getDirection(locale: Locale): Direction {
  return locale === "ar" ? "rtl" : "ltr";
}

export interface SuggestedPromptItem {
  readonly id: string;
  readonly category: string;
  readonly title: string;
  readonly prompt: string;
}

export interface Dictionary {
  readonly localeLabel: string;
  readonly switchLanguageLabel: string;
  readonly nav: {
    readonly newChat: string;
    readonly searchPlaceholder: string;
    readonly clearSearch: string;
    readonly pinned: string;
    readonly today: string;
    readonly previous7Days: string;
    readonly older: string;
    readonly noConversationsTitle: string;
    readonly noConversationsHint: string;
    readonly noSearchMatches: string;
    readonly settings: string;
    readonly collapseSidebar: string;
    readonly expandSidebar: string;
    readonly openMenu: string;
    readonly closeMenu: string;
    readonly rename: string;
    readonly delete: string;
    readonly pin: string;
    readonly unpin: string;
    readonly conversationActions: string;
    readonly untitledChat: string;
  };
  readonly profile: {
    readonly guestName: string;
    readonly guestStatus: string;
    readonly signIn: string;
    readonly createAccount: string;
    readonly appearance: string;
    readonly themeDark: string;
    readonly themeLight: string;
    readonly themeSystem: string;
    readonly language: string;
  };
  readonly header: {
    readonly selectModel: string;
    readonly modelCapabilities: string;
    readonly contextWindow: string;
    readonly visionBadge: string;
    readonly thinkingBadge: string;
    readonly tierFast: string;
    readonly tierBalanced: string;
    readonly tierReasoning: string;
    readonly tierPreview: string;
  };
  readonly welcome: {
    readonly greetingMorning: string;
    readonly greetingAfternoon: string;
    readonly greetingEvening: string;
    readonly tagline: string;
    readonly subtitle: string;
    readonly centeredComposerLabel: string;
    readonly dockedComposerLabel: string;
    readonly promptsHeading: string;
    readonly suggestedPrompts: readonly SuggestedPromptItem[];
  };
  readonly chat: {
    readonly you: string;
    readonly assistant: string;
    readonly copyMessage: string;
    readonly copiedToast: string;
    readonly copyCode: string;
    readonly streamingLabel: string;
    readonly queuedLocalBadge: string;
    readonly scrollToBottom: string;
    readonly emptyThread: string;
    readonly dismissBanner: string;
    readonly phase2BackendNoticeTitle: string;
    readonly phase2BackendNoticeDesc: string;
  };
  readonly composer: {
    readonly placeholder: string;
    readonly send: string;
    readonly stop: string;
    readonly attachFile: string;
    readonly removeAttachment: string;
    readonly shortcutHint: string;
    readonly maxAttachmentsToast: string;
    readonly blockedFileToast: string;
    readonly unsupportedFileToast: string;
    readonly fileTooLargeToast: string;
    readonly emptyFileToast: string;
  };
  readonly dialogs: {
    readonly renameTitle: string;
    readonly renameDescription: string;
    readonly renamePlaceholder: string;
    readonly save: string;
    readonly cancel: string;
    readonly deleteTitle: string;
    readonly deleteDescription: string;
    readonly confirmDelete: string;
    readonly renamedToast: string;
    readonly deletedToast: string;
    readonly pinnedToast: string;
    readonly unpinnedToast: string;
  };
  readonly settings: {
    readonly title: string;
    readonly description: string;
    readonly tabGeneral: string;
    readonly tabAppearance: string;
    readonly tabData: string;
    readonly defaultModelLabel: string;
    readonly defaultModelHint: string;
    readonly centeredComposerSetting: string;
    readonly centeredComposerHint: string;
    readonly enterToSendSetting: string;
    readonly enterToSendHint: string;
    readonly themeLabel: string;
    readonly themeHint: string;
    readonly languageLabel: string;
    readonly languageHint: string;
    readonly clearWorkspaceLabel: string;
    readonly clearWorkspaceHint: string;
    readonly clearWorkspaceAction: string;
    readonly workspaceClearedToast: string;
    readonly settingsSavedToast: string;
    readonly backToChat: string;
  };
  readonly auth: {
    readonly signInTitle: string;
    readonly signInSubtitle: string;
    readonly signUpTitle: string;
    readonly signUpSubtitle: string;
    readonly emailLabel: string;
    readonly emailPlaceholder: string;
    readonly passwordLabel: string;
    readonly passwordPlaceholder: string;
    readonly fullNameLabel: string;
    readonly fullNamePlaceholder: string;
    readonly continueButton: string;
    readonly noAccountPrompt: string;
    readonly haveAccountPrompt: string;
    readonly phase3AuthNotice: string;
    readonly returnToWorkspace: string;
  };
}

export const dictionaries: Record<Locale, Dictionary> = {
  en: {
    localeLabel: "English",
    switchLanguageLabel: "العربية",
    nav: {
      newChat: "New chat",
      searchPlaceholder: "Search conversations…",
      clearSearch: "Clear search",
      pinned: "Pinned",
      today: "Today",
      previous7Days: "Previous 7 days",
      older: "Older",
      noConversationsTitle: "No conversations yet",
      noConversationsHint: "Start a new chat or pick a prompt to begin.",
      noSearchMatches: "No conversations match your search.",
      settings: "Settings",
      collapseSidebar: "Collapse sidebar",
      expandSidebar: "Expand sidebar",
      openMenu: "Open navigation drawer",
      closeMenu: "Close navigation drawer",
      rename: "Rename",
      delete: "Delete",
      pin: "Pin",
      unpin: "Unpin",
      conversationActions: "Conversation options",
      untitledChat: "New conversation",
    },
    profile: {
      guestName: "Guest Session",
      guestStatus: "Local workspace · Cloud sync in Phase 3",
      signIn: "Sign in",
      createAccount: "Create account",
      appearance: "Appearance",
      themeDark: "Dark",
      themeLight: "Light",
      themeSystem: "System",
      language: "Language",
    },
    header: {
      selectModel: "Select Gemini model",
      modelCapabilities: "Verified Google Gemini Models",
      contextWindow: "context",
      visionBadge: "Vision",
      thinkingBadge: "Reasoning",
      tierFast: "Fast",
      tierBalanced: "Balanced",
      tierReasoning: "Pro",
      tierPreview: "Preview",
    },
    welcome: {
      greetingMorning: "Good morning",
      greetingAfternoon: "Good afternoon",
      greetingEvening: "Good evening",
      tagline: "Your Intelligence. One Interface.",
      subtitle:
        "Draft code, analyze documents, and reason across complex problems in English or Arabic.",
      centeredComposerLabel: "Centered composer",
      dockedComposerLabel: "Bottom composer",
      promptsHeading: "Suggested starting points",
      suggestedPrompts: [
        {
          id: "arch",
          category: "Architecture",
          title: "Design a secure multi-tenant schema",
          prompt:
            "Design a PostgreSQL schema with strict Row Level Security policies for a multi-workspace SaaS app, including indexes for cursor pagination.",
        },
        {
          id: "code",
          category: "Engineering",
          title: "Review TypeScript streaming handler",
          prompt:
            "Show me a clean, cancellation-safe TypeScript pattern for streaming Server-Sent Events from a Next.js Route Handler with AbortController.",
        },
        {
          id: "analysis",
          category: "Analysis",
          title: "Compare tradeoffs clearly",
          prompt:
            "Compare server-side session cookies vs. short-lived JWTs with refresh rotation across mobile browsers, latency, and revocation.",
        },
        {
          id: "bilingual",
          category: "Writing",
          title: "Executive product brief",
          prompt:
            "Write a concise one-page product launch brief with clear problem statement, target audience, measurable milestones, and risk mitigations.",
        },
      ],
    },
    chat: {
      you: "You",
      assistant: "NEXA AI",
      copyMessage: "Copy message",
      copiedToast: "Copied to clipboard",
      copyCode: "Copy code",
      streamingLabel: "Generating response…",
      queuedLocalBadge: "Saved in UI state",
      scrollToBottom: "Scroll to bottom",
      emptyThread: "Send a message below to begin this conversation.",
      dismissBanner: "Dismiss notice",
      phase2BackendNoticeTitle: "AI engine & cloud sync connect in Phases 3–4",
      phase2BackendNoticeDesc:
        "Your message and attachments are stored in the typed workspace state. Supabase Auth/DB (Phase 3) and server-side Google Gemini streaming (Phase 4) will power live responses.",
    },
    composer: {
      placeholder: "Ask NEXA AI anything…",
      send: "Send message",
      stop: "Stop generation",
      attachFile: "Attach image or document",
      removeAttachment: "Remove attachment",
      shortcutHint: "Enter to send · Shift+Enter for new line · Ctrl/⌘+K new chat",
      maxAttachmentsToast: "You can attach up to 5 files per message.",
      blockedFileToast: "Executable files are blocked for security.",
      unsupportedFileToast:
        "Unsupported file type. Attach PNG, JPG, WEBP, GIF, PDF, Markdown, CSV, JSON, or code/text files.",
      fileTooLargeToast: "File exceeds the 10 MB size limit.",
      emptyFileToast: "Cannot attach an empty file.",
    },
    dialogs: {
      renameTitle: "Rename conversation",
      renameDescription: "Choose a clear title so you can find this thread quickly.",
      renamePlaceholder: "Conversation title",
      save: "Save",
      cancel: "Cancel",
      deleteTitle: "Delete conversation?",
      deleteDescription:
        "This removes the conversation and its messages from your workspace.",
      confirmDelete: "Delete",
      renamedToast: "Conversation renamed",
      deletedToast: "Conversation deleted",
      pinnedToast: "Conversation pinned",
      unpinnedToast: "Conversation unpinned",
    },
    settings: {
      title: "Workspace Settings",
      description: "Customize your NEXA AI interface, language direction, and model defaults.",
      tabGeneral: "General",
      tabAppearance: "Appearance & Language",
      tabData: "Workspace",
      defaultModelLabel: "Default Gemini model",
      defaultModelHint: "Used automatically when starting a new conversation.",
      centeredComposerSetting: "Center composer on welcome screen",
      centeredComposerHint:
        "Place the prompt box in the center of empty chats instead of docking it at the bottom.",
      enterToSendSetting: "Press Enter to send",
      enterToSendHint:
        "When disabled, use Ctrl/⌘+Enter or the Send button to submit.",
      themeLabel: "Color theme",
      themeHint: "Deep charcoal dark mode is recommended for low-glare focus.",
      languageLabel: "Interface language & direction",
      languageHint: "Switching to Arabic automatically enables full RTL layout.",
      clearWorkspaceLabel: "Clear local conversations",
      clearWorkspaceHint: "Remove all in-memory conversations from this browser session.",
      clearWorkspaceAction: "Clear conversations",
      workspaceClearedToast: "Local conversations cleared",
      settingsSavedToast: "Preference updated",
      backToChat: "Back to chat",
    },
    auth: {
      signInTitle: "Sign in to NEXA AI",
      signInSubtitle: "Sync your conversations securely across desktop, Android, and iOS.",
      signUpTitle: "Create your NEXA AI account",
      signUpSubtitle: "Your Intelligence. One Interface.",
      emailLabel: "Email address",
      emailPlaceholder: "you@example.com",
      passwordLabel: "Password",
      passwordPlaceholder: "••••••••••••",
      fullNameLabel: "Display name",
      fullNamePlaceholder: "Alex Morgan",
      continueButton: "Continue",
      noAccountPrompt: "Don't have an account?",
      haveAccountPrompt: "Already have an account?",
      phase3AuthNotice:
        "Supabase Auth session verification and database RLS policies are wired in Phase 3. Populate NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.",
      returnToWorkspace: "Return to workspace",
    },
  },
  ar: {
    localeLabel: "العربية",
    switchLanguageLabel: "English",
    nav: {
      newChat: "محادثة جديدة",
      searchPlaceholder: "ابحث في المحادثات…",
      clearSearch: "مسح البحث",
      pinned: "المثبّتة",
      today: "اليوم",
      previous7Days: "آخر 7 أيام",
      older: "الأقدم",
      noConversationsTitle: "لا توجد محادثات بعد",
      noConversationsHint: "ابدأ محادثة جديدة أو اختر اقتراحاً للبدء.",
      noSearchMatches: "لا توجد محادثات مطابقة لبحثك.",
      settings: "الإعدادات",
      collapseSidebar: "طيّ الشريط الجانبي",
      expandSidebar: "توسيع الشريط الجانبي",
      openMenu: "فتح القائمة الجانبية",
      closeMenu: "إغلاق القائمة الجانبية",
      rename: "إعادة تسمية",
      delete: "حذف",
      pin: "تثبيت",
      unpin: "إلغاء التثبيت",
      conversationActions: "خيارات المحادثة",
      untitledChat: "محادثة جديدة",
    },
    profile: {
      guestName: "جلسة ضيف",
      guestStatus: "مساحة محلية · المزامنة السحابية في المرحلة 3",
      signIn: "تسجيل الدخول",
      createAccount: "إنشاء حساب",
      appearance: "المظهر",
      themeDark: "داكن",
      themeLight: "فاتح",
      themeSystem: "تلقائي",
      language: "اللغة",
    },
    header: {
      selectModel: "اختر نموذج Gemini",
      modelCapabilities: "نماذج Google Gemini المعتمدة",
      contextWindow: "سياق",
      visionBadge: "رؤية",
      thinkingBadge: "استدلال",
      tierFast: "سريع",
      tierBalanced: "متوازن",
      tierReasoning: "متقدم",
      tierPreview: "معاينة",
    },
    welcome: {
      greetingMorning: "صباح الخير",
      greetingAfternoon: "مساء الخير",
      greetingEvening: "مساء النور",
      tagline: "ذكاؤك الكامل. في واجهة واحدة.",
      subtitle:
        "اكتب الشيفرات البرمجية، حلّل المستندات، وفكّر بعمق باللغتين العربية والإنجليزية.",
      centeredComposerLabel: "مربع إدخال بالمنتصف",
      dockedComposerLabel: "مربع إدخال بالأسفل",
      promptsHeading: "نقاط بداية مقترحة",
      suggestedPrompts: [
        {
          id: "arch",
          category: "هندسة البيانات",
          title: "تصميم قاعدة بيانات آمنة متعددة المستأجرين",
          prompt:
            "صمّم مخطط PostgreSQL مع سياسات Row Level Security صارمة لتطبيق SaaS متعدد المساحات مع فهارس التصفح السريع.",
        },
        {
          id: "code",
          category: "برمجة",
          title: "بثّ الاستجابات بأمان في TypeScript",
          prompt:
            "اشرح نمطاً برمجياً نظيفاً في TypeScript لبثّ Server-Sent Events من Next.js Route Handler مع دعم الإيقاف عبر AbortController.",
        },
        {
          id: "analysis",
          category: "تحليل تقني",
          title: "مقارنة معمارية واضحة",
          prompt:
            "قارن بين جلسات الكوكيز على الخادم ورموز JWT قصيرة العمر مع تدوير التحديث من حيث الأمان والأداء على متصفحات الهواتف.",
        },
        {
          id: "bilingual",
          category: "كتابة احترافية",
          title: "ملخص تنفيذي لإطلاق منتج",
          prompt:
            "اكتب ملخصاً تنفيذياً موجزاً من صفحة واحدة لإطلاق منتج تقني يتضمن المشكلة والجمهور المستهدف ومؤشرات النجاح.",
        },
      ],
    },
    chat: {
      you: "أنت",
      assistant: "NEXA AI",
      copyMessage: "نسخ الرسالة",
      copiedToast: "تم النسخ إلى الحافظة",
      copyCode: "نسخ الشيفرة",
      streamingLabel: "جارٍ توليد الإجابة…",
      queuedLocalBadge: "محفوظ في حالة الواجهة",
      scrollToBottom: "الانتقال إلى الأسفل",
      emptyThread: "أرسل رسالة بالأسفل لبدء هذه المحادثة.",
      dismissBanner: "إغلاق التنبيه",
      phase2BackendNoticeTitle: "ربط محرك الذكاء الاصطناعي والمزامنة في المرحلتين 3–4",
      phase2BackendNoticeDesc:
        "تم حفظ رسالتك ومرفقاتك في حالة الواجهة المهيكلة. سيتم تفعيل مصادقة وقاعدة بيانات Supabase (المرحلة 3) وبثّ Google Gemini المباشر (المرحلة 4) تالياً.",
    },
    composer: {
      placeholder: "اسأل NEXA AI أي شيء…",
      send: "إرسال الرسالة",
      stop: "إيقاف التوليد",
      attachFile: "إرفاق صورة أو مستند",
      removeAttachment: "إزالة المرفق",
      shortcutHint: "Enter للإرسال · Shift+Enter لسطر جديد · Ctrl/⌘+K لمحادثة جديدة",
      maxAttachmentsToast: "يمكنك إرفاق ما يصل إلى 5 ملفات في كل رسالة.",
      blockedFileToast: "الملفات التنفيذية محظورة لدواعي الأمان.",
      unsupportedFileToast:
        "نوع الملف غير مدعوم. يُسمح بالصور أو PDF أو Markdown أو CSV أو JSON أو الملفات النصية والبرمجية.",
      fileTooLargeToast: "حجم الملف يتجاوز الحد الأقصى (10 ميغابايت).",
      emptyFileToast: "لا يمكن إرفاق ملف فارغ.",
    },
    dialogs: {
      renameTitle: "إعادة تسمية المحادثة",
      renameDescription: "اختر عنواناً واضحاً للوصول السريع إلى هذه المحادثة.",
      renamePlaceholder: "عنوان المحادثة",
      save: "حفظ",
      cancel: "إلغاء",
      deleteTitle: "حذف المحادثة؟",
      deleteDescription: "سيؤدي هذا إلى إزالة المحادثة ورسائلها من مساحة العمل.",
      confirmDelete: "حذف",
      renamedToast: "تمت إعادة تسمية المحادثة",
      deletedToast: "تم حذف المحادثة",
      pinnedToast: "تم تثبيت المحادثة",
      unpinnedToast: "تم إلغاء تثبيت المحادثة",
    },
    settings: {
      title: "إعدادات مساحة العمل",
      description: "خصّص واجهة NEXA AI واتجاه اللغة والنموذج الافتراضي.",
      tabGeneral: "عام",
      tabAppearance: "المظهر واللغة",
      tabData: "البيانات",
      defaultModelLabel: "نموذج Gemini الافتراضي",
      defaultModelHint: "يُستخدم تلقائياً عند بدء محادثة جديدة.",
      centeredComposerSetting: "توسيط مربع الإدخال في شاشة الترحيب",
      centeredComposerHint:
        "وضع مربع الكتابة في منتصف المحادثة الفارغة بدلاً من تثبيته بالأسفل.",
      enterToSendSetting: "الضغط على Enter للإرسال",
      enterToSendHint:
        "عند التعطيل، استخدم Ctrl/⌘+Enter أو زر الإرسال.",
      themeLabel: "سمة الألوان",
      themeHint: "يوصى بالوضع الداكن الفحمي لراحة العين والتركيز.",
      languageLabel: "لغة الواجهة واتجاهها",
      languageHint: "التبديل إلى العربية يفعّل تخطيط RTL الكامل تلقائياً.",
      clearWorkspaceLabel: "مسح المحادثات المحلية",
      clearWorkspaceHint: "إزالة جميع المحادثات المحفوظة في جلسة المتصفح الحالية.",
      clearWorkspaceAction: "مسح المحادثات",
      workspaceClearedToast: "تم مسح المحادثات المحلية",
      settingsSavedToast: "تم تحديث التفضيلات",
      backToChat: "العودة إلى المحادثة",
    },
    auth: {
      signInTitle: "تسجيل الدخول إلى NEXA AI",
      signInSubtitle: "زامن محادثاتك بأمان عبر الحاسوب وأجهزة Android و iOS.",
      signUpTitle: "إنشاء حساب NEXA AI",
      signUpSubtitle: "ذكاؤك الكامل. في واجهة واحدة.",
      emailLabel: "البريد الإلكتروني",
      emailPlaceholder: "you@example.com",
      passwordLabel: "كلمة المرور",
      passwordPlaceholder: "••••••••••••",
      fullNameLabel: "الاسم المعروض",
      fullNamePlaceholder: "سارة أحمد",
      continueButton: "متابعة",
      noAccountPrompt: "ليس لديك حساب؟",
      haveAccountPrompt: "لديك حساب بالفعل؟",
      phase3AuthNotice:
        "يتم ربط التحقق من جلسات Supabase Auth وسياسات RLS في المرحلة 3 بعد إضافة مفاتيح Supabase في ملف .env.local.",
      returnToWorkspace: "العودة إلى مساحة العمل",
    },
  },
};
