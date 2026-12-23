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

export interface StudioStarterItem {
  readonly id: "landing" | "game" | "dashboard" | "portfolio";
  readonly title: string;
  readonly description: string;
  readonly prompt: string;
}

export interface StudioQuickRefineItem {
  readonly id: "mobile" | "visuals" | "theme" | "interactive";
  readonly label: string;
  readonly prompt: string;
}

export interface Dictionary {
  readonly localeLabel: string;
  readonly switchLanguageLabel: string;
  readonly skipToContentLabel: string;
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
    readonly pricing: string;
    readonly admin: string;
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
    readonly projectStudio: string;
    readonly projectStudioHint: string;
  };
  readonly profile: {
    readonly guestName: string;
    readonly guestStatus: string;
    readonly unconfiguredStatus: string;
    readonly signIn: string;
    readonly signOut: string;
    readonly createAccount: string;
    readonly appearance: string;
    readonly themeDark: string;
    readonly themeLight: string;
    readonly themeSystem: string;
    readonly language: string;
  };
  readonly header: {
    readonly trialEligible: string;
    readonly trialActive: string;
    readonly trialActiveWithTime: string;
    readonly trialEnded: string;
    readonly upgradeToPro: string;
    readonly selectModel: string;
    readonly modelCapabilities: string;
    readonly contextWindow: string;
    readonly visionBadge: string;
    readonly thinkingBadge: string;
    readonly uncensoredBadge: string;
    readonly proBadge: string;
    readonly freeBadge: string;
    readonly providerGemini: string;
    readonly providerCloud: string;
    readonly tierFast: string;
    readonly tierBalanced: string;
    readonly tierReasoning: string;
    readonly tierPreview: string;
    readonly streamingStatus: string;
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
    readonly regenerateResponse: string;
    readonly retryAction: string;
    readonly streamingLabel: string;
    readonly queuedLocalBadge: string;
    readonly scrollToBottom: string;
    readonly emptyThread: string;
    readonly wrapLines: string;
    readonly unwrapLines: string;
    readonly showLineNumbers: string;
    readonly hideLineNumbers: string;
    readonly dismissBanner: string;
    readonly previewCode: string;
    readonly previewAria: string;
    readonly artifactCode: string;
    readonly artifactPreview: string;
    readonly artifactViewportDesktop: string;
    readonly artifactViewportMobile: string;
    readonly artifactReload: string;
    readonly artifactCopyLog: string;
    readonly artifactShowChanges: string;
    readonly artifactHideChanges: string;
    readonly artifactDownload: string;
    readonly artifactClose: string;
    readonly artifactConsole: string;
    readonly artifactConsoleLogs: string;
    readonly artifactConsoleClear: string;
    readonly artifactConsoleErrorCount: string;
    readonly artifactFixWithAI: string;
    readonly artifactFixWithAITooltip: string;
    readonly artifactRepairLoading: string;
    readonly artifactRepairCancel: string;
    readonly artifactRepairProposalTitle: string;
    readonly artifactRepairPatchesApplied: string;
    readonly artifactRepairApply: string;
    readonly artifactRepairDiscard: string;
    readonly artifactRepairErrorTitle: string;
    readonly artifactRepairRetry: string;
    readonly artifactRepairDismiss: string;
    readonly artifactRepairAppliedToast: string;
    readonly artifactRepairUnsupportedLang: string;
    readonly artifactRepairSignInRequired: string;
    readonly artifactRepairNetworkError: string;
    readonly artifactCodeEditable: string;
    readonly artifactCodeReset: string;
    readonly artifactCodeResetTooltip: string;
    readonly artifactAutoUpdate: string;
    readonly artifactAutoUpdateTooltip: string;
    readonly artifactCollapseConsole: string;
    readonly artifactExpandConsole: string;
    readonly signInRequiredTitle: string;
    readonly signInRequiredDesc: string;
    readonly supabaseSetupTitle: string;
    readonly supabaseSetupDesc: string;
    readonly providerSetupTitle: string;
    readonly providerSetupDesc: string;
    readonly cloudProviderSetupDesc: string;
    readonly rateLimitedTitle: string;
    readonly concurrentStreamTitle: string;
    readonly proRequiredTitle: string;
    readonly quotaExceededTitle: string;
    readonly streamErrorTitle: string;
    readonly streamErrorDefault: string;
    readonly incompleteReplyTitle: string;
    readonly incompleteReplyDesc: string;
    readonly truncatedReplyDesc: string;
    readonly loadConversationErrorTitle: string;
    readonly loadConversationErrorDesc: string;
    readonly retryWithModel: string;
    readonly versionSwitcher: string;
    readonly sameModel: string;
    readonly versionModelBadge: string;
    readonly regenerateWithModel: string;
    readonly versionLimitReached: string;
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
    readonly dropFilesTitle: string;
    readonly dropFilesHint: string;
    readonly previewAttachment: string;
    readonly openAttachmentExternal: string;
    readonly noInlinePreview: string;
  };
  readonly contextMeter: {
    readonly label: string;
    readonly estimateDisclaimer: string;
    readonly warningThreshold: string;
    readonly criticalThreshold: string;
    readonly newChatAction: string;
    readonly tokensUsed: string;
    readonly breakdownDraft: string;
    readonly breakdownHistory: string;
    readonly breakdownSystemPrompt: string;
    readonly breakdownPersonaPrompt: string;
    readonly breakdownFraming: string;
  };
  readonly tools: {
    readonly webSearchShort: string;
    readonly toolsMenuLabel: string;
    readonly toolsMenuHeading: string;
    readonly runningTool: string;
    readonly usedToolsCount: string;
    readonly sourcesHeading: string;
    readonly items: {
      readonly web_search: { readonly label: string; readonly desc: string };
      readonly url_reader: { readonly label: string; readonly desc: string };
      readonly calculator: { readonly label: string; readonly desc: string };
      readonly datetime: { readonly label: string; readonly desc: string };
      readonly structured_analyzer: {
        readonly label: string;
        readonly desc: string;
      };
    };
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
    readonly tabTelegram: string;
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
    readonly systemInstructionLabel: string;
    readonly systemInstructionHint: string;
    readonly systemInstructionPlaceholder: string;
    readonly saveSystemInstruction: string;
  };
  readonly persona: {
    readonly studioTitle: string;
    readonly studioDescription: string;
    readonly activePersona: string;
    readonly noActivePersona: string;
    readonly clearPersona: string;
    readonly builtIn: string;
    readonly custom: string;
    readonly createPersona: string;
    readonly editPersona: string;
    readonly duplicatePersona: string;
    readonly deletePersona: string;
    readonly personaName: string;
    readonly personaNamePlaceholder: string;
    readonly personaDescription: string;
    readonly personaDescriptionPlaceholder: string;
    readonly personaIcon: string;
    readonly personaSystemPrompt: string;
    readonly personaSystemPromptPlaceholder: string;
    readonly personaSystemPromptHint: string;
    readonly personaPreferredModel: string;
    readonly personaPreferredModelHint: string;
    readonly savePersona: string;
    readonly cancel: string;
    readonly deleteConfirmTitle: string;
    readonly deleteConfirmDescription: string;
    readonly cannotDeleteBuiltIn: string;
    readonly duplicatedToast: string;
    readonly createdToast: string;
    readonly updatedToast: string;
    readonly deletedToast: string;
    readonly activatedToast: string;
    readonly deactivatedToast: string;
    readonly nameRequired: string;
    readonly systemPromptRequired: string;
    readonly builtInCodeReviewer: string;
    readonly builtInCodeReviewerDesc: string;
    readonly builtInTechnicalTranslator: string;
    readonly builtInTechnicalTranslatorDesc: string;
    readonly builtInConciseTutor: string;
    readonly builtInConciseTutorDesc: string;
    readonly builtInSecurityAuditor: string;
    readonly builtInSecurityAuditorDesc: string;
    readonly preferredModelBadge: string;
  };
  readonly billing: {
    readonly planFree: string;
    readonly planPro: string;
    readonly currentPlanLabel: string;
    readonly dailyFastUsage: string;
    readonly dailyProUsage: string;
    readonly cycleUsageLabel: string;
    readonly remainingLabel: string;
    readonly reservedInFlight: string;
    readonly resetsAtLabel: string;
    readonly proActiveUntil: string;
    readonly proUnlimitedExpiry: string;
    readonly upgradeToProCta: string;
    readonly managePlanCta: string;
    readonly viewPlansCta: string;
    readonly unlockModelTitle: string;
    readonly unlockModelDesc: string;
    readonly pricingTitle: string;
    readonly pricingSubtitle: string;
    readonly freeCardTitle: string;
    readonly freeCardPrice: string;
    readonly freeCardSubtitle: string;
    readonly freeFeatures: readonly string[];
    readonly proCardTitle: string;
    readonly proCardPrice: string;
    readonly proCardSubtitle: string;
    readonly proPopularBadge: string;
    readonly proFeatures: readonly string[];
    readonly activePlanBadge: string;
    readonly includedInFreeBadge: string;
    readonly redeemHeading: string;
    readonly redeemSubheading: string;
    readonly redeemPlaceholder: string;
    readonly redeemSubmit: string;
    readonly redeemingLabel: string;
    readonly redeemSignInHint: string;
  };
  readonly admin: {
    readonly title: string;
    readonly subtitle: string;
    readonly forbiddenTitle: string;
    readonly forbiddenDesc: string;
    readonly serviceRoleMissingTitle: string;
    readonly serviceRoleMissingDesc: string;
    readonly refreshButton: string;
    readonly statTotalUsers: string;
    readonly statActivePro: string;
    readonly statTodayMessages: string;
    readonly statActiveCodes: string;
    readonly generatorTitle: string;
    readonly generatorSubtitle: string;
    readonly durationLabel: string;
    readonly durationDaysSuffix: string;
    readonly batchCountLabel: string;
    readonly maxUsesLabel: string;
    readonly noteLabel: string;
    readonly notePlaceholder: string;
    readonly generateAction: string;
    readonly generatingAction: string;
    readonly copyAllNewCodes: string;
    readonly codesListTitle: string;
    readonly emptyCodesHint: string;
    readonly codeStatusActive: string;
    readonly codeStatusRevoked: string;
    readonly codeStatusExhausted: string;
    readonly revokeAction: string;
    readonly reactivateAction: string;
    readonly copyCodeAction: string;
    readonly subscribersTitle: string;
    readonly emptySubscribersHint: string;
    readonly codesGeneratedToast: string;
    readonly codeUpdatedToast: string;
  };
  readonly commandPalette: {
    readonly open: string;
    readonly placeholder: string;
    readonly noResults: string;
    readonly sections: {
      readonly navigation: string;
      readonly workspace: string;
      readonly appearance: string;
      readonly account: string;
      readonly admin: string;
    };
    readonly actions: {
      readonly newChat: string;
      readonly searchConversations: string;
      readonly toggleSidebar: string;
      readonly toggleTheme: string;
      readonly toggleLanguage: string;
      readonly clearConversations: string;
      readonly signIn: string;
      readonly signOut: string;
      readonly upgradePro: string;
      readonly redeemCode: string;
      readonly openAdmin: string;
      readonly themeDark: string;
      readonly themeLight: string;
      readonly themeSystem: string;
      readonly languageEn: string;
      readonly languageAr: string;
    };
  };
  readonly studio: {
    readonly title: string;
    readonly backToChat: string;
    readonly newProject: string;
    readonly heroEyebrow: string;
    readonly heroTitle: string;
    readonly heroSubtitle: string;
    readonly promptPlaceholder: string;
    readonly followUpPlaceholder: string;
    readonly build: string;
    readonly send: string;
    readonly stop: string;
    readonly modelLabel: string;
    readonly startersLabel: string;
    readonly starters: readonly StudioStarterItem[];
    readonly you: string;
    readonly agent: string;
    readonly phasePlanning: string;
    readonly phaseBuilding: string;
    readonly phaseReady: string;
    readonly phaseStopped: string;
    readonly phaseError: string;
    readonly noCodeNotice: string;
    readonly projectFile: string;
    readonly lines: string;
    readonly tabChat: string;
    readonly tabPreview: string;
    readonly preview: string;
    readonly code: string;
    readonly desktop: string;
    readonly tablet: string;
    readonly mobile: string;
    readonly reload: string;
    readonly fullscreen: string;
    readonly exitFullscreen: string;
    readonly copy: string;
    readonly copied: string;
    readonly download: string;
    readonly buildingOverlay: string;
    readonly emptyStageTitle: string;
    readonly emptyStageHint: string;
    readonly previewFrameTitle: string;
    readonly errorGeneric: string;
    readonly errorSignIn: string;
    readonly errorQuota: string;
    readonly line: string;
    readonly completingBuild: string;
    readonly continueBuilding: string;
    readonly versions: string;
    readonly latest: string;
    readonly viewingVersion: string;
    readonly runtimeError: string;
    readonly runtimeErrors: string;
    readonly fixWithAI: string;
    readonly fixPromptIntro: string;
    readonly openInNewTab: string;
    readonly sessionLabel: string;
    readonly freshMemory: string;
    readonly freshMemoryHint: string;
    readonly freshMemoryQueued: string;
    readonly handoffDivider: string;
    readonly myProjects: string;
    readonly recentProjects: string;
    readonly viewAllProjects: string;
    readonly searchProjects: string;
    readonly noProjects: string;
    readonly renameProject: string;
    readonly deleteProject: string;
    readonly deleteProjectConfirm: string;
    readonly projectsCancel: string;
    readonly projectsSave: string;
    readonly projectsClose: string;
    readonly saving: string;
    readonly saved: string;
    readonly saveFailed: string;
    readonly saveRetry: string;
    readonly historyUnavailable: string;
    readonly loadingProject: string;
    readonly projectLoadFailed: string;
    readonly untitledProject: string;
    readonly unsavedPrompt: string;
    readonly unsavedDiscard: string;
    readonly backToLatest: string;
    readonly quickRefineLabel: string;
    readonly quickRefine: readonly StudioQuickRefineItem[];
    readonly memoryRefresh: string;
    readonly memoryRefreshHint: string;
    readonly memoryRefreshTitle: string;
    readonly memoryRefreshBody: string;
    readonly memoryRefreshSafe: string;
    readonly memoryRefreshNoteLabel: string;
    readonly memoryRefreshNotePlaceholder: string;
    readonly memoryRefreshConfirm: string;
    readonly memoryRefreshDivider: string;
    readonly memoryRefreshSuggest: string;
    readonly memoryRefreshDismiss: string;
  };
  readonly auth: {
    readonly signInTitle: string;
    readonly signInSubtitle: string;
    readonly signUpTitle: string;
    readonly signUpSubtitle: string;
    readonly forgotTitle: string;
    readonly forgotSubtitle: string;
    readonly resetTitle: string;
    readonly resetSubtitle: string;
    readonly emailLabel: string;
    readonly emailPlaceholder: string;
    readonly passwordLabel: string;
    readonly passwordPlaceholder: string;
    readonly confirmPasswordLabel: string;
    readonly fullNameLabel: string;
    readonly fullNamePlaceholder: string;
    readonly continueButton: string;
    readonly sendResetLinkButton: string;
    readonly updatePasswordButton: string;
    readonly forgotPasswordLink: string;
    readonly noAccountPrompt: string;
    readonly haveAccountPrompt: string;
    readonly rememberPasswordPrompt: string;
    readonly verificationSentTitle: string;
    readonly verificationSentDesc: string;
    readonly resetSentTitle: string;
    readonly resetSentDesc: string;
    readonly callbackErrorBanner: string;
    readonly unconfiguredAuthNotice: string;
    readonly returnToWorkspace: string;
  };
  readonly connectors: {
    readonly openDialogLabel: string;
    readonly dialogTitle: string;
    readonly dialogDescription: string;
    readonly statusChecking: string;
    readonly statusConnected: string;
    readonly statusDisconnected: string;
    readonly connectedAs: string;
    readonly avatarAlt: string;
    readonly tokenLabel: string;
    readonly tokenPlaceholder: string;
    readonly tokenPrivacyNote: string;
    readonly showToken: string;
    readonly hideToken: string;
    readonly connectButton: string;
    readonly connecting: string;
    readonly disconnectButton: string;
    readonly disconnecting: string;
    readonly connectSuccess: string;
    readonly disconnectSuccess: string;
    readonly closeButton: string;
    readonly retryButton: string;
    readonly errorUnavailable: string;
    readonly errorInvalidToken: string;
    readonly errorRateLimited: string;
    readonly errorGeneric: string;
    readonly errorSignIn: string;
    readonly setupTitle: string;
    readonly setupStep1: string;
    readonly setupStep2: string;
    readonly setupStep3: string;
    readonly permissionsTitle: string;
    readonly permContents: string;
    readonly permPulls: string;
    readonly permMetadata: string;
    readonly permissionNote: string;
    readonly pillAttach: string;
    readonly pillAttachAria: string;
    readonly pillAttachedAria: string;
    readonly pillConnectFirst: string;
    readonly pillConnectAction: string;
    readonly pillSearchPlaceholder: string;
    readonly pillLoadingRepos: string;
    readonly pillNoRepos: string;
    readonly pillLoadingBranches: string;
    readonly pillNoBranches: string;
    readonly pillChooseBranch: string;
    readonly pillBack: string;
    readonly pillChangeRepo: string;
    readonly pillDetach: string;
    readonly pillLoadError: string;
    readonly pillPrivate: string;
    readonly pillReadOnly: string;
    readonly pillProtected: string;
    readonly pillModelUnsupported: string;
    readonly pillModelUnsupportedShort: string;
    readonly proposalCardLabel: string;
    readonly proposalRepo: string;
    readonly proposalBase: string;
    readonly proposalTarget: string;
    readonly proposalFiles: string;
    readonly proposalLoading: string;
    readonly proposalLoadError: string;
    readonly proposalExpandFile: string;
    readonly proposalCollapseFile: string;
    readonly proposalAdditions: string;
    readonly proposalDeletions: string;
    readonly proposalActionCreate: string;
    readonly proposalActionUpdate: string;
    readonly proposalActionDelete: string;
    readonly proposalSensitiveBadge: string;
    readonly proposalSensitiveWarning: string;
    readonly proposalIntegrityFailed: string;
    readonly proposalStatusPending: string;
    readonly proposalStatusApplying: string;
    readonly proposalStatusApplied: string;
    readonly proposalStatusRejected: string;
    readonly proposalStatusFailed: string;
    readonly proposalStatusUnpersisted: string;
    readonly proposalUnpersistedNotice: string;
    readonly proposalApprove: string;
    readonly proposalReject: string;
    readonly proposalApproving: string;
    readonly proposalRejecting: string;
    readonly proposalViewPr: string;
    readonly proposalViewPrNoNumber: string;
    readonly proposalExpired: string;
    readonly proposalNotRetryable: string;
    readonly proposalRequestFresh: string;
    readonly proposalFreshPrompt: string;
    readonly proposalReconnectPrompt: string;
    readonly proposalReconnect: string;
    readonly proposalRetry: string;
    readonly proposalInProgress: string;
    readonly proposalGenericError: string;
    readonly proposalNoDiff: string;
    readonly proposalRejectedNotice: string;
    readonly toolAuthInvalid: string;
    readonly toolNotConnected: string;
    readonly toolProposalLimit: string;
    readonly bannerTitle: string;
    readonly bannerAction: string;
    readonly oauthConnectButton: string;
    readonly oauthRedirecting: string;
    readonly oauthHint: string;
    readonly manualToggle: string;
    readonly oauthConnected: string;
    readonly oauthErrorTitle: string;
    readonly oauthErrorDenied: string;
    readonly oauthErrorState: string;
    readonly oauthErrorScope: string;
    readonly oauthErrorUnavailable: string;
    readonly oauthErrorGeneric: string;
  };
  readonly telegram: {
    readonly title: string;
    readonly description: string;
    readonly loading: string;
    readonly unavailable: string;
    readonly loadError: string;
    readonly retry: string;
    readonly proRequired: string;
    readonly upgrade: string;
    readonly linkHint: string;
    readonly linkButton: string;
    readonly openTelegram: string;
    readonly linkOpened: string;
    readonly refresh: string;
    readonly linkedAs: string;
    readonly connectTitle: string;
    readonly connectStep1: string;
    readonly connectStep2: string;
    readonly connectStep3: string;
    readonly connectWaiting: string;
    readonly cannotReply: string;
    readonly connected: string;
    readonly enabledLabel: string;
    readonly enabledHint: string;
    readonly toneLabel: string;
    readonly toneFriendly: string;
    readonly toneProfessional: string;
    readonly toneBrief: string;
    readonly instructionsLabel: string;
    readonly instructionsHint: string;
    readonly instructionsPlaceholder: string;
    readonly noticeLabel: string;
    readonly noticeHint: string;
    readonly save: string;
    readonly saving: string;
    readonly saved: string;
    readonly actionError: string;
    readonly rulesHint: string;
    readonly disconnect: string;
    readonly disconnectHint: string;
    readonly disconnected: string;
    /** Messages the bot sends inside Telegram. */
    readonly bot: {
      readonly startHint: string;
      readonly confirmPrompt: string;
      readonly confirmButton: string;
      readonly linked: string;
      readonly linkExpired: string;
      readonly alreadyLinked: string;
      readonly notice: string;
    };
  };
}

export const dictionaries: Record<Locale, Dictionary> = {
  en: {
    localeLabel: "English",
    switchLanguageLabel: "العربية",
    skipToContentLabel: "Skip to main content",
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
      pricing: "Plans & Redeem",
      admin: "Admin Console",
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
      projectStudio: "Project Studio",
      projectStudioHint: "Build complete web projects with a live preview",
    },
    profile: {
      guestName: "Guest Session",
      guestStatus: "Not signed in · Local session",
      unconfiguredStatus: "Setup mode · See docs/SUPABASE_SETUP.md",
      signIn: "Sign in",
      signOut: "Sign out",
      createAccount: "Create account",
      appearance: "Appearance",
      themeDark: "Dark",
      themeLight: "Light",
      themeSystem: "System",
      language: "Language",
    },
    header: {
      trialEligible: "Pro Trial: {limit} free messages left",
      trialActive: "Pro Trial: {remaining}/{limit} messages left",
      trialActiveWithTime: "Pro Trial: {remaining}/{limit} messages left · {time}",
      trialEnded: "Your Free Trial has ended",
      upgradeToPro: "Upgrade to Pro",
      selectModel: "Select AI model",
      modelCapabilities: "Gemini & Cloud AI Models",
      contextWindow: "context",
      visionBadge: "Vision",
      thinkingBadge: "Reasoning",
      uncensoredBadge: "Direct",
      proBadge: "Pro",
      freeBadge: "Free",
      providerGemini: "Gemini",
      providerCloud: "Cloud",
      tierFast: "Fast",
      tierBalanced: "Balanced",
      tierReasoning: "Deep",
      tierPreview: "Preview",
      streamingStatus: "Streaming",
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
          id: "artifacts",
          category: "Live Artifacts",
          title: "Build an interactive dashboard",
          prompt:
            "Build a live artifact: an interactive sales dashboard with filters and a chart that I can preview and iterate on.",
        },
        {
          id: "url",
          category: "URL Reader",
          title: "Summarize any web page",
          prompt:
            "Read this URL and give me a concise summary with key takeaways and action items: https://",
        },
        {
          id: "personas",
          category: "Personas",
          title: "Explain it with a persona",
          prompt:
            "Act as a senior security reviewer and critique a Next.js API route that handles file uploads, listing risks and fixes.",
        },
        {
          id: "compare",
          category: "Model comparison",
          title: "Compare models on one task",
          prompt:
            "Compare how different AI models would approach designing a rate limiter for an API, then recommend the best approach.",
        },
      ],
    },
    chat: {
      you: "You",
      assistant: "ChatPhoton AI",
      copyMessage: "Copy message",
      copiedToast: "Copied to clipboard",
      copyCode: "Copy code",
      regenerateResponse: "Regenerate",
      retryAction: "Retry",
      streamingLabel: "Generating response…",
      queuedLocalBadge: "Saved in UI state",
      scrollToBottom: "Scroll to bottom",
      emptyThread: "Send a message below to begin this conversation.",
      wrapLines: "Wrap lines",
      unwrapLines: "Unwrap lines",
      showLineNumbers: "Show line numbers",
      hideLineNumbers: "Hide line numbers",
      dismissBanner: "Dismiss notice",
      previewCode: "Preview",
      previewAria: "Open code preview",
      artifactCode: "Code",
      artifactPreview: "Preview",
      artifactViewportDesktop: "Desktop",
      artifactViewportMobile: "Mobile",
      artifactReload: "Reload",
      artifactCopyLog: "Copy log",
      artifactShowChanges: "Show changes ({count})",
      artifactHideChanges: "Hide changes",
      artifactDownload: "Download",
      artifactClose: "Close",
      artifactConsole: "Console",
      artifactConsoleLogs: "Console Logs",
      artifactConsoleClear: "Clear",
      artifactConsoleErrorCount: "Errors",
      artifactFixWithAI: "Fix with AI",
      artifactFixWithAITooltip: "Repair console errors with AI",
      artifactRepairLoading: "Repairing artifact…",
      artifactRepairCancel: "Cancel",
      artifactRepairProposalTitle: "Proposed AI fix",
      artifactRepairPatchesApplied: "{count} patch(es) ready to review",
      artifactRepairApply: "Apply fix",
      artifactRepairDiscard: "Discard",
      artifactRepairErrorTitle: "Artifact repair failed",
      artifactRepairRetry: "Retry",
      artifactRepairDismiss: "Dismiss",
      artifactRepairAppliedToast: "Artifact fix applied",
      artifactRepairUnsupportedLang:
        "AI repair is only available for HTML and SVG artifacts.",
      artifactRepairSignInRequired:
        "Sign in to use AI artifact repair.",
      artifactRepairNetworkError:
        "Could not reach the repair service. Your original code was kept unchanged.",
      artifactCodeEditable: "Code (editable)",
      artifactCodeReset: "Reset",
      artifactCodeResetTooltip: "Reset to original code",
      artifactAutoUpdate: "Auto-update",
      artifactAutoUpdateTooltip: "Automatically update preview as you type",
      artifactCollapseConsole: "Collapse console",
      artifactExpandConsole: "Expand console",
      signInRequiredTitle: "Sign in to chat with ChatPhoton AI",
      signInRequiredDesc:
        "Sign in with your account so responses stream securely from the server and sync to your workspace.",
      supabaseSetupTitle: "Supabase setup required (.env.local)",
      supabaseSetupDesc:
        "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local (see docs/SUPABASE_SETUP.md) and restart the server.",
      providerSetupTitle: "AI provider API key not configured (.env.local)",
      providerSetupDesc:
        "Add GEMINI_API_KEY in .env.local and restart the server to enable live Google Gemini streaming.",
      cloudProviderSetupDesc:
        "Add VENICE_API_KEY or OPENAI_COMPAT_BASE_URL and OPENAI_COMPAT_API_KEY in .env.local and restart the server to enable cloud models.",
      rateLimitedTitle: "Too many requests",
      concurrentStreamTitle: "Active response in progress",
      proRequiredTitle: "ChatPhoton Pro required for this model",
      quotaExceededTitle: "Daily message quota reached",
      streamErrorTitle: "Unable to complete response",
      streamErrorDefault:
        "The response could not be completed right now. Click Regenerate to try again.",
      incompleteReplyTitle: "Response may be incomplete",
      incompleteReplyDesc:
        "The connection ended before the reply finished. The partial reply was kept; click Regenerate to try again.",
      truncatedReplyDesc:
        "The reply reached its maximum length and was cut off. Click Regenerate or ask it to continue.",
      loadConversationErrorTitle: "Could not load conversation messages",
      loadConversationErrorDesc:
        "Failed to fetch persisted history for this conversation. Check your connection and retry.",
      retryWithModel: "Retry with…",
      versionSwitcher: "Version",
      sameModel: "Same model ({model})",
      versionModelBadge: "{model} · {time}",
      regenerateWithModel: "Regenerate with {model}",
      versionLimitReached: "Maximum versions reached (10)",
    },
    composer: {
      placeholder: "Ask ChatPhoton AI anything…",
      send: "Send message",
      stop: "Stop generation",
      attachFile: "Attach image, PDF, or code file",
      removeAttachment: "Remove attachment",
      shortcutHint: "Enter to send · Shift+Enter for new line · Ctrl/⌘+K command palette · Ctrl/⌘+Shift+K new chat",
      maxAttachmentsToast: "You can attach up to 5 files per message.",
      blockedFileToast: "Executable files are blocked for security.",
      unsupportedFileToast:
        "Unsupported file type. Attach PNG, JPG, WEBP, GIF, PDF, Markdown, CSV, JSON, or code/text files.",
      fileTooLargeToast: "File exceeds the 10 MB size limit.",
      emptyFileToast: "Cannot attach an empty file.",
      dropFilesTitle: "Drop files to attach",
      dropFilesHint:
        "Images (PNG, JPG, WEBP, GIF), PDFs, Markdown, CSV, JSON, and code files up to 10 MB",
      previewAttachment: "Preview attachment",
      openAttachmentExternal: "Open / download file",
      noInlinePreview: "Document attached safely for multimodal AI analysis.",
    },
    contextMeter: {
      label: "Context",
      estimateDisclaimer: "Estimated — actual tokens may vary",
      warningThreshold: "Long chat: start a new chat for better replies",
      criticalThreshold: "Context limit exceeded",
      newChatAction: "New chat",
      tokensUsed: "{used} / {budget} tokens",
      breakdownDraft: "Draft",
      breakdownHistory: "History",
      breakdownSystemPrompt: "System prompt",
      breakdownPersonaPrompt: "Persona prompt",
      breakdownFraming: "Framing overhead",
    },
    tools: {
      webSearchShort: "Search",
      toolsMenuLabel: "AI tools",
      toolsMenuHeading: "Modular AI Tools",
      runningTool: "Using tool…",
      usedToolsCount: "Tools used",
      sourcesHeading: "Sources",
      items: {
        web_search: {
          label: "Google Search Grounding",
          desc: "Ground answers in live web search with verifiable citations.",
        },
        url_reader: {
          label: "Safe URL Reader",
          desc: "Fetch and summarize public HTTPS documentation and pages.",
        },
        calculator: {
          label: "Precision Math Engine",
          desc: "Deterministic arithmetic and scientific formula evaluation.",
        },
        datetime: {
          label: "World Clock & Timezone",
          desc: "Exact live UTC and IANA timezone timestamps and deltas.",
        },
        structured_analyzer: {
          label: "Code & JSON Inspector",
          desc: "Exact byte/word counts, SHA-256 hashes, and JSON validation.",
        },
      },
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
      description:
        "Customize your ChatPhoton AI interface, language direction, plan usage, and model defaults.",
      tabGeneral: "General",
      tabAppearance: "Appearance & Language",
      tabTelegram: "Telegram",
      tabData: "Workspace",
      defaultModelLabel: "Default AI model",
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
      clearWorkspaceHint:
        "Remove all in-memory conversations from this browser session.",
      clearWorkspaceAction: "Clear conversations",
      workspaceClearedToast: "Conversations cleared",
      settingsSavedToast: "Preference updated",
      backToChat: "Back to chat",
      systemInstructionLabel: "Custom system instruction",
      systemInstructionHint:
        "Optional persistent guidance applied to your assistant conversations.",
      systemInstructionPlaceholder:
        "e.g. Respond concisely with production-grade TypeScript examples…",
      saveSystemInstruction: "Save instruction",
    },
    persona: {
      studioTitle: "Persona Studio",
      studioDescription: "Create, customize, and activate AI personas with distinct instructions and behaviors.",
      activePersona: "Active persona",
      noActivePersona: "No active persona",
      clearPersona: "Clear active persona",
      builtIn: "Built-in",
      custom: "Custom",
      createPersona: "Create persona",
      editPersona: "Edit persona",
      duplicatePersona: "Duplicate",
      deletePersona: "Delete",
      personaName: "Name",
      personaNamePlaceholder: "e.g. Senior Code Reviewer",
      personaDescription: "Description",
      personaDescriptionPlaceholder: "Brief summary of what this persona does…",
      personaIcon: "Icon",
      personaSystemPrompt: "System prompt",
      personaSystemPromptPlaceholder: "Define the persona's behavior, tone, and constraints…",
      personaSystemPromptHint: "Max 8,000 characters. This overrides your global system instruction when active.",
      personaPreferredModel: "Preferred model (optional)",
      personaPreferredModelHint: "Suggested model for this persona. You can still override it manually.",
      savePersona: "Save persona",
      cancel: "Cancel",
      deleteConfirmTitle: "Delete persona?",
      deleteConfirmDescription: "This will permanently remove this persona. Built-in personas cannot be deleted.",
      cannotDeleteBuiltIn: "Built-in personas cannot be deleted. Duplicate them to customize.",
      duplicatedToast: "Persona duplicated",
      createdToast: "Persona created",
      updatedToast: "Persona updated",
      deletedToast: "Persona deleted",
      activatedToast: "Persona activated",
      deactivatedToast: "Persona cleared",
      nameRequired: "Persona name is required",
      systemPromptRequired: "System prompt is required",
      builtInCodeReviewer: "Strict Code Reviewer",
      builtInCodeReviewerDesc: "Ruthless, production-grade code reviews. Flags bugs, security issues, performance problems, and style violations.",
      builtInTechnicalTranslator: "Technical Translator",
      builtInTechnicalTranslatorDesc: "Precise EN↔AR technical translation. Preserves terminology, code, formatting. Explains idioms contextually.",
      builtInConciseTutor: "Concise Tutor",
      builtInConciseTutorDesc: "Explains complex topics in ≤3 short paragraphs. Uses analogies, concrete examples, zero fluff.",
      builtInSecurityAuditor: "Security Auditor",
      builtInSecurityAuditorDesc: "Adversarial review for vulnerabilities (OWASP, injection, auth, crypto, secrets). Outputs prioritized findings.",
      preferredModelBadge: "Preferred model",
    },
    billing: {
      planFree: "Free",
      planPro: "Pro",
      currentPlanLabel: "Current plan",
      dailyFastUsage: "Fast models today",
      dailyProUsage: "Pro models today",
      cycleUsageLabel: "30-day cycle",
      remainingLabel: "left",
      reservedInFlight: "in progress",
      resetsAtLabel: "Daily reset",
      proActiveUntil: "Active until",
      proUnlimitedExpiry: "Active Pro subscription",
      upgradeToProCta: "Upgrade to Pro",
      managePlanCta: "Plans & Redeem",
      viewPlansCta: "Compare Plans & Redeem Code",
      unlockModelTitle: "Unlock Pro Models",
      unlockModelDesc:
        "Upgrade to ChatPhoton Pro or enter an activation code below to unlock Venice Uncensored 1.2 (Vision), Gemini 3.6 Flash, Photon Max, and 100 Fast + 100 Pro daily messages.",
      pricingTitle: "ChatPhoton AI Plans",
      pricingSubtitle:
        "Transparent Fair-Use quotas across Google Gemini and Venice Uncensored 1.2 — activate Pro instantly with a redeem code.",
      freeCardTitle: "Free Tier",
      freeCardPrice: "$0",
      freeCardSubtitle:
        "Everyday fast intelligence with a one-time 7-hour Free Trial (15 Fast messages).",
      freeFeatures: [
        "10 Fast messages/day · 200 Fast messages/30-day cycle (0 Pro)",
        "Up to 1,000 characters per message (2,000 chars during 7h Fast Trial)",
        "4,000-token context window (16,000 chars) · 1,024 max output tokens",
        "Gemini 3.5 Flash / Flash-Lite, Photon Ultra, Photon Flash & Spark",
        "Live Google Search Grounding & up to 2 images per message",
      ],
      proCardTitle: "ChatPhoton Pro",
      proCardPrice: "10,000 IQD / $7.99",
      proCardSubtitle:
        "Per monthly cycle (30 days) · 3-month pass (25,000 IQD / $19.99) unlocks 3 separate renewing monthly cycles (90 days), not a lump-sum balance.",
      proPopularBadge: "Recommended",
      proFeatures: [
        "Daily (strictly separate buckets): 100 Fast + 100 Pro (200/day)",
        "Rolling 30-day cycle cap: 2,000 Fast + 1,500 Pro (3,500/cycle)",
        "Strict bucket separation: Fast and Pro quotas are never interchangeable",
        "3-month pass = 3 separate renewing monthly cycles (90 days, no lump-sum)",
        "Up to 4,000 chars/msg · 8,000-token context (32K chars) · 2,000 maxTokens · 2 images/msg",
        "Unlocks Venice Uncensored 1.2 (Vision), Photon Max, Reasoning & Gemini 3.6 Flash",
      ],
      activePlanBadge: "Current Plan",
      includedInFreeBadge: "Included",
      redeemHeading: "Redeem Activation Code",
      redeemSubheading:
        "Have a ChatPhoton Pro code? Enter it below to unlock Pro immediately. Redeeming another code stacks extra days onto your active subscription.",
      redeemPlaceholder: "PHOTON-XXXX-XXXX",
      redeemSubmit: "Activate Pro",
      redeemingLabel: "Activating…",
      redeemSignInHint: "Sign in to your ChatPhoton AI account first to redeem an activation code.",
    },
    admin: {
      title: "Admin Monetization Console",
      subtitle:
        "Monitor active Pro subscribers, daily message volume, and issue or revoke PHOTON activation codes.",
      forbiddenTitle: "403 · Administrator Access Required",
      forbiddenDesc:
        "Your account email is not listed in ADMIN_EMAILS on the server. Add your verified email to ADMIN_EMAILS in .env.local and restart.",
      serviceRoleMissingTitle: "SUPABASE_SERVICE_ROLE_KEY not configured",
      serviceRoleMissingDesc:
        "Add SUPABASE_SERVICE_ROLE_KEY in .env.local on the server to enable admin analytics and redeem code generation.",
      refreshButton: "Refresh",
      statTotalUsers: "Total Users",
      statActivePro: "Active Pro Users",
      statTodayMessages: "Messages Today (UTC)",
      statActiveCodes: "Active Redeem Codes",
      generatorTitle: "Generate Activation Codes",
      generatorSubtitle:
        "Create cryptographically random PHOTON-XXXX-XXXX codes for distribution.",
      durationLabel: "Pro Duration",
      durationDaysSuffix: "days",
      batchCountLabel: "Batch Size",
      maxUsesLabel: "Max Uses / Code",
      noteLabel: "Internal Note (optional)",
      notePlaceholder: "e.g. Launch promo · April cohort",
      generateAction: "Generate Codes",
      generatingAction: "Generating…",
      copyAllNewCodes: "Copy newly generated codes",
      codesListTitle: "Issued Redeem Codes",
      emptyCodesHint: "No redeem codes generated yet.",
      codeStatusActive: "Active",
      codeStatusRevoked: "Revoked",
      codeStatusExhausted: "Exhausted",
      revokeAction: "Revoke",
      reactivateAction: "Enable",
      copyCodeAction: "Copy code",
      subscribersTitle: "Active Pro Subscribers",
      emptySubscribersHint: "No active Pro subscribers yet.",
      codesGeneratedToast: "Redeem codes generated",
      codeUpdatedToast: "Redeem code updated",
    },
    commandPalette: {
      open: "Command Palette",
      placeholder: "Type a command or search…",
      noResults: "No matches found",
      sections: {
        navigation: "Navigation",
        workspace: "Workspace",
        appearance: "Appearance",
        account: "Account",
        admin: "Admin",
      },
      actions: {
        newChat: "New Chat",
        searchConversations: "Search Conversations",
        toggleSidebar: "Toggle Sidebar",
        toggleTheme: "Cycle Theme",
        toggleLanguage: "Toggle Language",
        clearConversations: "Clear Local Conversations",
        signIn: "Sign In",
        signOut: "Sign Out",
        upgradePro: "Upgrade to Pro",
        redeemCode: "Redeem Activation Code",
        openAdmin: "Open Admin Console",
        themeDark: "Theme: Dark",
        themeLight: "Theme: Light",
        themeSystem: "Theme: System",
        languageEn: "Language: English (LTR)",
        languageAr: "Language: العربية (RTL)",
      },
    },
    studio: {
      title: "Project Studio",
      backToChat: "Back to Chat",
      newProject: "New Project",
      heroEyebrow: "Live Project Builder",
      heroTitle: "What will you build today?",
      heroSubtitle: "Describe an idea and watch a complete, runnable web project come to life in real time.",
      promptPlaceholder: "Describe your project — e.g. a neon landing page for a coffee brand…",
      followUpPlaceholder: "Ask for changes — e.g. add a dark mode toggle…",
      build: "Build",
      send: "Send",
      stop: "Stop",
      modelLabel: "Model",
      startersLabel: "Start from an idea",
      starters: [
        {
          id: "landing",
          title: "Landing Page",
          description: "Hero, features, pricing and a call to action.",
          prompt: "Build a modern, responsive landing page for a SaaS product with a bold hero section, feature grid, pricing table, testimonials, and a call-to-action footer. Use smooth scroll animations.",
        },
        {
          id: "game",
          title: "Interactive Game",
          description: "A playable browser game with score and controls.",
          prompt: "Build a polished, playable browser game on an HTML canvas with keyboard and touch controls, score tracking, increasing difficulty, a start screen, and a game-over screen with restart.",
        },
        {
          id: "dashboard",
          title: "Analytics Dashboard",
          description: "KPI cards, charts and a data table.",
          prompt: "Build a sleek analytics dashboard with a sidebar, KPI stat cards, an animated line chart and bar chart drawn with canvas or SVG, and a sortable data table using realistic sample data.",
        },
        {
          id: "portfolio",
          title: "Personal Portfolio",
          description: "About, projects showcase and contact form.",
          prompt: "Build an elegant personal portfolio website with an intro hero, about section, filterable projects gallery, skills section, and a validated contact form. Make it fully responsive.",
        },
      ],
      you: "You",
      agent: "Studio Agent",
      phasePlanning: "Planning",
      phaseBuilding: "Building",
      phaseReady: "Ready",
      phaseStopped: "Stopped",
      phaseError: "Something went wrong",
      noCodeNotice: "No runnable project was found in this reply.",
      projectFile: "Project file",
      lines: "lines",
      tabChat: "Chat",
      tabPreview: "Preview",
      preview: "Preview",
      code: "Code",
      desktop: "Desktop",
      tablet: "Tablet",
      mobile: "Mobile",
      reload: "Reload preview",
      fullscreen: "Fullscreen",
      exitFullscreen: "Exit fullscreen",
      copy: "Copy code",
      copied: "Copied",
      download: "Download .html",
      buildingOverlay: "Building your project…",
      emptyStageTitle: "Your live preview appears here",
      emptyStageHint: "The project renders as soon as the agent starts writing code.",
      previewFrameTitle: "Live project preview",
      errorGeneric: "The build could not be completed. Please try again.",
      errorSignIn: "Please sign in to use Project Studio.",
      errorQuota: "You have reached your usage limit for now.",
      line: "line",
      completingBuild: "Completing build…",
      continueBuilding: "Continue Building",
      versions: "Versions",
      latest: "Latest",
      viewingVersion: "Viewing {version} — follow-ups will branch from here",
      runtimeError: "Runtime error",
      runtimeErrors: "Runtime errors",
      fixWithAI: "Fix with AI",
      fixPromptIntro: "The preview throws these runtime errors. Fix them and return the complete corrected project:",
      openInNewTab: "Open in New Tab",
      sessionLabel: "Session #{n}",
      freshMemory: "Fresh Memory",
      freshMemoryHint: "Start a fresh conversation on your next edit, carrying the latest version",
      freshMemoryQueued: "Fresh memory on next edit",
      handoffDivider: "Session #{n} — Fresh memory carrying v{v}",
      myProjects: "My Projects",
      recentProjects: "Recent Projects",
      viewAllProjects: "View all",
      searchProjects: "Search projects",
      noProjects: "No saved projects yet",
      renameProject: "Rename",
      deleteProject: "Delete",
      deleteProjectConfirm: "Delete “{title}” and all its versions?",
      projectsCancel: "Cancel",
      projectsSave: "Save",
      projectsClose: "Close",
      saving: "Saving…",
      saved: "Saved",
      saveFailed: "Save failed",
      saveRetry: "Retry",
      historyUnavailable: "History offline — working in memory",
      loadingProject: "Loading project…",
      projectLoadFailed: "Couldn’t open this project.",
      untitledProject: "Untitled project",
      unsavedPrompt: "This version hasn’t been saved to the cloud yet.",
      unsavedDiscard: "Discard",
      backToLatest: "Back to {version}",
      quickRefineLabel: "Quick refine",
      quickRefine: [
        { id: "mobile", label: "Mobile polish", prompt: "Polish the layout for mobile screens: touch-friendly sizes, no horizontal overflow, readable text." },
        { id: "visuals", label: "Upgrade visuals & animations", prompt: "Upgrade the visual design and add smooth, tasteful animations and transitions." },
        { id: "theme", label: "Dark/light toggle", prompt: "Add a dark/light theme toggle that remembers the choice and respects the system preference." },
        { id: "interactive", label: "Enhance interactivity", prompt: "Enhance interactivity with richer hover, click, keyboard and feedback behaviors." },
      ],
      memoryRefresh: "Refresh Memory",
      memoryRefreshHint: "Restart the AI's memory from the latest code snapshot",
      memoryRefreshTitle: "Refresh the AI's memory?",
      memoryRefreshBody: "The AI will continue from code snapshot {version} and set older chat turns aside, keeping edits fast and focused.",
      memoryRefreshSafe: "Your current code and preview will NOT be deleted. Older messages stay visible.",
      memoryRefreshNoteLabel: "Project summary (optional)",
      memoryRefreshNotePlaceholder: "Key goals or decisions the AI should remember…",
      memoryRefreshConfirm: "Refresh Memory",
      memoryRefreshDivider: "Memory refreshed from latest code snapshot",
      memoryRefreshSuggest: "This conversation is getting long. Refresh memory for faster, more focused edits.",
      memoryRefreshDismiss: "Dismiss",
    },
    auth: {
      signInTitle: "Sign in to ChatPhoton AI",
      signInSubtitle:
        "Sync your conversations securely across desktop, Android, and iOS.",
      signUpTitle: "Create your ChatPhoton AI account",
      signUpSubtitle: "Your Intelligence. One Interface.",
      forgotTitle: "Reset your password",
      forgotSubtitle:
        "Enter your account email and we'll send a secure recovery link.",
      resetTitle: "Choose a new password",
      resetSubtitle:
        "Enter and confirm a strong password (at least 8 characters).",
      emailLabel: "Email address",
      emailPlaceholder: "you@example.com",
      passwordLabel: "Password",
      passwordPlaceholder: "••••••••••••",
      confirmPasswordLabel: "Confirm new password",
      fullNameLabel: "Display name",
      fullNamePlaceholder: "Alex Morgan",
      continueButton: "Continue",
      sendResetLinkButton: "Send recovery link",
      updatePasswordButton: "Update password",
      forgotPasswordLink: "Forgot password?",
      noAccountPrompt: "Don't have an account?",
      haveAccountPrompt: "Already have an account?",
      rememberPasswordPrompt: "Remembered your password?",
      verificationSentTitle: "Check your inbox",
      verificationSentDesc:
        "We sent a confirmation link to your email address. Open it to activate your ChatPhoton AI account.",
      resetSentTitle: "Recovery email sent",
      resetSentDesc:
        "If an account exists for that email, a password reset link is on its way.",
      callbackErrorBanner:
        "The authentication link expired or could not be verified. Please request a new one.",
      unconfiguredAuthNotice:
        "Supabase credentials are not configured yet. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local (see docs/SUPABASE_SETUP.md).",
      returnToWorkspace: "Return to workspace",
    },
    connectors: {
      openDialogLabel: "GitHub connector",
      dialogTitle: "Connect GitHub",
      dialogDescription: "Let the assistant read a repository and propose changes as pull requests. Nothing is written without your approval.",
      statusChecking: "Checking connection…",
      statusConnected: "Connected",
      statusDisconnected: "Not connected",
      connectedAs: "Connected as {login}",
      avatarAlt: "GitHub avatar of {login}",
      tokenLabel: "Fine-grained personal access token",
      tokenPlaceholder: "github_pat_…",
      tokenPrivacyNote: "Your token is sent once over HTTPS, stored encrypted on the server, and never shown again.",
      showToken: "Show token",
      hideToken: "Hide token",
      connectButton: "Connect GitHub",
      connecting: "Connecting…",
      disconnectButton: "Disconnect",
      disconnecting: "Disconnecting…",
      connectSuccess: "GitHub connected.",
      disconnectSuccess: "GitHub disconnected.",
      closeButton: "Close",
      retryButton: "Retry",
      errorUnavailable: "The GitHub connector is not available on this server yet.",
      errorInvalidToken: "GitHub rejected this token. Check it and try again.",
      errorRateLimited: "Too many attempts. Please wait a moment.",
      errorGeneric: "Something went wrong. Please try again.",
      errorSignIn: "Sign in to use the GitHub connector.",
      setupTitle: "How to create a token",
      setupStep1: "In GitHub, open Settings → Developer settings → Personal access tokens → Fine-grained tokens.",
      setupStep2: "Select only the repositories you want to use.",
      setupStep3: "Grant these minimal permissions, then paste the token above.",
      permissionsTitle: "Required permissions",
      permContents: "Contents: Read & Write",
      permPulls: "Pull requests: Read & Write",
      permMetadata: "Metadata: Read-only",
      permissionNote: "GitHub does not report fine-grained token permissions when you connect. They are checked per repository when you pick a branch and when a pull request is opened, so a missing permission shows up then.",
      pillAttach: "Repository",
      pillAttachAria: "Attach a GitHub repository",
      pillAttachedAria: "Attached repository {target}. Change or detach.",
      pillConnectFirst: "Connect GitHub to attach a repository.",
      pillConnectAction: "Connect GitHub",
      pillSearchPlaceholder: "Search repositories…",
      pillLoadingRepos: "Loading repositories…",
      pillNoRepos: "No repositories found.",
      pillLoadingBranches: "Loading branches…",
      pillNoBranches: "No branches found.",
      pillChooseBranch: "Choose a branch for {repo}",
      pillBack: "Back to repositories",
      pillChangeRepo: "Change repository",
      pillDetach: "Detach repository",
      pillLoadError: "Could not load from GitHub.",
      pillPrivate: "Private",
      pillReadOnly: "Read-only access",
      pillProtected: "Protected",
      pillModelUnsupported: "The selected model cannot use repository tools. Switch to a Gemini model to use this repository.",
      pillModelUnsupportedShort: "Tools off for this model",
      proposalCardLabel: "Proposed pull request",
      proposalRepo: "Repository",
      proposalBase: "Base branch",
      proposalTarget: "New branch",
      proposalFiles: "Changed files",
      proposalLoading: "Loading diff…",
      proposalLoadError: "Could not load this proposal.",
      proposalExpandFile: "Show diff for {path}",
      proposalCollapseFile: "Hide diff for {path}",
      proposalAdditions: "+{count}",
      proposalDeletions: "−{count}",
      proposalActionCreate: "Added",
      proposalActionUpdate: "Modified",
      proposalActionDelete: "Deleted",
      proposalSensitiveBadge: "Sensitive file",
      proposalSensitiveWarning: "Review carefully: workflows, lockfiles and npm config can change how code runs or installs.",
      proposalIntegrityFailed: "This proposal failed integrity checks and may have been tampered with. It cannot be approved.",
      proposalStatusPending: "Awaiting your approval",
      proposalStatusApplying: "Opening pull request…",
      proposalStatusApplied: "Pull request opened",
      proposalStatusRejected: "Rejected",
      proposalStatusFailed: "Failed — you can retry or reject",
      proposalStatusUnpersisted: "Pull request opened",
      proposalUnpersistedNotice: "The pull request was opened, but its status could not be saved. It is safe to leave it as is.",
      proposalApprove: "Approve & Open PR",
      proposalReject: "Reject",
      proposalApproving: "Opening PR…",
      proposalRejecting: "Rejecting…",
      proposalViewPr: "View pull request #{number}",
      proposalViewPrNoNumber: "View pull request",
      proposalExpired: "This proposal expired. Ask for a fresh one.",
      proposalNotRetryable: "This proposal can no longer be applied. Ask for a fresh one.",
      proposalRequestFresh: "Request fresh proposal",
      proposalFreshPrompt: "Please create a fresh proposal for \"{title}\" against the current {branch} branch.",
      proposalReconnectPrompt: "GitHub needs to be reconnected before this can continue.",
      proposalReconnect: "Reconnect GitHub",
      proposalRetry: "Retry",
      proposalInProgress: "Another approval is still in progress. Try again in a few seconds.",
      proposalGenericError: "Could not complete this action.",
      proposalNoDiff: "No textual diff available.",
      proposalRejectedNotice: "This proposal was rejected. Nothing was changed on GitHub.",
      toolAuthInvalid: "GitHub rejected your token. Reconnect GitHub to continue.",
      toolNotConnected: "GitHub is not connected. Connect it to use repository tools.",
      toolProposalLimit: "Proposal limit reached for this reply. Approve or reject the existing proposals first.",
      bannerTitle: "GitHub connector",
      bannerAction: "Connect GitHub",
      oauthConnectButton: "Connect with GitHub",
      oauthRedirecting: "Redirecting to GitHub…",
      oauthHint: "Recommended. Approve access on GitHub and you’ll be brought right back.",
      manualToggle: "Or connect manually with a token",
      oauthConnected: "GitHub connected successfully.",
      oauthErrorTitle: "GitHub connection failed",
      oauthErrorDenied: "GitHub access was not granted. You can try again at any time.",
      oauthErrorState: "The GitHub sign-in session expired or was invalid. Please try again.",
      oauthErrorScope: "GitHub did not grant repository access. Approve the requested permissions and try again.",
      oauthErrorUnavailable: "Quick connect is not available right now. You can connect with a token instead.",
      oauthErrorGeneric: "Could not connect GitHub. Please try again.",
    },
    telegram: {
      title: "Telegram auto-reply",
      description: "When you are away, the assistant answers private Telegram messages from your account.",
      loading: "Loading Telegram settings…",
      unavailable: "Telegram auto-reply is not available on this server yet.",
      loadError: "Could not load Telegram settings.",
      retry: "Retry",
      proRequired: "Telegram auto-reply is a ChatPhoton Pro feature.",
      upgrade: "View Pro plan",
      linkHint: "First, link your Telegram account. The link works once and expires after 10 minutes.",
      linkButton: "Create link",
      openTelegram: "Open Telegram",
      linkOpened: "In Telegram, press Start, then Confirm. Then come back here.",
      refresh: "Check status",
      linkedAs: "Linked to {name}",
      connectTitle: "Connect the bot in Telegram",
      connectStep1: "Open Telegram → Settings → Telegram Business → Chatbots.",
      connectStep2: "Add @{bot} and choose which private chats it can access.",
      connectStep3: "Allow it to reply to messages.",
      connectWaiting: "Waiting for the bot to be connected.",
      cannotReply: "The bot is connected but not allowed to reply. Allow replies in Telegram → Settings → Telegram Business → Chatbots.",
      connected: "Bot connected",
      enabledLabel: "Reply automatically",
      enabledHint: "Replies are sent without asking you first.",
      toneLabel: "Tone",
      toneFriendly: "Friendly",
      toneProfessional: "Professional",
      toneBrief: "Brief",
      instructionsLabel: "What should the assistant know?",
      instructionsHint: "Anything written here may be shared with people who message you.",
      instructionsPlaceholder: "For example: I sell handmade bags. Delivery takes 3 days. I am available from 5 PM.",
      noticeLabel: "Show an “Automated reply” notice",
      noticeHint: "Adds a short line under each automatic reply.",
      save: "Save",
      saving: "Saving…",
      saved: "Telegram settings saved.",
      actionError: "Something went wrong. Please try again.",
      rulesHint: "Each reply uses one Fast message from your quota: up to {perChat} per chat and {perAccount} in total every 24 hours. The assistant pauses in a chat for {pause} minutes after you type there. Messages it reads are kept for {days} days.",
      disconnect: "Disconnect Telegram",
      disconnectHint: "Stops automatic replies and deletes the stored messages.",
      disconnected: "Telegram disconnected.",
      bot: {
        startHint: "Hi! To link this Telegram account, open ChatPhoton AI → Settings → Telegram and create a link.",
        confirmPrompt: "Link this Telegram account to the ChatPhoton account {account}?\n\nThat account will control automatic replies sent from your Telegram. If you did not request this, ignore this message.",
        confirmButton: "Confirm",
        linked: "Linked. Return to ChatPhoton AI → Settings → Telegram to finish the setup.",
        linkExpired: "This link has expired or was already used. Create a new one in ChatPhoton AI → Settings → Telegram.",
        alreadyLinked: "This Telegram account is already linked to another ChatPhoton account. Disconnect it there first.",
        notice: "— Automated reply",
      },
    },
  },
  ar: {
    localeLabel: "العربية",
    switchLanguageLabel: "English",
    skipToContentLabel: "انتقل إلى المحتوى الرئيسي",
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
      pricing: "الباقات والتفعيل",
      admin: "لوحة الإدارة",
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
      projectStudio: "استوديو المشاريع",
      projectStudioHint: "ابنِ مشاريع ويب كاملة مع معاينة مباشرة",
    },
    profile: {
      guestName: "جلسة ضيف",
      guestStatus: "غير مسجّل الدخول · جلسة محلية",
      unconfiguredStatus: "وضع الإعداد · راجع docs/SUPABASE_SETUP.md",
      signIn: "تسجيل الدخول",
      signOut: "تسجيل الخروج",
      createAccount: "إنشاء حساب",
      appearance: "المظهر",
      themeDark: "داكن",
      themeLight: "فاتح",
      themeSystem: "تلقائي",
      language: "اللغة",
    },
    header: {
      trialEligible: "تجربة Pro المجانية: متبقي {limit} رسائل",
      trialActive: "تجربة Pro: متبقي {remaining}/{limit} رسائل",
      trialActiveWithTime: "تجربة Pro: متبقي {remaining}/{limit} رسائل · {time}",
      trialEnded: "انتهت فترة التجربة المجانية",
      upgradeToPro: "ترقية إلى Pro",
      selectModel: "اختر نموذج الذكاء الاصطناعي",
      modelCapabilities: "نماذج Gemini والسحابة",
      contextWindow: "سياق",
      visionBadge: "رؤية",
      thinkingBadge: "استدلال",
      uncensoredBadge: "غير مقيّد",
      proBadge: "Pro",
      freeBadge: "مجاني",
      providerGemini: "Gemini",
      providerCloud: "سحابي",
      tierFast: "سريع",
      tierBalanced: "متوازن",
      tierReasoning: "معمّق",
      tierPreview: "معاينة",
      streamingStatus: "يبثّ الآن",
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
          id: "artifacts",
          category: "العناصر التفاعلية",
          title: "ابنِ لوحة بيانات تفاعلية",
          prompt:
            "أنشئ عنصراً تفاعلياً حياً: لوحة مبيعات تفاعلية مع مرشحات ورسم بياني يمكنني معاينته وتطويره.",
        },
        {
          id: "url",
          category: "قارئ الروابط",
          title: "لخّص أي صفحة ويب",
          prompt:
            "اقرأ هذا الرابط وقدّم لي ملخصاً موجزاً بأهم النقاط والإجراءات المطلوبة: https://",
        },
        {
          id: "personas",
          category: "الشخصيات",
          title: "اشرح بأسلوب شخصية محددة",
          prompt:
            "تصرّف كمراجع أمني خبير وانتقد مسار API في Next.js يتعامل مع رفع الملفات، مع ذكر المخاطر والحلول.",
        },
        {
          id: "compare",
          category: "مقارنة النماذج",
          title: "قارن النماذج في مهمة واحدة",
          prompt:
            "قارن كيف تتعامل نماذج ذكاء اصطناعي مختلفة مع تصميم محدِّد معدل الطلبات لواجهة API، ثم اقترح أفضل نهج.",
        },
      ],
    },
    chat: {
      you: "أنت",
      assistant: "ChatPhoton AI",
      copyMessage: "نسخ الرسالة",
      copiedToast: "تم النسخ إلى الحافظة",
      copyCode: "نسخ الشيفرة",
      regenerateResponse: "إعادة التوليد",
      retryAction: "إعادة المحاولة",
      streamingLabel: "جارٍ توليد الإجابة…",
      queuedLocalBadge: "محفوظ في حالة الواجهة",
      scrollToBottom: "الانتقال إلى الأسفل",
      emptyThread: "أرسل رسالة بالأسفل لبدء هذه المحادثة.",
      wrapLines: "التفاف الأسطر",
      unwrapLines: "إلغاء التفاف الأسطر",
      showLineNumbers: "إظهار أرقام الأسطر",
      hideLineNumbers: "إخفاء أرقام الأسطر",
      dismissBanner: "إغلاق التنبيه",
      previewCode: "معاينة",
      previewAria: "فتح معاينة الشيفرة",
      artifactCode: "الشيفرة",
      artifactPreview: "معاينة",
      artifactViewportDesktop: "حاسوب",
      artifactViewportMobile: "هاتف",
      artifactReload: "إعادة تحميل",
      artifactCopyLog: "نسخ السجل",
      artifactShowChanges: "عرض التغييرات ({count})",
      artifactHideChanges: "إخفاء التغييرات",
      artifactDownload: "تحميل",
      artifactClose: "إغلاق",
      artifactConsole: "وحدة التحكم",
      artifactConsoleLogs: "سجلات وحدة التحكم",
      artifactConsoleClear: "مسح",
      artifactConsoleErrorCount: "الأخطاء",
      artifactFixWithAI: "إصلاح بالذكاء الاصطناعي",
      artifactFixWithAITooltip: "إصلاح أخطاء وحدة التحكم بالذكاء الاصطناعي",
      artifactRepairLoading: "جارٍ إصلاح الشيفرة…",
      artifactRepairCancel: "إلغاء",
      artifactRepairProposalTitle: "الإصلاح المقترح بالذكاء الاصطناعي",
      artifactRepairPatchesApplied: "{count} تصحيح جاهز للمراجعة",
      artifactRepairApply: "تطبيق الإصلاح",
      artifactRepairDiscard: "تجاهل",
      artifactRepairErrorTitle: "فشل إصلاح الشيفرة",
      artifactRepairRetry: "إعادة المحاولة",
      artifactRepairDismiss: "إغلاق",
      artifactRepairAppliedToast: "تم تطبيق إصلاح الشيفرة",
      artifactRepairUnsupportedLang:
        "الإصلاح بالذكاء الاصطناعي متاح لشيفرات HTML و SVG فقط.",
      artifactRepairSignInRequired:
        "سجّل الدخول لاستخدام الإصلاح بالذكاء الاصطناعي.",
      artifactRepairNetworkError:
        "تعذّر الوصول إلى خدمة الإصلاح. تم الاحتفاظ بالشيفرة الأصلية دون تغيير.",
      artifactCodeEditable: "الشيفرة (قابلة للتحرير)",
      artifactCodeReset: "إعادة تعيين",
      artifactCodeResetTooltip: "إعادة تعيين إلى الشيفرة الأصلية",
      artifactAutoUpdate: "تحديث تلقائي",
      artifactAutoUpdateTooltip: "تحديث المعاينة تلقائياً أثناء الكتابة",
      artifactCollapseConsole: "طي وحدة التحكم",
      artifactExpandConsole: "توسيع وحدة التحكم",
      signInRequiredTitle: "سجّل الدخول للتحدث مع ChatPhoton AI",
      signInRequiredDesc:
        "سجّل الدخول بحسابك لبثّ الإجابات بأمان من الخادم ومزامنة محادثاتك في مساحة العمل.",
      supabaseSetupTitle: "يلزم إعداد Supabase (.env.local)",
      supabaseSetupDesc:
        "أضف NEXT_PUBLIC_SUPABASE_URL و NEXT_PUBLIC_SUPABASE_ANON_KEY في ملف .env.local (راجع docs/SUPABASE_SETUP.md) ثم أعد تشغيل الخادم.",
      providerSetupTitle: "مفتاح الذكاء الاصطناعي غير مُعدّ (.env.local)",
      providerSetupDesc:
        "أضف GEMINI_API_KEY في ملف .env.local ثم أعد تشغيل الخادم لتفعيل البثّ المباشر لإجابات Google Gemini.",
      cloudProviderSetupDesc:
        "أضف VENICE_API_KEY أو OPENAI_COMPAT_BASE_URL و OPENAI_COMPAT_API_KEY في ملف .env.local ثم أعد تشغيل الخادم لتفعيل النماذج السحابية.",
      rateLimitedTitle: "تم تجاوز حدّ الطلبات المؤقت",
      concurrentStreamTitle: "يوجد رد قيد التوليد حالياً",
      proRequiredTitle: "يتطلب هذا النموذج باقة ChatPhoton Pro",
      quotaExceededTitle: "تم استهلاك الحصة اليومية للرسائل",
      streamErrorTitle: "تعذّر إكمال الإجابة",
      streamErrorDefault:
        "لم نتمكن من إكمال توليد هذه الإجابة الآن. اضغط على إعادة التوليد للمحاولة مرة أخرى.",
      incompleteReplyTitle: "قد تكون الإجابة غير مكتملة",
      incompleteReplyDesc:
        "انقطع الاتصال قبل اكتمال الإجابة. تم الاحتفاظ بالجزء المُستلم؛ اضغط على إعادة التوليد للمحاولة مرة أخرى.",
      truncatedReplyDesc:
        "بلغت الإجابة الحد الأقصى للطول وتم اقتطاعها. اضغط على إعادة التوليد أو اطلب المتابعة.",
      loadConversationErrorTitle: "تعذّر تحميل رسائل المحادثة",
      loadConversationErrorDesc:
        "حدث خطأ أثناء جلب سجل المحادثة من الخادم. تحقّق من اتصالك ثم أعد المحاولة.",
      retryWithModel: "إعادة المحاولة باستخدام…",
      versionSwitcher: "إصدار",
      sameModel: "نفس النموذج ({model})",
      versionModelBadge: "{model} · {time}",
      regenerateWithModel: "إعادة التوليد بـ {model}",
      versionLimitReached: "تم الوصول للحد الأقصى من الإصدارات (10)",
    },
    composer: {
      placeholder: "اسأل ChatPhoton AI أي شيء…",
      send: "إرسال الرسالة",
      stop: "إيقاف التوليد",
      attachFile: "إرفاق صورة أو PDF أو ملف برمجي",
      removeAttachment: "إزالة المرفق",
      shortcutHint: "Enter للإرسال · Shift+Enter لسطر جديد · Ctrl/⌘+K لوحة الأوامر · Ctrl/⌘+Shift+K لمحادثة جديدة",
      maxAttachmentsToast: "يمكنك إرفاق ما يصل إلى 5 ملفات في كل رسالة.",
      blockedFileToast: "الملفات التنفيذية محظورة لدواعي الأمان.",
      unsupportedFileToast:
        "نوع الملف غير مدعوم. يُسمح بالصور أو PDF أو Markdown أو CSV أو JSON أو الملفات النصية والبرمجية.",
      fileTooLargeToast: "حجم الملف يتجاوز الحد الأقصى (10 ميغابايت).",
      emptyFileToast: "لا يمكن إرفاق ملف فارغ.",
      dropFilesTitle: "أفلت الملفات هنا لإرفاقها",
      dropFilesHint:
        "الصور وملفات PDF و Markdown و CSV و JSON والملفات البرمجية حتى 10 ميغابايت",
      previewAttachment: "معاينة المرفق",
      openAttachmentExternal: "فتح / تنزيل الملف",
      noInlinePreview: "تم إرفاق المستند بأمان لتحليله بواسطة الذكاء الاصطناعي.",
    },
    contextMeter: {
      label: "السياق",
      estimateDisclaimer: "مقدر — قد تختلف الرموز الفعلية",
      warningThreshold: "المحادثة طويلة: ابدأ محادثة جديدة لردود أفضل",
      criticalThreshold: "تم تجاوز حد السياق",
      newChatAction: "محادثة جديدة",
      tokensUsed: "{used} / {budget} رمز",
      breakdownDraft: "المسودة",
      breakdownHistory: "السجل",
      breakdownSystemPrompt: "تعليمات النظام",
      breakdownPersonaPrompt: "تعليمات الشخصية",
      breakdownFraming: "تكلفة التنسيق",
    },
    tools: {
      webSearchShort: "بحث",
      toolsMenuLabel: "أدوات الذكاء الاصطناعي",
      toolsMenuHeading: "أدوات الذكاء الاصطناعي المعيارية",
      runningTool: "جارٍ استخدام الأداة…",
      usedToolsCount: "الأدوات المستخدمة",
      sourcesHeading: "المصادر",
      items: {
        web_search: {
          label: "البحث المباشر عبر Google",
          desc: "دعم الإجابات بنتائج الويب المحدّثة مع روابط المصادر الموثّقة.",
        },
        url_reader: {
          label: "قارئ الروابط الآمن",
          desc: "جلب وتلخيص صفحات التوثيق والروابط العامة عبر HTTPS بأمان.",
        },
        calculator: {
          label: "محرّك الرياضيات الدقيق",
          desc: "حساب المعادلات الرياضية والعلمية بدقة حتمية.",
        },
        datetime: {
          label: "التوقيت والمناطق الزمنية",
          desc: "معرفة الوقت الدقيق وفروق التوقيت عبر المناطق الزمنية العالمية.",
        },
        structured_analyzer: {
          label: "محلّل البيانات و JSON",
          desc: "حساب عدد الأحرف والبايتات وبصمة SHA-256 والتحقق من بنية JSON.",
        },
      },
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
      description:
        "خصّص واجهة ChatPhoton AI واتجاه اللغة وحصة الاستخدام والنموذج الافتراضي.",
      tabGeneral: "عام",
      tabAppearance: "المظهر واللغة",
      tabTelegram: "تيليغرام",
      tabData: "البيانات",
      defaultModelLabel: "النموذج الافتراضي",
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
      clearWorkspaceHint:
        "إزالة جميع المحادثات المحفوظة في جلسة المتصفح الحالية.",
      clearWorkspaceAction: "مسح المحادثات",
      workspaceClearedToast: "تم مسح المحادثات",
      settingsSavedToast: "تم تحديث التفضيلات",
      backToChat: "العودة إلى المحادثة",
      systemInstructionLabel: "تعليمات النظام المخصّصة",
      systemInstructionHint:
        "توجيهات اختيارية مستمرة تُطبّق على محادثاتك مع المساعد.",
      systemInstructionPlaceholder:
        "مثال: أجب بإيجاز مع أمثلة برمجية دقيقة بلغة TypeScript…",
      saveSystemInstruction: "حفظ التعليمات",
    },
    persona: {
      studioTitle: "استوديو الشخصيات",
      studioDescription: "أنشئ وخصّص وفعّل شخصيات ذكية اصطناعية بتعليمات وسلوكيات مميزة.",
      activePersona: "الشخصية النشطة",
      noActivePersona: "لا توجد شخصية نشطة",
      clearPersona: "مسح الشخصية النشطة",
      builtIn: "مدمجة",
      custom: "مخصّصة",
      createPersona: "إنشاء شخصية",
      editPersona: "تعديل الشخصية",
      duplicatePersona: "تكرار",
      deletePersona: "حذف",
      personaName: "الاسم",
      personaNamePlaceholder: "مثال: مراجع شيفرة أول",
      personaDescription: "الوصف",
      personaDescriptionPlaceholder: "ملخص مختصر لما تفعله هذه الشخصية…",
      personaIcon: "الأيقونة",
      personaSystemPrompt: "تعليمات النظام",
      personaSystemPromptPlaceholder: "حدّد سلوك الشخصية ونبرتها وقيودها…",
      personaSystemPromptHint: "8,000 حرف كحد أقصى. تتجاوز التعليمات العامة عند التفعيل.",
      personaPreferredModel: "النموذج المفضّل (اختياري)",
      personaPreferredModelHint: "النموذج المقترح لهذه الشخصية. يمكنك تجاوزه يدوياً.",
      savePersona: "حفظ الشخصية",
      cancel: "إلغاء",
      deleteConfirmTitle: "حذف الشخصية؟",
      deleteConfirmDescription: "سيؤدي هذا إلى إزالة هذه الشخصية نهائياً. لا يمكن حذف الشخصيات المدمجة.",
      cannotDeleteBuiltIn: "لا يمكن حذف الشخصيات المدمجة. كرّرها لتخصيصها.",
      duplicatedToast: "تم تكرار الشخصية",
      createdToast: "تم إنشاء الشخصية",
      updatedToast: "تم تحديث الشخصية",
      deletedToast: "تم حذف الشخصية",
      activatedToast: "تم تفعيل الشخصية",
      deactivatedToast: "تم مسح الشخصية",
      nameRequired: "اسم الشخصية مطلوب",
      systemPromptRequired: "تعليمات النظام مطلوبة",
      builtInCodeReviewer: "مراجع شيفرة صارم",
      builtInCodeReviewerDesc: "مراجعات شيفرة بجودة الإنتاج. يكشف الأخطاء والثغرات الأمنية ومشاكل الأداء ومخالفات الأسلوب.",
      builtInTechnicalTranslator: "مترجم تقني",
      builtInTechnicalTranslatorDesc: "ترجمة تقنية دقيقة إنجليزية↔عربية. تحافظ على المصطلحات والشيفرة والتنسيق. تشرح الاصطلاحات سياقياً.",
      builtInConciseTutor: "مدرّس موجز",
      builtInConciseTutorDesc: "يشرح المواضيع المعقدة في 3 فقرات قصيرة كحد أقصى. يستخدم التشبيهات والأمثلة الملموسة بلا حشو.",
      builtInSecurityAuditor: "مدقق أمني",
      builtInSecurityAuditorDesc: "مراجعة تنافسية للثغرات (OWASP، حقن، مصادقة، تشفير، أسرار). يُخرج نتائج مرتبة مع إصلاحات.",
      preferredModelBadge: "النموذج المفضّل",
    },
    billing: {
      planFree: "مجاني",
      planPro: "Pro",
      currentPlanLabel: "الباقة الحالية",
      dailyFastUsage: "النماذج السريعة اليوم",
      dailyProUsage: "نماذج Pro اليوم",
      cycleUsageLabel: "دورة 30 يومًا",
      remainingLabel: "متبقية",
      reservedInFlight: "قيد التنفيذ",
      resetsAtLabel: "التجديد اليومي",
      proActiveUntil: "صالح حتى",
      proUnlimitedExpiry: "اشتراك Pro نشط",
      upgradeToProCta: "الترقية إلى Pro",
      managePlanCta: "الباقات والتفعيل",
      viewPlansCta: "مقارنة الباقات وتفعيل كود",
      unlockModelTitle: "فتح نماذج Pro المتقدمة",
      unlockModelDesc:
        "رقِّ حسابك إلى باقة ChatPhoton Pro أو أدخل كود تفعيل أدناه لفتح نموذج Venice Uncensored 1.2 (يدعم الصور) و Gemini 3.6 Flash و Photon Max و 100 رسالة Fast + 100 رسالة Pro يومياً.",
      pricingTitle: "باقات ChatPhoton AI",
      pricingSubtitle:
        "حصص استخدام عادل واضحة عبر نماذج Google Gemini و Venice Uncensored 1.2 — فعّل باقة Pro فوراً باستخدام كود التفعيل.",
      freeCardTitle: "الباقة المجانية",
      freeCardPrice: "$0",
      freeCardSubtitle:
        "ذكاء يومي سريع مع تجربة مجانية لمرة واحدة لمدة 7 ساعات (15 رسالة سريعة).",
      freeFeatures: [
        "10 رسائل Fast يومياً · 200 رسالة Fast لكل دورة 30 يوماً (0 Pro)",
        "حتى 1,000 حرف للرسالة (2,000 حرف خلال تجربة الـ 7 ساعات السريعة)",
        "نافذة سياق 4,000 توكن (16,000 حرف) · مخرجات حتى 1,024 توكن",
        "نماذج Gemini 3.5 Flash / Flash-Lite و Photon Ultra و Flash و Spark",
        "البحث المباشر عبر Google وإرفاق حتى صورتين في كل رسالة",
      ],
      proCardTitle: "باقة ChatPhoton Pro",
      proCardPrice: "10,000 د.ع / $7.99",
      proCardSubtitle:
        "للدورة الشهرية (30 يوماً) · باقة 3 أشهر بـ 25,000 د.ع / $19.99 تمنح 3 دورات شهرية متجددة ومنفصلة (90 يوماً) وليست رصيداً واحداً مجمّعاً.",
      proPopularBadge: "موصى به",
      proFeatures: [
        "يومياً (حصتان منفصلتان تماماً): 100 Fast + 100 Pro (200/يوم)",
        "سقف الدورة المتجددة (30 يوماً): 2,000 Fast + 1,500 Pro (3,500/دورة)",
        "فصل صارم بين العدادين: لا يمكن استبدال حصة Fast بـ Pro أو العكس",
        "باقة 3 أشهر = 3 دورات شهرية متجددة ومنفصلة (90 يوماً، بدون رصيد مجمّع)",
        "حتى 4,000 حرف/رسالة · سياق 8,000 توكن (32K حرف) · مخرجات 2,000 توكن · صورتان/رسالة",
        "فتح Venice Uncensored 1.2 (يدعم الصور) و Photon Max و Reasoning و Gemini 3.6 Flash",
      ],
      activePlanBadge: "باقتك الحالية",
      includedInFreeBadge: "مشمول",
      redeemHeading: "تفعيل كود اشتراك Pro",
      redeemSubheading:
        "هل لديك كود تفعيل ChatPhoton Pro؟ أدخله بالأسفل لفتح المزايا فوراً. عند تفعيل كود إضافي تُضاف الأيام الجديدة إلى تاريخ انتهاء اشتراكك الحالي.",
      redeemPlaceholder: "PHOTON-XXXX-XXXX",
      redeemSubmit: "تفعيل الباقة",
      redeemingLabel: "جارٍ التفعيل…",
      redeemSignInHint: "يرجى تسجيل الدخول إلى حسابك أولاً لتفعيل كود الاشتراك.",
    },
    admin: {
      title: "لوحة إدارة الاشتراكات والأكواد",
      subtitle:
        "راقب مشتركي Pro النشطين وحجم الرسائل اليومي وأنشئ أو ألغِ أكواد التفعيل PHOTON.",
      forbiddenTitle: "403 · صلاحية المشرف مطلوبة",
      forbiddenDesc:
        "بريدك الإلكتروني غير مُدرج ضمن قائمة ADMIN_EMAILS على الخادم. أضف بريدك الموثّق إلى ADMIN_EMAILS في ملف .env.local ثم أعد تشغيل الخادم.",
      serviceRoleMissingTitle: "المتغير SUPABASE_SERVICE_ROLE_KEY غير مُعدّ",
      serviceRoleMissingDesc:
        "أضف SUPABASE_SERVICE_ROLE_KEY في ملف .env.local على الخادم لتفعيل إحصاءات الإدارة وإنشاء الأكواد.",
      refreshButton: "تحديث",
      statTotalUsers: "إجمالي المستخدمين",
      statActivePro: "مشتركو Pro النشطون",
      statTodayMessages: "رسائل اليوم (UTC)",
      statActiveCodes: "أكواد التفعيل النشطة",
      generatorTitle: "توليد أكواد تفعيل جديدة",
      generatorSubtitle:
        "إنشاء أكواد PHOTON-XXXX-XXXX عشوائية مؤمّنة تشفيرياً للتوزيع.",
      durationLabel: "مدة الاشتراك",
      durationDaysSuffix: "يوم",
      batchCountLabel: "عدد الأكواد",
      maxUsesLabel: "الحد الأقصى للاستخدام / كود",
      noteLabel: "ملاحظة داخلية (اختياري)",
      notePlaceholder: "مثال: عرض الإطلاق · دفعة العملاء الأوائل",
      generateAction: "توليد الأكواد",
      generatingAction: "جارٍ التوليد…",
      copyAllNewCodes: "نسخ الأكواد المولّدة حديثاً",
      codesListTitle: "سجل أكواد التفعيل",
      emptyCodesHint: "لم يتم توليد أي أكواد تفعيل بعد.",
      codeStatusActive: "نشط",
      codeStatusRevoked: "ملغى",
      codeStatusExhausted: "مكتمل الاستخدام",
      revokeAction: "إيقاف",
      reactivateAction: "تفعيل",
      copyCodeAction: "نسخ الكود",
      subscribersTitle: "مشتركو Pro النشطون",
      emptySubscribersHint: "لا يوجد مشتركو Pro نشطون حالياً.",
      codesGeneratedToast: "تم توليد أكواد التفعيل بنجاح",
      codeUpdatedToast: "تم تحديث حالة الكود",
    },
    commandPalette: {
      open: "لوحة الأوامر",
      placeholder: "اكتب أمراً أو ابحث…",
      noResults: "لا توجد نتائج",
      sections: {
        navigation: "التنقل",
        workspace: "مساحة العمل",
        appearance: "المظهر",
        account: "الحساب",
        admin: "الإدارة",
      },
      actions: {
        newChat: "محادثة جديدة",
        searchConversations: "البحث في المحادثات",
        toggleSidebar: "إظهار/إخفاء الشريط الجانبي",
        toggleTheme: "تبديل السمة",
        toggleLanguage: "تبديل اللغة",
        clearConversations: "مسح المحادثات المحلية",
        signIn: "تسجيل الدخول",
        signOut: "تسجيل الخروج",
        upgradePro: "الترقية إلى Pro",
        redeemCode: "تفعيل كود الاشتراك",
        openAdmin: "فتح لوحة الإدارة",
        themeDark: "السمة: داكن",
        themeLight: "السمة: فاتح",
        themeSystem: "السمة: تلقائي",
        languageEn: "اللغة: English (LTR)",
        languageAr: "اللغة: العربية (RTL)",
      },
    },
    studio: {
      title: "استوديو المشاريع",
      backToChat: "العودة إلى المحادثة",
      newProject: "مشروع جديد",
      heroEyebrow: "منشئ المشاريع المباشر",
      heroTitle: "ماذا ستبني اليوم؟",
      heroSubtitle: "صِف فكرتك وشاهد مشروع ويب كاملاً وجاهزاً للتشغيل يُبنى أمامك مباشرة.",
      promptPlaceholder: "صِف مشروعك — مثلاً: صفحة هبوط بألوان نيون لعلامة قهوة…",
      followUpPlaceholder: "اطلب تعديلات — مثلاً: أضف زر الوضع الداكن…",
      build: "ابنِ",
      send: "إرسال",
      stop: "إيقاف",
      modelLabel: "النموذج",
      startersLabel: "ابدأ من فكرة",
      starters: [
        {
          id: "landing",
          title: "صفحة هبوط",
          description: "قسم رئيسي ومزايا وأسعار ودعوة لاتخاذ إجراء.",
          prompt: "ابنِ صفحة هبوط حديثة ومتجاوبة لمنتج SaaS تتضمن قسماً رئيسياً جريئاً وشبكة مزايا وجدول أسعار وآراء العملاء وتذييلاً بدعوة لاتخاذ إجراء، مع حركات تمرير سلسة.",
        },
        {
          id: "game",
          title: "لعبة تفاعلية",
          description: "لعبة متصفح قابلة للعب مع نقاط وتحكم.",
          prompt: "ابنِ لعبة متصفح مصقولة وقابلة للعب على HTML canvas مع تحكم بلوحة المفاتيح واللمس، وتتبع النقاط، وصعوبة متزايدة، وشاشة بداية، وشاشة نهاية مع إعادة التشغيل.",
        },
        {
          id: "dashboard",
          title: "لوحة تحليلات",
          description: "بطاقات مؤشرات ورسوم بيانية وجدول بيانات.",
          prompt: "ابنِ لوحة تحليلات أنيقة تتضمن شريطاً جانبياً وبطاقات مؤشرات أداء ورسماً خطياً وآخر بالأعمدة متحركين باستخدام canvas أو SVG، وجدول بيانات قابلاً للفرز ببيانات نموذجية واقعية.",
        },
        {
          id: "portfolio",
          title: "معرض أعمال شخصي",
          description: "نبذة وعرض للمشاريع ونموذج تواصل.",
          prompt: "ابنِ موقع معرض أعمال شخصي أنيقاً يتضمن قسماً تعريفياً ونبذة عني ومعرض مشاريع قابلاً للتصفية وقسم المهارات ونموذج تواصل مع التحقق من المدخلات، وبتصميم متجاوب بالكامل.",
        },
      ],
      you: "أنت",
      agent: "وكيل الاستوديو",
      phasePlanning: "التخطيط",
      phaseBuilding: "البناء",
      phaseReady: "جاهز",
      phaseStopped: "تم الإيقاف",
      phaseError: "حدث خطأ ما",
      noCodeNotice: "لم يتم العثور على مشروع قابل للتشغيل في هذا الرد.",
      projectFile: "ملف المشروع",
      lines: "سطر",
      tabChat: "المحادثة",
      tabPreview: "المعاينة",
      preview: "المعاينة",
      code: "الكود",
      desktop: "سطح المكتب",
      tablet: "جهاز لوحي",
      mobile: "جوال",
      reload: "إعادة تحميل المعاينة",
      fullscreen: "ملء الشاشة",
      exitFullscreen: "الخروج من ملء الشاشة",
      copy: "نسخ الكود",
      copied: "تم النسخ",
      download: "تنزيل ‎.html",
      buildingOverlay: "جارٍ بناء مشروعك…",
      emptyStageTitle: "ستظهر المعاينة المباشرة هنا",
      emptyStageHint: "يُعرض المشروع فور بدء الوكيل بكتابة الكود.",
      previewFrameTitle: "معاينة المشروع المباشرة",
      errorGeneric: "تعذّر إكمال البناء. يرجى المحاولة مرة أخرى.",
      errorSignIn: "يرجى تسجيل الدخول لاستخدام استوديو المشاريع.",
      errorQuota: "لقد وصلت إلى حد الاستخدام المتاح حالياً.",
      line: "سطر",
      completingBuild: "جاري إكمال البناء…",
      continueBuilding: "إكمال البناء",
      versions: "الإصدارات",
      latest: "الأحدث",
      viewingVersion: "تعرض {version} — التعديلات التالية ستتفرع من هنا",
      runtimeError: "خطأ في التشغيل",
      runtimeErrors: "أخطاء في التشغيل",
      fixWithAI: "إصلاح بالذكاء",
      fixPromptIntro: "المعاينة تُظهر أخطاء التشغيل التالية. أصلحها وأعد المشروع كاملاً بعد التصحيح:",
      openInNewTab: "فتح في تبويب جديد",
      sessionLabel: "المحادثة #{n}",
      freshMemory: "تجديد الذاكرة",
      freshMemoryHint: "بدء محادثة جديدة عند التعديل القادم مع الاحتفاظ بأحدث نسخة",
      freshMemoryQueued: "ذاكرة جديدة عند التعديل القادم",
      handoffDivider: "المحادثة #{n} — ذاكرة جديدة مع الاحتفاظ بنسخة v{v}",
      myProjects: "مشاريعي",
      recentProjects: "مشاريعك الأخيرة",
      viewAllProjects: "عرض الكل",
      searchProjects: "ابحث في المشاريع",
      noProjects: "لا توجد مشاريع محفوظة بعد",
      renameProject: "إعادة تسمية",
      deleteProject: "حذف",
      deleteProjectConfirm: "حذف «{title}» وجميع نسخه؟",
      projectsCancel: "إلغاء",
      projectsSave: "حفظ",
      projectsClose: "إغلاق",
      saving: "جارٍ الحفظ…",
      saved: "تم الحفظ",
      saveFailed: "فشل الحفظ",
      saveRetry: "إعادة المحاولة",
      historyUnavailable: "السجل غير متاح — العمل في الذاكرة فقط",
      loadingProject: "جارٍ تحميل المشروع…",
      projectLoadFailed: "تعذّر فتح هذا المشروع.",
      untitledProject: "مشروع بدون عنوان",
      unsavedPrompt: "لم تُحفظ هذه النسخة في السحابة بعد.",
      unsavedDiscard: "تجاهل",
      backToLatest: "العودة إلى {version}",
      quickRefineLabel: "تحسين سريع",
      quickRefine: [
        { id: "mobile", label: "تحسين الجوال", prompt: "حسّن التصميم لشاشات الجوال: أحجام مناسبة للمس، دون تمرير أفقي، ونصوص مقروءة." },
        { id: "visuals", label: "تطوير المظهر والحركة", prompt: "طوّر التصميم المرئي وأضف حركات وانتقالات سلسة وأنيقة." },
        { id: "theme", label: "تبديل داكن/فاتح", prompt: "أضف زر تبديل بين الوضع الداكن والفاتح يحفظ الاختيار ويراعي إعداد النظام." },
        { id: "interactive", label: "تعزيز التفاعل", prompt: "عزّز التفاعل بسلوكيات أغنى عند التمرير والنقر ولوحة المفاتيح مع ملاحظات مرئية." },
      ],
      memoryRefresh: "تجديد الذاكرة",
      memoryRefreshHint: "إعادة تشغيل ذاكرة الذكاء الاصطناعي من آخر نسخة من الكود",
      memoryRefreshTitle: "تجديد ذاكرة الذكاء الاصطناعي؟",
      memoryRefreshBody: "سيتابع الذكاء الاصطناعي من نسخة الكود {version} ويضع الرسائل القديمة جانبًا، لتبقى التعديلات سريعة ومركّزة.",
      memoryRefreshSafe: "لن يتم حذف الكود الحالي أو المعاينة. تبقى الرسائل القديمة ظاهرة.",
      memoryRefreshNoteLabel: "ملخص المشروع (اختياري)",
      memoryRefreshNotePlaceholder: "أهم الأهداف أو القرارات التي يجب أن يتذكرها الذكاء الاصطناعي…",
      memoryRefreshConfirm: "تجديد الذاكرة",
      memoryRefreshDivider: "تم تجديد الذاكرة بناءً على آخر نسخة من الكود",
      memoryRefreshSuggest: "أصبحت هذه المحادثة طويلة. جدّد الذاكرة لتعديلات أسرع وأكثر تركيزًا.",
      memoryRefreshDismiss: "إخفاء",
    },
    auth: {
      signInTitle: "تسجيل الدخول إلى ChatPhoton AI",
      signInSubtitle:
        "زامن محادثاتك بأمان عبر الحاسوب وأجهزة Android و iOS.",
      signUpTitle: "إنشاء حساب ChatPhoton AI",
      signUpSubtitle: "ذكاؤك الكامل. في واجهة واحدة.",
      forgotTitle: "استعادة كلمة المرور",
      forgotSubtitle:
        "أدخل بريدك الإلكتروني وسنرسل إليك رابط استعادة آمن.",
      resetTitle: "تعيين كلمة مرور جديدة",
      resetSubtitle: "أدخل كلمة مرور قوية ومطابقة (8 أحرف على الأقل).",
      emailLabel: "البريد الإلكتروني",
      emailPlaceholder: "you@example.com",
      passwordLabel: "كلمة المرور",
      passwordPlaceholder: "••••••••••••",
      confirmPasswordLabel: "تأكيد كلمة المرور الجديدة",
      fullNameLabel: "الاسم المعروض",
      fullNamePlaceholder: "سارة أحمد",
      continueButton: "متابعة",
      sendResetLinkButton: "إرسال رابط الاستعادة",
      updatePasswordButton: "تحديث كلمة المرور",
      forgotPasswordLink: "نسيت كلمة المرور؟",
      noAccountPrompt: "ليس لديك حساب؟",
      haveAccountPrompt: "لديك حساب بالفعل؟",
      rememberPasswordPrompt: "تذكّرت كلمة المرور؟",
      verificationSentTitle: "تحقّق من بريدك الإلكتروني",
      verificationSentDesc:
        "أرسلنا رابط التفعيل إلى بريدك الإلكتروني. افتح الرابط لتفعيل حسابك في ChatPhoton AI.",
      resetSentTitle: "تم إرسال رابط الاستعادة",
      resetSentDesc:
        "إذا كان هناك حساب مرتبط بهذا البريد، فسيصلك رابط إعادة تعيين كلمة المرور قريباً.",
      callbackErrorBanner:
        "انتهت صلاحية رابط المصادقة أو تعذّر التحقق منه. يرجى طلب رابط جديد.",
      unconfiguredAuthNotice:
        "لم يتم إعداد مفاتيح Supabase بعد. أضف NEXT_PUBLIC_SUPABASE_URL و NEXT_PUBLIC_SUPABASE_ANON_KEY في ملف .env.local (راجع docs/SUPABASE_SETUP.md).",
      returnToWorkspace: "العودة إلى مساحة العمل",
    },
    connectors: {
      openDialogLabel: "موصل GitHub",
      dialogTitle: "ربط GitHub",
      dialogDescription: "اسمح للمساعد بقراءة مستودع واقتراح تعديلات على شكل طلبات سحب. لا يُكتب أي شيء دون موافقتك.",
      statusChecking: "جارٍ التحقق من الاتصال…",
      statusConnected: "متصل",
      statusDisconnected: "غير متصل",
      connectedAs: "متصل باسم {login}",
      avatarAlt: "صورة GitHub الخاصة بـ {login}",
      tokenLabel: "رمز وصول شخصي دقيق الصلاحيات",
      tokenPlaceholder: "github_pat_…",
      tokenPrivacyNote: "يُرسل الرمز مرة واحدة عبر HTTPS ويُخزَّن مشفّرًا على الخادم ولا يُعرض مجددًا.",
      showToken: "إظهار الرمز",
      hideToken: "إخفاء الرمز",
      connectButton: "ربط GitHub",
      connecting: "جارٍ الربط…",
      disconnectButton: "قطع الاتصال",
      disconnecting: "جارٍ قطع الاتصال…",
      connectSuccess: "تم ربط GitHub.",
      disconnectSuccess: "تم قطع اتصال GitHub.",
      closeButton: "إغلاق",
      retryButton: "إعادة المحاولة",
      errorUnavailable: "موصل GitHub غير متاح على هذا الخادم بعد.",
      errorInvalidToken: "رفض GitHub هذا الرمز. تحقق منه وأعد المحاولة.",
      errorRateLimited: "محاولات كثيرة. يرجى الانتظار قليلًا.",
      errorGeneric: "حدث خطأ ما. يرجى المحاولة مرة أخرى.",
      errorSignIn: "سجّل الدخول لاستخدام موصل GitHub.",
      setupTitle: "كيفية إنشاء الرمز",
      setupStep1: "في GitHub، افتح Settings ← Developer settings ← Personal access tokens ← Fine-grained tokens.",
      setupStep2: "اختر المستودعات التي تريد استخدامها فقط.",
      setupStep3: "امنح هذه الصلاحيات الدنيا ثم الصق الرمز أعلاه.",
      permissionsTitle: "الصلاحيات المطلوبة",
      permContents: "Contents: قراءة وكتابة",
      permPulls: "Pull requests: قراءة وكتابة",
      permMetadata: "Metadata: قراءة فقط",
      permissionNote: "لا يُبلغ GitHub عن صلاحيات الرموز الدقيقة عند الربط. يتم التحقق منها لكل مستودع عند اختيار الفرع وعند فتح طلب السحب، لذا يظهر أي نقص في الصلاحيات حينها.",
      pillAttach: "مستودع",
      pillAttachAria: "إرفاق مستودع GitHub",
      pillAttachedAria: "المستودع المرفق {target}. تغيير أو فصل.",
      pillConnectFirst: "اربط GitHub لإرفاق مستودع.",
      pillConnectAction: "ربط GitHub",
      pillSearchPlaceholder: "ابحث في المستودعات…",
      pillLoadingRepos: "جارٍ تحميل المستودعات…",
      pillNoRepos: "لم يتم العثور على مستودعات.",
      pillLoadingBranches: "جارٍ تحميل الفروع…",
      pillNoBranches: "لم يتم العثور على فروع.",
      pillChooseBranch: "اختر فرعًا للمستودع {repo}",
      pillBack: "العودة إلى المستودعات",
      pillChangeRepo: "تغيير المستودع",
      pillDetach: "فصل المستودع",
      pillLoadError: "تعذّر التحميل من GitHub.",
      pillPrivate: "خاص",
      pillReadOnly: "وصول للقراءة فقط",
      pillProtected: "محمي",
      pillModelUnsupported: "النموذج المحدد لا يدعم أدوات المستودع. بدّل إلى نموذج Gemini لاستخدام هذا المستودع.",
      pillModelUnsupportedShort: "الأدوات متوقفة لهذا النموذج",
      proposalCardLabel: "طلب سحب مقترح",
      proposalRepo: "المستودع",
      proposalBase: "الفرع الأساسي",
      proposalTarget: "الفرع الجديد",
      proposalFiles: "الملفات المتغيرة",
      proposalLoading: "جارٍ تحميل الفروقات…",
      proposalLoadError: "تعذّر تحميل هذا الاقتراح.",
      proposalExpandFile: "عرض الفروقات لـ {path}",
      proposalCollapseFile: "إخفاء الفروقات لـ {path}",
      proposalAdditions: "+{count}",
      proposalDeletions: "−{count}",
      proposalActionCreate: "مضاف",
      proposalActionUpdate: "معدّل",
      proposalActionDelete: "محذوف",
      proposalSensitiveBadge: "ملف حساس",
      proposalSensitiveWarning: "راجع بعناية: ملفات سير العمل وملفات القفل وإعدادات npm قد تغيّر طريقة تشغيل الشيفرة أو تثبيتها.",
      proposalIntegrityFailed: "فشل هذا الاقتراح في فحوصات السلامة وربما تم العبث به. لا يمكن اعتماده.",
      proposalStatusPending: "بانتظار موافقتك",
      proposalStatusApplying: "جارٍ فتح طلب السحب…",
      proposalStatusApplied: "تم فتح طلب السحب",
      proposalStatusRejected: "مرفوض",
      proposalStatusFailed: "فشل — يمكنك إعادة المحاولة أو الرفض",
      proposalStatusUnpersisted: "تم فتح طلب السحب",
      proposalUnpersistedNotice: "تم فتح طلب السحب لكن تعذّر حفظ حالته. يمكنك تركه كما هو بأمان.",
      proposalApprove: "اعتماد وفتح PR",
      proposalReject: "رفض",
      proposalApproving: "جارٍ فتح PR…",
      proposalRejecting: "جارٍ الرفض…",
      proposalViewPr: "عرض طلب السحب #{number}",
      proposalViewPrNoNumber: "عرض طلب السحب",
      proposalExpired: "انتهت صلاحية هذا الاقتراح. اطلب اقتراحًا جديدًا.",
      proposalNotRetryable: "لم يعد بالإمكان تطبيق هذا الاقتراح. اطلب اقتراحًا جديدًا.",
      proposalRequestFresh: "طلب اقتراح جديد",
      proposalFreshPrompt: "يرجى إنشاء اقتراح جديد لـ \"{title}\" على الفرع {branch} الحالي.",
      proposalReconnectPrompt: "يجب إعادة ربط GitHub قبل المتابعة.",
      proposalReconnect: "إعادة ربط GitHub",
      proposalRetry: "إعادة المحاولة",
      proposalInProgress: "هناك موافقة أخرى قيد التنفيذ. حاول مجددًا بعد ثوانٍ.",
      proposalGenericError: "تعذّر إكمال هذا الإجراء.",
      proposalNoDiff: "لا تتوفر فروقات نصية.",
      proposalRejectedNotice: "تم رفض هذا الاقتراح. لم يتغير شيء على GitHub.",
      toolAuthInvalid: "رفض GitHub رمزك. أعد ربط GitHub للمتابعة.",
      toolNotConnected: "GitHub غير مربوط. اربطه لاستخدام أدوات المستودع.",
      toolProposalLimit: "تم بلوغ حد الاقتراحات في هذا الرد. اعتمد الاقتراحات الحالية أو ارفضها أولًا.",
      bannerTitle: "موصل GitHub",
      bannerAction: "ربط GitHub",
      oauthConnectButton: "الربط السريع عبر GitHub",
      oauthRedirecting: "جارٍ التحويل إلى GitHub…",
      oauthHint: "الخيار الموصى به. وافق على الوصول في GitHub وستعود إلى هنا مباشرة.",
      manualToggle: "أو الربط يدوياً عبر Token",
      oauthConnected: "تم ربط GitHub بنجاح.",
      oauthErrorTitle: "تعذّر ربط GitHub",
      oauthErrorDenied: "لم يتم منح الوصول في GitHub. يمكنك المحاولة مرة أخرى في أي وقت.",
      oauthErrorState: "انتهت صلاحية جلسة تسجيل الدخول إلى GitHub أو أنها غير صالحة. يُرجى المحاولة مرة أخرى.",
      oauthErrorScope: "لم يمنح GitHub صلاحية الوصول إلى المستودعات. وافق على الأذونات المطلوبة ثم حاول مرة أخرى.",
      oauthErrorUnavailable: "الربط السريع غير متاح حالياً. يمكنك الربط باستخدام Token بدلاً من ذلك.",
      oauthErrorGeneric: "تعذّر ربط GitHub. يُرجى المحاولة مرة أخرى.",
    },
    telegram: {
      title: "الرد التلقائي في تيليغرام",
      description: "عندما تكون غير متاح، يرد المساعد من حسابك على رسائل تيليغرام الخاصة.",
      loading: "جارٍ تحميل إعدادات تيليغرام…",
      unavailable: "الرد التلقائي في تيليغرام غير متاح على هذا الخادم بعد.",
      loadError: "تعذّر تحميل إعدادات تيليغرام.",
      retry: "إعادة المحاولة",
      proRequired: "الرد التلقائي في تيليغرام متاح لمشتركي ChatPhoton Pro.",
      upgrade: "عرض باقة Pro",
      linkHint: "اربط حسابك في تيليغرام أولًا. يعمل الرابط مرة واحدة وتنتهي صلاحيته بعد 10 دقائق.",
      linkButton: "إنشاء رابط",
      openTelegram: "فتح تيليغرام",
      linkOpened: "في تيليغرام، اضغط «بدء» ثم «تأكيد»، ثم عُد إلى هنا.",
      refresh: "التحقق من الحالة",
      linkedAs: "مرتبط بحساب {name}",
      connectTitle: "ربط البوت داخل تيليغرام",
      connectStep1: "افتح تيليغرام ← الإعدادات ← تيليغرام للأعمال ← روبوتات الدردشة.",
      connectStep2: "أضف @{bot} واختر المحادثات الخاصة التي يمكنه الوصول إليها.",
      connectStep3: "اسمح له بالرد على الرسائل.",
      connectWaiting: "بانتظار ربط البوت.",
      cannotReply: "البوت مرتبط لكنه غير مسموح له بالرد. فعّل إذن الرد من تيليغرام ← الإعدادات ← تيليغرام للأعمال ← روبوتات الدردشة.",
      connected: "البوت مرتبط",
      enabledLabel: "الرد تلقائيًا",
      enabledHint: "تُرسل الردود دون طلب موافقتك أولًا.",
      toneLabel: "أسلوب الرد",
      toneFriendly: "ودود",
      toneProfessional: "رسمي",
      toneBrief: "مختصر",
      instructionsLabel: "ما الذي يجب أن يعرفه المساعد؟",
      instructionsHint: "قد يشارك المساعد ما تكتبه هنا مع من يراسلك.",
      instructionsPlaceholder: "مثال: أبيع حقائب يدوية الصنع. يستغرق التوصيل 3 أيام. أكون متاحًا بعد الساعة 5 مساءً.",
      noticeLabel: "إظهار ملاحظة «رد تلقائي»",
      noticeHint: "تضيف سطرًا قصيرًا أسفل كل رد تلقائي.",
      save: "حفظ",
      saving: "جارٍ الحفظ…",
      saved: "تم حفظ إعدادات تيليغرام.",
      actionError: "حدث خطأ ما. يرجى المحاولة مرة أخرى.",
      rulesHint: "يستهلك كل رد رسالة سريعة واحدة من حصتك، بحد أقصى {perChat} لكل محادثة و{perAccount} إجمالًا كل 24 ساعة. يتوقف المساعد في المحادثة {pause} دقيقة بعد أن تكتب فيها. تُحفظ الرسائل التي يقرؤها {days} أيام.",
      disconnect: "فصل تيليغرام",
      disconnectHint: "يوقف الردود التلقائية ويحذف الرسائل المحفوظة.",
      disconnected: "تم فصل تيليغرام.",
      bot: {
        startHint: "مرحبًا! لربط حساب تيليغرام هذا، افتح ChatPhoton AI ← الإعدادات ← تيليغرام وأنشئ رابطًا.",
        confirmPrompt: "هل تريد ربط حساب تيليغرام هذا بحساب ChatPhoton ‏{account}؟\n\nسيتحكم ذلك الحساب في الردود التلقائية المرسلة من حسابك في تيليغرام. إذا لم تطلب ذلك، فتجاهل هذه الرسالة.",
        confirmButton: "تأكيد",
        linked: "تم الربط. عُد إلى ChatPhoton AI ← الإعدادات ← تيليغرام لإكمال الإعداد.",
        linkExpired: "انتهت صلاحية هذا الرابط أو سبق استخدامه. أنشئ رابطًا جديدًا من ChatPhoton AI ← الإعدادات ← تيليغرام.",
        alreadyLinked: "حساب تيليغرام هذا مرتبط بحساب ChatPhoton آخر. افصله من هناك أولًا.",
        notice: "— رد تلقائي",
      },
    },
  },
};
