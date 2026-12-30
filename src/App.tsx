import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { AmbientBackground } from './components/AmbientBackground';
import { Icon, type IconName } from './components/Icon';
import { LegalDialog, type LegalDocKind } from './components/LegalDialog';
import {
  Button,
  ErrorBoundary,
  Field,
  Input,
  ToastBanner,
  ToastProvider,
  ToastViewport,
  TooltipProvider,
} from './components/ui';
import { triggerThemeRipple } from './lib/themeTransition';
import { auth, githubProvider, googleProvider, testConnection } from './lib/firebase';
import { redactSecrets } from '../shared/secretRedaction';
import {
  getAiModelOption,
  isValidAiProviderId,
  redactUserApiKey,
  sanitizeCustomModelId,
  type AiKeyVerificationState,
  type AiKeyVerificationStatus,
  type AiProviderId,
  type DiscoveredAiModel,
} from '../shared/aiModels';
import { sanitizeInlineUntrustedText, wrapUntrustedDataBlock } from '../shared/untrustedPrompt';
import {
  createEmptyGuestWorkspace,
  loadGuestWorkspace,
  makeGuestId,
  saveGuestWorkspace,
  type GuestWorkspace,
} from './lib/guestStore';
import { SAMPLE_PROJECT_FILES } from './lib/sampleData';
import {
  addBibleRule,
  createDesignBibleWithRules,
  createImprovement,
  createProject,
  deleteDesignBible,
  deleteProject,
  getOrCreateUserPreferences,
  listAiUsageLogs,
  listAudits,
  listBibleRules,
  listDesignBibles,
  listFindings,
  listImprovements,
  listProjectFiles,
  listProjects,
  recordAiUsageLog,
  replaceProjectFiles,
  saveAuditRun,
  updateBibleRule,
  updateFindingStatus,
  updateImprovementStatus,
  updateProjectMeta,
  updateUserPreferences,
} from './lib/store';
import type {
  AiUsageLogRecord,
  ApprovalStatus,
  AppView,
  AuditRecord,
  DesignBibleRecord,
  DesignRuleRecord,
  FindingRecord,
  FrameworkType,
  ImprovementRecord,
  ProjectFileRecord,
  ProjectRecord,
  RuleClassification,
  RuleSeverity,
  ServerHealth,
  SourceType,
  UserPreference,
  VerificationStatus,
} from './lib/types';
import { DesignBiblesView } from './views/DesignBiblesView';
import { ProjectDetailView } from './views/ProjectDetailView';
import { ProjectsView } from './views/ProjectsView';
import { SettingsView } from './views/SettingsView';

const canAccessCloud = (u: User): boolean =>
  u.emailVerified || u.providerData.some((p) => p.providerId === 'github.com');

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: IconName }> = [
  { id: 'projects', label: 'Projects', icon: 'folders' },
  { id: 'standards', label: 'Design rules', icon: 'book-2' },
  { id: 'settings', label: 'Settings', icon: 'adjustments' },
];

function classifyClientAiError(message: string): AiKeyVerificationStatus {
  const lower = message.toLowerCase();
  if (
    lower.includes('insufficient_quota') ||
    lower.includes('insufficient quota') ||
    lower.includes('out of credits') ||
    lower.includes('credit balance') ||
    lower.includes('payment required') ||
    lower.includes('402') ||
    lower.includes('billing')
  ) {
    return 'quota_exhausted';
  }
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('invalid api key') ||
    lower.includes('invalid x-api-key') ||
    lower.includes('incorrect api key') ||
    lower.includes('unauthorized') ||
    lower.includes('authentication') ||
    lower.includes('api_key_invalid') ||
    lower.includes('no auth credentials')
  ) {
    return 'invalid_key';
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'rate_limited';
  }
  if (
    lower.includes('model_not_found') ||
    lower.includes('model not found') ||
    lower.includes('does not exist') ||
    lower.includes('unknown model') ||
    lower.includes('not a valid model')
  ) {
    return 'model_not_found';
  }
  return 'provider_error';
}

function GoogleBrandLogo() {
  return (
    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white">
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
        />
      </svg>
    </span>
  );
}

function EmailEnvelopeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

function DesignUnicornEmblem() {
  return (
    <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--accent)] text-white">
      <svg
        viewBox="0 0 24 24"
        width="22"
        height="22"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 17 17 5l2 2L7 19H5z" />
        <path d="M14 8 16 10" />
        <path d="M5 7h4M7 5v4" />
      </svg>
    </span>
  );
}

function AppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isGuest, setIsGuest] = useState<boolean>(() => {
    if (typeof window !== 'undefined') return window.localStorage.getItem('du-guest-mode') === '1';
    return false;
  });
  const guestWsRef = useRef<GuestWorkspace>(createEmptyGuestWorkspace());
  const [authBusyMethod, setAuthBusyMethod] = useState<'google' | 'github' | 'email' | 'reset' | null>(null);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [emailFormOpen, setEmailFormOpen] = useState(false);
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [verifyBusyAction, setVerifyBusyAction] = useState<'refresh' | 'resend' | null>(null);
  const [legalDoc, setLegalDoc] = useState<LegalDocKind>(null);
  const [lastAuthMethod, setLastAuthMethod] = useState<string>(() => {
    if (typeof window !== 'undefined') return window.localStorage.getItem('du-last-auth-method') || '';
    return '';
  });

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined' && window.localStorage.getItem('du-theme') === 'dark') {
      return 'dark';
    }
    return 'light';
  });

  const [view, setView] = useState<AppView>('projects');
  const [settingsResetSignal, setSettingsResetSignal] = useState(0);
  const [mobileFullscreen, setMobileFullscreen] = useState(false);
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [preferences, setPreferences] = useState<UserPreference | null>(null);

  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [bibles, setBibles] = useState<DesignBibleRecord[]>([]);
  const [aiLogs, setAiLogs] = useState<AiUsageLogRecord[]>([]);
  const [recentAudits, setRecentAudits] = useState<Array<{ audit: AuditRecord; projectName: string }>>([]);

  // Project create dialog trigger
  const [createProjectOpen, setCreateProjectOpen] = useState(false);

  // Active project workspace state
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [projectFiles, setProjectFiles] = useState<ProjectFileRecord[]>([]);
  const [projectAudits, setProjectAudits] = useState<AuditRecord[]>([]);
  const [selectedAuditId, setSelectedAuditId] = useState<string | null>(null);
  const [auditFindings, setAuditFindings] = useState<FindingRecord[]>([]);
  const [projectImprovements, setProjectImprovements] = useState<ImprovementRecord[]>([]);
  const [projectDetailsLoading, setProjectDetailsLoading] = useState(false);

  // Active Design Bible state
  const [selectedBibleId, setSelectedBibleId] = useState<string | null>(null);
  const [bibleRules, setBibleRules] = useState<DesignRuleRecord[]>([]);
  const [bibleRulesLoading, setBibleRulesLoading] = useState(false);
  const [projectAssignedRules, setProjectAssignedRules] = useState<DesignRuleRecord[]>([]);
  const ensuringOfficialBibleRef = useRef<Promise<string | null> | null>(null);

  // Selected AI model (non-secret preference) + per-tab API keys (memory ONLY, never stored anywhere)
  const [selectedAiProvider, setSelectedAiProvider] = useState<AiProviderId>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('du-ai-provider');
      if (isValidAiProviderId(saved)) return saved;
    }
    return 'gemini';
  });
  const [sessionApiKeys, setSessionApiKeys] = useState<Partial<Record<AiProviderId, string>>>({});
  const [selectedModels, setSelectedModels] = useState<Partial<Record<AiProviderId, string>>>({});
  const [availableModelsByProvider, setAvailableModelsByProvider] = useState<
    Partial<Record<AiProviderId, DiscoveredAiModel[]>>
  >({});
  const [modelsLoadingByProvider, setModelsLoadingByProvider] = useState<
    Partial<Record<AiProviderId, boolean>>
  >({});
  const [modelsErrorByProvider, setModelsErrorByProvider] = useState<
    Partial<Record<AiProviderId, string>>
  >({});
  const [aiKeyStatuses, setAiKeyStatuses] = useState<Partial<Record<AiProviderId, AiKeyVerificationState>>>({});
  const [aiLastError, setAiLastError] = useState('');

  // Toast
  const [toast, setToast] = useState<{ open: boolean; title: string; tone: 'neutral' | 'success' | 'error' }>({
    open: false,
    title: '',
    tone: 'neutral',
  });

  const notify = useCallback((title: string, tone: 'neutral' | 'success' | 'error' = 'neutral') => {
    setToast({ open: true, title, tone });
  }, []);

  // Apply theme class to <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    window.localStorage.setItem('du-theme', theme);
  }, [theme]);

  // Persist non-secret AI model choice only (API keys are NEVER written to any storage)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('du-ai-provider', selectedAiProvider);
    }
  }, [selectedAiProvider]);

  const handleSetSessionApiKey = useCallback((provider: AiProviderId, apiKey: string) => {
    const trimmed = apiKey.trim();
    setSessionApiKeys((prev) => ({ ...prev, [provider]: trimmed }));
    setAiKeyStatuses((prev) => ({
      ...prev,
      [provider]: trimmed
        ? { status: 'untested', message: 'Saved in this tab. Click Save & test to verify.' }
        : { status: 'not-set', message: '' },
    }));
    setAiLastError('');
  }, []);

  const handleRemoveSessionApiKey = useCallback((provider: AiProviderId) => {
    setSessionApiKeys((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setAiKeyStatuses((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setAvailableModelsByProvider((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setModelsErrorByProvider((prev) => {
      const next = { ...prev };
      delete next[provider];
      return next;
    });
    setAiLastError('');
  }, []);

  const handleChangeProviderModel = useCallback((provider: AiProviderId, modelId: string) => {
    setSelectedModels((prev) => ({ ...prev, [provider]: modelId }));
  }, []);

  // Boot health check + Firestore connectivity check
  useEffect(() => {
    void testConnection();
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: ServerHealth) => setHealth(d))
      .catch(() => setHealth(null));
  }, []);

  // Auth listener with error callback + fail-safe timeout so Login never stays stuck blank
  useEffect(() => {
    let settled = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setAuthReady(true);
      }
    }, 1800);

    const unsub = onAuthStateChanged(
      auth,
      (nextUser) => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setUser(nextUser);
        setAuthReady(true);
      },
      () => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setUser(null);
        setAuthReady(true);
      },
    );
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, []);

  // Clear phone fullscreen overlay flag when leaving project detail
  useEffect(() => {
    if (view !== 'project-detail') setMobileFullscreen(false);
  }, [view]);

  const persistGuest = useCallback((next: GuestWorkspace) => {
    guestWsRef.current = next;
    saveGuestWorkspace(next);
  }, []);

  const syncGuestSummaryState = useCallback((ws: GuestWorkspace) => {
    setPreferences(ws.preferences);
    setProjects(ws.projects);
    setBibles(ws.bibles);
    setAiLogs(ws.aiLogs);
    const auditsCollected: Array<{ audit: AuditRecord; projectName: string }> = [];
    for (const p of ws.projects) {
      (ws.auditsByProject[p.id] || []).slice(0, 3).forEach((audit) => auditsCollected.push({ audit, projectName: p.name }));
    }
    setRecentAudits(auditsCollected);
  }, []);

  const loadWorkspace = useCallback(async (uid: string, authUser: User) => {
    setWorkspaceLoading(true);
    try {
      const [prefs, projList, bibleList, logList] = await Promise.all([
        getOrCreateUserPreferences({
          uid,
          displayName: authUser.displayName,
          email: authUser.email,
        }),
        listProjects(uid),
        listDesignBibles(uid),
        listAiUsageLogs(uid),
      ]);
      setPreferences(prefs);
      if (prefs.theme === 'dark' || prefs.theme === 'light') {
        setTheme(prefs.theme);
      }
      setProjects(projList);
      setBibles(bibleList);
      setAiLogs(logList);

      const slice = projList.slice(0, 8);
      const auditsCollected: Array<{ audit: AuditRecord; projectName: string }> = [];
      await Promise.all(
        slice.map(async (p) => {
          const pAudits = await listAudits(uid, p.id);
          pAudits.slice(0, 3).forEach((audit) => auditsCollected.push({ audit, projectName: p.name }));
        }),
      );
      auditsCollected.sort((a, b) => (b.audit.createdAt?.toMillis?.() || 0) - (a.audit.createdAt?.toMillis?.() || 0));
      setRecentAudits(auditsCollected);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load workspace.', 'error');
    } finally {
      setWorkspaceLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (!authReady) return;
    if (user && canAccessCloud(user)) {
      setIsGuest(false);
      window.localStorage.removeItem('du-guest-mode');
      void loadWorkspace(user.uid, user);
    } else if (!user && isGuest) {
      const ws = loadGuestWorkspace();
      guestWsRef.current = ws;
      syncGuestSummaryState(ws);
    }
  }, [authReady, user, isGuest, loadWorkspace, syncGuestSummaryState]);

  const loadAssignedRulesForBibleIds = useCallback(
    async (bibleIds: string[]): Promise<DesignRuleRecord[]> => {
      if (bibleIds.length === 0) return [];
      const collected: DesignRuleRecord[] = [];
      for (const bid of bibleIds) {
        if (isGuest && !user) {
          collected.push(...(guestWsRef.current.rulesByBible[bid] || []));
        } else if (user) {
          const list = await listBibleRules(user.uid, bid);
          collected.push(...list);
        }
      }
      return collected;
    },
    [user, isGuest],
  );

  const openProject = useCallback(
    async (projectId: string) => {
      if (isGuest && !user) {
        const ws = guestWsRef.current;
        const proj = ws.projects.find((p) => p.id === projectId);
        setSelectedProjectId(projectId);
        setView('project-detail');
        setProjectFiles(ws.filesByProject[projectId] || []);
        setProjectAssignedRules(
          proj
            ? proj.assignedBibleIds.flatMap((bid) => ws.rulesByBible[bid] || [])
            : [],
        );
        const aList = ws.auditsByProject[projectId] || [];
        setProjectAudits(aList);
        setProjectImprovements(ws.improvementsByProject[projectId] || []);
        if (aList.length > 0) {
          setSelectedAuditId(aList[0].id);
          setAuditFindings(ws.findingsByAudit[aList[0].id] || []);
        } else {
          setSelectedAuditId(null);
          setAuditFindings([]);
        }
        return;
      }
      if (!user) return;
      setSelectedProjectId(projectId);
      setView('project-detail');
      setProjectDetailsLoading(true);
      try {
        const proj = projects.find((p) => p.id === projectId);
        const [fList, aList, iList, assignedList] = await Promise.all([
          listProjectFiles(user.uid, projectId),
          listAudits(user.uid, projectId),
          listImprovements(user.uid, projectId),
          proj ? loadAssignedRulesForBibleIds(proj.assignedBibleIds) : Promise.resolve([]),
        ]);
        setProjectFiles(fList);
        setProjectAudits(aList);
        setProjectImprovements(iList);
        setProjectAssignedRules(assignedList);
        if (aList.length > 0) {
          setSelectedAuditId(aList[0].id);
          const fnds = await listFindings(user.uid, projectId, aList[0].id);
          setAuditFindings(fnds);
        } else {
          setSelectedAuditId(null);
          setAuditFindings([]);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to load project details.', 'error');
      } finally {
        setProjectDetailsLoading(false);
      }
    },
    [user, isGuest, projects, loadAssignedRulesForBibleIds, notify],
  );

  const openBible = useCallback(
    async (bibleId: string | null) => {
      setSelectedBibleId(bibleId);
      if (!bibleId) {
        setBibleRules([]);
        return;
      }
      if (isGuest && !user) {
        setBibleRules(guestWsRef.current.rulesByBible[bibleId] || []);
        return;
      }
      if (!user) {
        setBibleRules([]);
        return;
      }
      setBibleRulesLoading(true);
      try {
        const list = await listBibleRules(user.uid, bibleId);
        setBibleRules(list);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to load rules.', 'error');
      } finally {
        setBibleRulesLoading(false);
      }
    },
    [user, isGuest, notify],
  );

  const rememberAuthMethod = (method: string) => {
    window.localStorage.setItem('du-last-auth-method', method);
    setLastAuthMethod(method);
  };

  const formatPopupAuthError = (err: unknown, providerLabel: string): string => {
    const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/popup-blocked') {
      return `Pop-up was blocked by your browser. Allow pop-ups for this site or sign in with email.`;
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      return `${providerLabel} sign-in was closed before finishing.`;
    }
    if (code === 'auth/unauthorized-domain') {
      return `This domain is not yet authorized in Firebase Authentication for ${providerLabel} sign-in. You can still use Continue as guest.`;
    }
    if (code === 'auth/network-request-failed') {
      return `Network error during ${providerLabel} sign-in. Check your connection and try again.`;
    }
    if (code === 'auth/operation-not-allowed') {
      return `${providerLabel} sign-in is disabled in Firebase Console.`;
    }
    if (code === 'auth/account-exists-with-different-credential') {
      return 'An account with this email already exists. Sign in with Google or email instead.';
    }
    return err instanceof Error ? err.message : `${providerLabel} sign-in was canceled or blocked.`;
  };

  const handleSignIn = async () => {
    if (authBusyMethod) return;
    setAuthError('');
    setAuthNotice('');
    setAuthBusyMethod('google');
    try {
      await signInWithPopup(auth, googleProvider);
      setIsGuest(false);
      window.localStorage.removeItem('du-guest-mode');
      rememberAuthMethod('google');
    } catch (err) {
      setAuthError(formatPopupAuthError(err, 'Google'));
    } finally {
      setAuthBusyMethod(null);
    }
  };

  const handleGitHubSignIn = async () => {
    if (authBusyMethod) return;
    setAuthError('');
    setAuthNotice('');
    setAuthBusyMethod('github');
    try {
      await signInWithPopup(auth, githubProvider);
      setIsGuest(false);
      window.localStorage.removeItem('du-guest-mode');
      rememberAuthMethod('github');
    } catch (err) {
      setAuthError(formatPopupAuthError(err, 'GitHub'));
    } finally {
      setAuthBusyMethod(null);
    }
  };

  const formatEmailAuthError = (err: unknown): string => {
    const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/operation-not-allowed') {
      return 'Email/password sign-in is disabled in Firebase Authentication. Enable it in the Firebase Console.';
    }
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Incorrect email or password.';
    }
    if (code === 'auth/email-already-in-use') {
      return 'An account with that email already exists. Switch to Sign in.';
    }
    if (code === 'auth/weak-password') {
      return 'Password must be at least 6 characters.';
    }
    if (code === 'auth/invalid-email') {
      return 'Enter a valid email address.';
    }
    return err instanceof Error ? err.message : 'Email authentication failed.';
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusyMethod) return;
    const email = emailInput.trim();
    if (!email || !passwordInput) {
      setAuthError('Enter both email and password.');
      return;
    }
    setAuthError('');
    setAuthNotice('');
    setAuthBusyMethod('email');
    try {
      if (emailMode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, email, passwordInput);
        await sendEmailVerification(cred.user);
        setAuthNotice('Verification email sent. Check your inbox, then click refresh.');
      } else {
        await signInWithEmailAndPassword(auth, email, passwordInput);
      }
      setIsGuest(false);
      window.localStorage.removeItem('du-guest-mode');
      rememberAuthMethod('email');
      setPasswordInput('');
    } catch (err) {
      setAuthError(formatEmailAuthError(err));
    } finally {
      setAuthBusyMethod(null);
    }
  };

  const handlePasswordReset = async () => {
    if (authBusyMethod) return;
    const email = emailInput.trim();
    if (!email) {
      setAuthError('Enter your email address first to reset your password.');
      return;
    }
    setAuthError('');
    setAuthNotice('');
    setAuthBusyMethod('reset');
    try {
      await sendPasswordResetEmail(auth, email);
      setAuthNotice('Password reset link sent to your email.');
    } catch (err) {
      setAuthError(formatEmailAuthError(err));
    } finally {
      setAuthBusyMethod(null);
    }
  };

  const handleContinueAsGuest = () => {
    setAuthError('');
    setAuthNotice('');
    const ws = loadGuestWorkspace();
    guestWsRef.current = ws;
    syncGuestSummaryState(ws);
    window.localStorage.setItem('du-guest-mode', '1');
    rememberAuthMethod('guest');
    setIsGuest(true);
    setView('projects');
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser || verifyBusyAction) return;
    setVerifyBusyAction('resend');
    setAuthError('');
    setAuthNotice('');
    try {
      await sendEmailVerification(auth.currentUser);
      setAuthNotice('Verification email sent.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setVerifyBusyAction(null);
    }
  };

  const handleRefreshVerification = async () => {
    if (!auth.currentUser || verifyBusyAction) return;
    setVerifyBusyAction('refresh');
    setAuthError('');
    try {
      await auth.currentUser.reload();
      if (auth.currentUser.emailVerified) {
        setUser(auth.currentUser);
        void loadWorkspace(auth.currentUser.uid, auth.currentUser);
      } else {
        setAuthNotice('Still unverified. Click the link in your email, then try again.');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not refresh verification status.');
    } finally {
      setVerifyBusyAction(null);
    }
  };

  const resetWorkspaceState = () => {
    setSelectedProjectId(null);
    setSelectedBibleId(null);
    setProjects([]);
    setBibles([]);
    setAiLogs([]);
    setRecentAudits([]);
    setProjectFiles([]);
    setProjectAudits([]);
    setSelectedAuditId(null);
    setAuditFindings([]);
    setProjectImprovements([]);
    setBibleRules([]);
    setProjectAssignedRules([]);
    setSessionApiKeys({});
    setSelectedModels({});
    setAvailableModelsByProvider({});
    setModelsLoadingByProvider({});
    setModelsErrorByProvider({});
    setAiKeyStatuses({});
    setAiLastError('');
    setPreferences(null);
    setView('projects');
  };

  const handleExitGuestOrSignOut = async () => {
    try {
      if (isGuest && !user) {
        window.localStorage.removeItem('du-guest-mode');
        setIsGuest(false);
        resetWorkspaceState();
        return;
      }
      await signOut(auth);
      resetWorkspaceState();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not sign out.', 'error');
    }
  };

  const handleToggleTheme = async (event?: React.MouseEvent<HTMLElement>) => {
    const next: 'light' | 'dark' = theme === 'light' ? 'dark' : 'light';
    triggerThemeRipple(next, () => setTheme(next), event);
    if (isGuest && !user) {
      const ws = { ...guestWsRef.current, preferences: { ...guestWsRef.current.preferences, theme: next } };
      persistGuest(ws);
      setPreferences(ws.preferences);
      return;
    }
    if (user && preferences) {
      setPreferences({ ...preferences, theme: next });
      try {
        await updateUserPreferences(user.uid, { theme: next });
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Could not save theme preference.', 'error');
      }
    }
  };

  const handleCreateProject = async (data: {
    name: string;
    description: string;
    intendedDirection: string;
    framework: FrameworkType;
    assignedBibleIds: string[];
    loadSample: boolean;
  }) => {
    if (isGuest && !user) {
      const id = makeGuestId('prj');
      const files: ProjectFileRecord[] = data.loadSample
        ? SAMPLE_PROJECT_FILES.map((f) => ({ id: makeGuestId('fil'), ownerId: 'guest', projectId: id, ...f }))
        : [];
      const proj: ProjectRecord = {
        id,
        ownerId: 'guest',
        name: data.name.trim(),
        description: data.description.trim(),
        intendedDirection: data.intendedDirection.trim(),
        framework: data.framework,
        status: 'active',
        sourceType: data.loadSample ? 'sample' : 'none',
        fileCount: files.length,
        totalBytes: files.reduce((s, f) => s + f.size, 0),
        assignedBibleIds: data.assignedBibleIds,
        openFindingsCount: 0,
        highPriorityCount: 0,
      };
      const ws = {
        ...guestWsRef.current,
        projects: [proj, ...guestWsRef.current.projects],
        filesByProject: { ...guestWsRef.current.filesByProject, [id]: files },
      };
      persistGuest(ws);
      syncGuestSummaryState(ws);
      notify('Project created.', 'success');
      await openProject(id);
      return;
    }
    if (!user) return;
    const id = await createProject(user.uid, data);
    if (data.loadSample) {
      await replaceProjectFiles(user.uid, id, 'sample', SAMPLE_PROJECT_FILES);
    }
    const updated = await listProjects(user.uid);
    setProjects(updated);
    const assigned = await loadAssignedRulesForBibleIds(data.assignedBibleIds);
    setProjectAssignedRules(assigned);
    notify('Project created.', 'success');
    await openProject(id);
  };

  const handleUpdateProject = async (
    project: ProjectRecord,
    data: {
      name: string;
      description: string;
      intendedDirection: string;
      framework: FrameworkType;
      assignedBibleIds: string[];
    },
  ) => {
    if (isGuest && !user) {
      const ws = {
        ...guestWsRef.current,
        projects: guestWsRef.current.projects.map((p) =>
          p.id === project.id
            ? {
                ...p,
                name: data.name.trim(),
                description: data.description.trim(),
                intendedDirection: data.intendedDirection.trim(),
                framework: data.framework,
                assignedBibleIds: data.assignedBibleIds,
              }
            : p,
        ),
      };
      persistGuest(ws);
      syncGuestSummaryState(ws);
      if (selectedProjectId === project.id) {
        setProjectAssignedRules(data.assignedBibleIds.flatMap((bid) => ws.rulesByBible[bid] || []));
      }
      notify('Project updated.', 'success');
      return;
    }
    if (!user) return;
    await updateProjectMeta(project.id, {
      name: data.name,
      description: data.description,
      intendedDirection: data.intendedDirection,
      framework: data.framework,
      status: project.status,
      assignedBibleIds: data.assignedBibleIds,
    });
    setProjects(await listProjects(user.uid));
    if (selectedProjectId === project.id) {
      setProjectAssignedRules(await loadAssignedRulesForBibleIds(data.assignedBibleIds));
    }
    notify('Project updated.', 'success');
  };

  const handleToggleArchive = async (project: ProjectRecord) => {
    const nextStatus: 'active' | 'archived' = project.status === 'active' ? 'archived' : 'active';
    if (isGuest && !user) {
      const ws = {
        ...guestWsRef.current,
        projects: guestWsRef.current.projects.map((p) => (p.id === project.id ? { ...p, status: nextStatus } : p)),
      };
      persistGuest(ws);
      syncGuestSummaryState(ws);
      notify(nextStatus === 'archived' ? 'Project archived.' : 'Project restored.', 'success');
      return;
    }
    if (!user) return;
    try {
      await updateProjectMeta(project.id, {
        name: project.name,
        description: project.description,
        intendedDirection: project.intendedDirection,
        framework: project.framework,
        status: nextStatus,
        assignedBibleIds: project.assignedBibleIds,
      });
      setProjects(await listProjects(user.uid));
      notify(nextStatus === 'archived' ? 'Project archived.' : 'Project restored.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update project.', 'error');
    }
  };

  const handleDeleteProject = async (project: ProjectRecord) => {
    if (isGuest && !user) {
      const nextFiles = { ...guestWsRef.current.filesByProject };
      const nextAudits = { ...guestWsRef.current.auditsByProject };
      const nextImps = { ...guestWsRef.current.improvementsByProject };
      const nextFindings = { ...guestWsRef.current.findingsByAudit };
      for (const a of nextAudits[project.id] || []) delete nextFindings[a.id];
      delete nextFiles[project.id];
      delete nextAudits[project.id];
      delete nextImps[project.id];
      const ws = {
        ...guestWsRef.current,
        projects: guestWsRef.current.projects.filter((p) => p.id !== project.id),
        filesByProject: nextFiles,
        auditsByProject: nextAudits,
        improvementsByProject: nextImps,
        findingsByAudit: nextFindings,
      };
      persistGuest(ws);
      syncGuestSummaryState(ws);
      if (selectedProjectId === project.id) {
        setSelectedProjectId(null);
        setView('projects');
      }
      notify('Project deleted.', 'success');
      return;
    }
    if (!user) return;
    try {
      await deleteProject(user.uid, project.id);
      const updated = await listProjects(user.uid);
      setProjects(updated);
      if (selectedProjectId === project.id) {
        setSelectedProjectId(null);
        setView('projects');
      }
      notify('Project deleted.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete project.', 'error');
    }
  };

  const handleCreateBible = async (payload: {
    name: string;
    description: string;
    sourceType: 'text' | 'markdown' | 'json' | 'file';
    sourceName: string;
    rawText: string;
  }) => {
    if (!user && !isGuest) return;
    const safeRawText = redactSecrets(payload.rawText);
    const res = await fetch('/api/bible/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: safeRawText, sourceType: payload.sourceType }),
    });
    const parsed = await res.json();
    if (!res.ok) throw new Error(parsed.error || 'Could not parse Design Bible.');
    if (isGuest && !user) {
      const id = makeGuestId('bbl');
      const bible: DesignBibleRecord = {
        id,
        ownerId: 'guest',
        name: payload.name,
        description: payload.description,
        sourceType: payload.sourceType,
        sourceName: payload.sourceName,
        rawText: safeRawText,
        ruleCount: parsed.ruleCount,
        conflictCount: parsed.conflictCount,
      };
      const rules: DesignRuleRecord[] = (parsed.rules as Array<Record<string, unknown>>).map((r) => ({
        id: makeGuestId('rul'),
        ownerId: 'guest',
        bibleId: id,
        ruleKey: String(r.ruleKey || ''),
        category: String(r.category || ''),
        title: String(r.title || ''),
        description: redactSecrets(String(r.description || '')),
        originalWording: redactSecrets(String(r.originalWording || '')),
        sourceReference: String(r.sourceReference || ''),
        classification: (r.classification as RuleClassification) || 'DEFAULT',
        severity: (r.severity as RuleSeverity) || 'medium',
        checkType: (r.checkType as 'deterministic' | 'visual' | 'subjective') || 'subjective',
        automatedCheckId: String(r.automatedCheckId || ''),
        conflictNote: String(r.conflictNote || ''),
        status: 'active',
      }));
      const ws = {
        ...guestWsRef.current,
        bibles: [bible, ...guestWsRef.current.bibles],
        rulesByBible: { ...guestWsRef.current.rulesByBible, [id]: rules },
      };
      persistGuest(ws);
      syncGuestSummaryState(ws);
      notify(`Extracted ${parsed.ruleCount} rules (${parsed.conflictCount} conflicts).`, 'success');
      await openBible(id);
      return;
    }
    const id = await createDesignBibleWithRules(user!.uid, {
      ...payload,
      rawText: safeRawText,
      rules: parsed.rules,
    });
    setBibles(await listDesignBibles(user!.uid));
    notify(`Extracted ${parsed.ruleCount} rules (${parsed.conflictCount} conflicts).`, 'success');
    await openBible(id);
  };

  const OFFICIAL_BIBLE_SOURCE_NAME = 'designunicorn-official-bible.md';
  const defaultOfficialBibleId =
    bibles.find((b) => b.sourceName === OFFICIAL_BIBLE_SOURCE_NAME)?.id || null;

  const ensureOfficialBible = useCallback(async (): Promise<string | null> => {
    if (!user && !isGuest) return null;
    const existingList = isGuest && !user ? guestWsRef.current.bibles : bibles;
    const existing = existingList.find((b) => b.sourceName === OFFICIAL_BIBLE_SOURCE_NAME);
    if (existing) return existing.id;
    if (ensuringOfficialBibleRef.current) return ensuringOfficialBibleRef.current;

    const promise = (async () => {
      try {
        const officialRes = await fetch('/api/bible/official');
        const officialData = (await officialRes.json()) as {
          title: string;
          sourceName: string;
          rawText: string;
        };
        if (!officialRes.ok || !officialData?.rawText) return null;
        const safeRawText = redactSecrets(officialData.rawText);
        const parseRes = await fetch('/api/bible/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawText: safeRawText, sourceType: 'markdown' }),
        });
        const parsed = await parseRes.json();
        if (!parseRes.ok || !Array.isArray(parsed.rules)) return null;

        if (isGuest && !user) {
          const id = makeGuestId('bbl');
          const bible: DesignBibleRecord = {
            id,
            ownerId: 'guest',
            name: officialData.title,
            description: 'Official DesignUnicorn UI/UX reference (single source).',
            sourceType: 'markdown',
            sourceName: officialData.sourceName,
            rawText: safeRawText,
            ruleCount: parsed.ruleCount,
            conflictCount: parsed.conflictCount,
          };
          const rules: DesignRuleRecord[] = (parsed.rules as Array<Record<string, unknown>>).map((r) => ({
            id: makeGuestId('rul'),
            ownerId: 'guest',
            bibleId: id,
            ruleKey: String(r.ruleKey || ''),
            category: String(r.category || ''),
            title: String(r.title || ''),
            description: redactSecrets(String(r.description || '')),
            originalWording: redactSecrets(String(r.originalWording || '')),
            sourceReference: String(r.sourceReference || ''),
            classification: (r.classification as RuleClassification) || 'DEFAULT',
            severity: (r.severity as RuleSeverity) || 'medium',
            checkType: (r.checkType as 'deterministic' | 'visual' | 'subjective') || 'subjective',
            automatedCheckId: String(r.automatedCheckId || ''),
            conflictNote: String(r.conflictNote || ''),
            status: 'active',
          }));
          const ws = {
            ...guestWsRef.current,
            bibles: [bible, ...guestWsRef.current.bibles],
            rulesByBible: { ...guestWsRef.current.rulesByBible, [id]: rules },
          };
          persistGuest(ws);
          syncGuestSummaryState(ws);
          return id;
        }

        const id = await createDesignBibleWithRules(user!.uid, {
          name: officialData.title,
          description: 'Official DesignUnicorn UI/UX reference (single source).',
          sourceType: 'markdown',
          sourceName: officialData.sourceName,
          rawText: safeRawText,
          rules: parsed.rules,
        });
        setBibles(await listDesignBibles(user!.uid));
        return id;
      } catch {
        return null;
      } finally {
        ensuringOfficialBibleRef.current = null;
      }
    })();

    ensuringOfficialBibleRef.current = promise;
    return promise;
  }, [user, isGuest, bibles, persistGuest, syncGuestSummaryState]);

  const handleDeleteBible = async (bibleId: string) => {
    if (isGuest && !user) {
      const nextRules = { ...guestWsRef.current.rulesByBible };
      delete nextRules[bibleId];
      const ws = {
        ...guestWsRef.current,
        bibles: guestWsRef.current.bibles.filter((b) => b.id !== bibleId),
        rulesByBible: nextRules,
      };
      persistGuest(ws);
      syncGuestSummaryState(ws);
      setSelectedBibleId(null);
      setBibleRules([]);
      notify('Rule set deleted.', 'success');
      return;
    }
    if (!user) return;
    try {
      await deleteDesignBible(user.uid, bibleId);
      setBibles(await listDesignBibles(user.uid));
      setSelectedBibleId(null);
      setBibleRules([]);
      notify('Rule set deleted.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete rule set.', 'error');
    }
  };

  const handleUpdateRule = async (
    bibleId: string,
    ruleId: string,
    updates: Partial<
      Pick<DesignRuleRecord, 'category' | 'title' | 'description' | 'classification' | 'severity' | 'checkType' | 'status'>
    >,
  ) => {
    if (isGuest && !user) {
      const list = (guestWsRef.current.rulesByBible[bibleId] || []).map((r) =>
        r.id === ruleId ? { ...r, ...updates } : r,
      );
      const ws = { ...guestWsRef.current, rulesByBible: { ...guestWsRef.current.rulesByBible, [bibleId]: list } };
      persistGuest(ws);
      setBibleRules(list);
      notify('Rule updated.', 'success');
      return;
    }
    if (!user) return;
    try {
      await updateBibleRule(bibleId, ruleId, updates);
      setBibleRules(await listBibleRules(user.uid, bibleId));
      notify('Rule updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update rule.', 'error');
      throw err;
    }
  };

  const handleAddRule = async (
    bibleId: string,
    rule: {
      title: string;
      category: string;
      description: string;
      originalWording: string;
      sourceReference: string;
      classification: RuleClassification;
      severity: RuleSeverity;
      checkType: 'deterministic' | 'visual' | 'subjective';
    },
  ) => {
    if (isGuest && !user) {
      const nextKey = `RULE-${String(bibleRules.length + 1).padStart(3, '0')}`;
      const added: DesignRuleRecord = {
        id: makeGuestId('rul'),
        ownerId: 'guest',
        bibleId,
        ruleKey: nextKey,
        ...rule,
        status: 'active',
      };
      const list = [...(guestWsRef.current.rulesByBible[bibleId] || []), added];
      const biblesNext = guestWsRef.current.bibles.map((b) => (b.id === bibleId ? { ...b, ruleCount: list.length } : b));
      const ws = {
        ...guestWsRef.current,
        bibles: biblesNext,
        rulesByBible: { ...guestWsRef.current.rulesByBible, [bibleId]: list },
      };
      persistGuest(ws);
      setBibleRules(list);
      setBibles(biblesNext);
      notify('Rule added.', 'success');
      return;
    }
    if (!user) return;
    const nextKey = `RULE-${String(bibleRules.length + 1).padStart(3, '0')}`;
    const conflictCount = bibleRules.filter((r) => Boolean(r.conflictNote)).length;
    await addBibleRule(user.uid, bibleId, { ruleKey: nextKey, ...rule }, bibleRules.length + 1, conflictCount);
    const [updatedRules, updatedBibles] = await Promise.all([
      listBibleRules(user.uid, bibleId),
      listDesignBibles(user.uid),
    ]);
    setBibleRules(updatedRules);
    setBibles(updatedBibles);
    notify('Rule added.', 'success');
  };

  const activeModelOption = getAiModelOption(selectedAiProvider);
  const activeTabApiKey = (sessionApiKeys[selectedAiProvider] || '').trim();
  const activeCustomModelId = sanitizeCustomModelId(selectedModels[selectedAiProvider]);
  const activeEffectiveModelId = activeCustomModelId || activeModelOption.modelId;
  const activeServerKeyConfigured = Boolean(
    health?.configuredProviders?.[selectedAiProvider] ??
      (selectedAiProvider === 'gemini' && health?.aiConfigured),
  );
  const activeAiConfigured = activeTabApiKey.length > 0 || activeServerKeyConfigured;
  const activeAiEnabled = preferences?.aiEnabled ?? true;
  const activeAiUnavailableReason = !activeAiEnabled
    ? 'Optional AI actions are turned off in Settings → AI models & keys.'
    : !activeAiConfigured
      ? `Add a ${activeModelOption.providerLabel} key in Settings → AI models & keys to use ${activeEffectiveModelId}.`
      : '';

  const buildAiHeaders = (overrideKey?: string): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const keyToSend = (overrideKey ?? activeTabApiKey).trim();
    if (keyToSend) {
      headers['X-Provider-Api-Key'] = keyToSend;
    }
    return headers;
  };

  const handleFetchProviderModels = useCallback(
    async (provider: AiProviderId, overrideKey?: string) => {
      const keyForList = (overrideKey ?? sessionApiKeys[provider] ?? '').trim();
      setModelsLoadingByProvider((prev) => ({ ...prev, [provider]: true }));
      setModelsErrorByProvider((prev) => ({ ...prev, [provider]: '' }));
      try {
        const res = await fetch('/api/ai/models', {
          method: 'POST',
          headers: buildAiHeaders(keyForList),
          body: JSON.stringify({ provider }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          models?: DiscoveredAiModel[];
          message?: string;
        };
        const safeMsg = redactUserApiKey(
          data.message || (res.ok ? 'Loaded available models.' : 'Could not load models.'),
          keyForList,
        );
        if (data.ok && Array.isArray(data.models)) {
          setAvailableModelsByProvider((prev) => ({ ...prev, [provider]: data.models }));
          setModelsErrorByProvider((prev) => ({ ...prev, [provider]: '' }));
          if (data.models.length > 0) {
            setSelectedModels((prev) => {
              const current = (prev[provider] || '').trim();
              if (current) return prev;
              const fallback = getAiModelOption(provider).modelId;
              const hasFallback = data.models!.some((m) => m.id === fallback);
              return { ...prev, [provider]: hasFallback ? fallback : data.models![0].id };
            });
          }
          notify(safeMsg, 'success');
        } else {
          setModelsErrorByProvider((prev) => ({ ...prev, [provider]: safeMsg }));
          notify(safeMsg, 'error');
        }
      } catch (err) {
        const safeMsg = redactUserApiKey(
          err instanceof Error ? err.message : 'Could not reach the server to load models.',
          keyForList,
        );
        setModelsErrorByProvider((prev) => ({ ...prev, [provider]: safeMsg }));
        notify(safeMsg, 'error');
      } finally {
        setModelsLoadingByProvider((prev) => ({ ...prev, [provider]: false }));
      }
    },
    [sessionApiKeys, notify],
  );

  const handleTestAiConnection = useCallback(
    async (provider: AiProviderId, overrideKey?: string, overrideModelId?: string) => {
      const keyForTest = (overrideKey ?? sessionApiKeys[provider] ?? '').trim();
      const modelForTest = sanitizeCustomModelId(overrideModelId ?? selectedModels[provider]);
      setAiKeyStatuses((prev) => ({
        ...prev,
        [provider]: { status: 'testing', message: 'Sending a quick test request...' },
      }));
      setAiLastError('');
      try {
        const res = await fetch('/api/ai/test', {
          method: 'POST',
          headers: buildAiHeaders(keyForTest),
          body: JSON.stringify({
            provider,
            ...(modelForTest ? { customModelId: modelForTest } : {}),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          status?: AiKeyVerificationStatus;
          message?: string;
          model?: string;
          usingServerKey?: boolean;
          error?: string;
        };
        const safeMsg = redactUserApiKey(
          data.message || data.error || (res.ok ? 'Key verified.' : 'Connection test failed.'),
          keyForTest,
        );
        const nextStatus: AiKeyVerificationStatus = data.ok
          ? 'verified'
          : data.status || classifyClientAiError(safeMsg);
        setAiKeyStatuses((prev) => ({
          ...prev,
          [provider]: {
            status: nextStatus,
            message: safeMsg,
            modelUsed: data.model,
            usingServerKey: data.usingServerKey,
            checkedAt: Date.now(),
          },
        }));
        if (data.ok) {
          setAiLastError('');
          notify(safeMsg, 'success');
          if (!availableModelsByProvider[provider]?.length) {
            void handleFetchProviderModels(provider, keyForTest);
          }
        } else {
          setAiLastError(safeMsg);
          notify(safeMsg, 'error');
        }
      } catch (err) {
        const safeMsg = redactUserApiKey(
          err instanceof Error ? err.message : 'Could not reach the server to test this key.',
          keyForTest,
        );
        setAiKeyStatuses((prev) => ({
          ...prev,
          [provider]: { status: 'provider_error', message: safeMsg, checkedAt: Date.now() },
        }));
        setAiLastError(safeMsg);
        notify(safeMsg, 'error');
      }
    },
    [sessionApiKeys, selectedModels, availableModelsByProvider, handleFetchProviderModels, notify],
  );

  const handleInterpretBible = async (bible: DesignBibleRecord): Promise<string> => {
    if (!user && !isGuest) return '';
    const res = await fetch('/api/ai/analyze', {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify({
        provider: selectedAiProvider,
        ...(activeCustomModelId ? { customModelId: activeCustomModelId } : {}),
        operation: 'interpret-bible',
        context: `Design rule set: ${sanitizeInlineUntrustedText(bible.name)}\n\n${wrapUntrustedDataBlock('uploaded_design_bible', bible.rawText.slice(0, 10000))}`,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const safeErr = redactUserApiKey(data.error || 'AI summary failed.', activeTabApiKey);
      const errStatus = classifyClientAiError(safeErr);
      setAiKeyStatuses((prev) => ({
        ...prev,
        [selectedAiProvider]: { status: errStatus, message: safeErr, checkedAt: Date.now() },
      }));
      setAiLastError(safeErr);
      throw new Error(safeErr);
    }
    setAiLastError('');
    setAiKeyStatuses((prev) => ({
      ...prev,
      [selectedAiProvider]: {
        status: 'verified',
        message: `Last request succeeded (${data.model}).`,
        modelUsed: data.model,
        checkedAt: Date.now(),
      },
    }));
    if (isGuest && !user) {
      const log: AiUsageLogRecord = {
        id: makeGuestId('log'),
        ownerId: 'guest',
        operation: 'interpret-bible',
        provider: data.provider,
        model: data.model,
        cached: data.cached,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        totalTokens: data.totalTokens,
        estimatedCostUsd: data.estimatedCostUsd,
        costEstimated: Boolean(data.costEstimated),
        contextFiles: [bible.sourceName || bible.name],
      };
      const ws = { ...guestWsRef.current, aiLogs: [log, ...guestWsRef.current.aiLogs] };
      persistGuest(ws);
      setAiLogs(ws.aiLogs);
      return data.content;
    }
    await recordAiUsageLog(user!.uid, {
      operation: 'interpret-bible',
      provider: data.provider,
      model: data.model,
      cached: data.cached,
      inputTokens: data.inputTokens,
      outputTokens: data.outputTokens,
      totalTokens: data.totalTokens,
      estimatedCostUsd: data.estimatedCostUsd,
      contextFiles: [bible.sourceName || bible.name],
    });
    setAiLogs(await listAiUsageLogs(user!.uid));
    return data.content;
  };

  const activeProject = projects.find((p) => p.id === selectedProjectId) || null;

  const handleIngestFiles = async (
    sourceType: SourceType,
    files: Array<{ path: string; language: string; size: number; lineCount: number; content: string }>,
    repoUrl?: string,
    onProgress?: (pct: number, stage: string) => void,
    signal?: AbortSignal,
  ) => {
    if (!activeProject || (!user && !isGuest)) return;
    if (signal?.aborted) {
      throw new DOMException('Upload cancelled.', 'AbortError');
    }
    if (isGuest && !user) {
      onProgress?.(65, 'Saving source files');
      if (signal?.aborted) {
        throw new DOMException('Upload cancelled.', 'AbortError');
      }
      const savedFiles: ProjectFileRecord[] = files.slice(0, 120).map((f) => ({
        id: makeGuestId('fil'),
        ownerId: 'guest',
        projectId: activeProject.id,
        ...f,
        content: redactSecrets(f.content),
      }));
      const totalBytes = savedFiles.reduce((sum, f) => sum + f.size, 0);
      const ws = {
        ...guestWsRef.current,
        filesByProject: { ...guestWsRef.current.filesByProject, [activeProject.id]: savedFiles },
        projects: guestWsRef.current.projects.map((p) =>
          p.id === activeProject.id
            ? { ...p, sourceType, repoUrl: repoUrl || '', fileCount: savedFiles.length, totalBytes }
            : p,
        ),
      };
      persistGuest(ws);
      setProjectFiles(savedFiles);
      setProjects(ws.projects);
      onProgress?.(100, 'Ready');
      return;
    }
    const savedFiles = await replaceProjectFiles(
      user!.uid,
      activeProject.id,
      sourceType,
      files,
      repoUrl,
      onProgress,
      signal,
    );
    const totalBytes = savedFiles.reduce((sum, f) => sum + f.size, 0);
    setProjectFiles(savedFiles);
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id
          ? {
              ...p,
              sourceType,
              repoUrl: repoUrl || '',
              fileCount: savedFiles.length,
              totalBytes,
            }
          : p,
      ),
    );
  };

  const handleAssignBibles = async (bibleIds: string[]) => {
    if (!activeProject || (!user && !isGuest)) return;
    if (isGuest && !user) {
      const ws = {
        ...guestWsRef.current,
        projects: guestWsRef.current.projects.map((p) =>
          p.id === activeProject.id ? { ...p, assignedBibleIds: bibleIds } : p,
        ),
      };
      persistGuest(ws);
      setProjects(ws.projects);
      setProjectAssignedRules(bibleIds.flatMap((bid) => ws.rulesByBible[bid] || []));
      notify('Updated design rules for this project.', 'success');
      return;
    }
    await updateProjectMeta(activeProject.id, {
      name: activeProject.name,
      description: activeProject.description,
      intendedDirection: activeProject.intendedDirection,
      framework: activeProject.framework,
      status: activeProject.status,
      assignedBibleIds: bibleIds,
    });
    setProjects(await listProjects(user!.uid));
    setProjectAssignedRules(await loadAssignedRulesForBibleIds(bibleIds));
    notify('Updated design rules for this project.', 'success');
  };

  const handleRunAudit = async (label: string) => {
    if (!activeProject || (!user && !isGuest)) return;
    const assignedRules = await loadAssignedRulesForBibleIds(activeProject.assignedBibleIds);
    setProjectAssignedRules(assignedRules);

    const res = await fetch('/api/audit/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: projectFiles.map((f) => ({
          path: f.path,
          language: f.language,
          size: f.size,
          lineCount: f.lineCount,
          content: f.content,
        })),
        rules: assignedRules.map((r) => ({
          id: r.id,
          bibleId: r.bibleId,
          ruleKey: r.ruleKey,
          category: r.category,
          title: r.title,
          description: r.description,
          originalWording: r.originalWording,
          classification: r.classification,
          severity: r.severity,
          checkType: r.checkType,
          automatedCheckId: r.automatedCheckId,
          status: r.status,
        })),
      }),
    });
    const auditOut = await res.json();
    if (!res.ok) {
      notify(auditOut.error || 'Audit failed.', 'error');
      return;
    }

    if (isGuest && !user) {
      const auditId = makeGuestId('aud');
      const auditRec: AuditRecord = {
        id: auditId,
        ownerId: 'guest',
        projectId: activeProject.id,
        label,
        mode: 'deterministic',
        status: 'completed',
        sourceFileCount: projectFiles.length,
        assignedBibleIds: activeProject.assignedBibleIds,
        totalFindings: auditOut.counts.total,
        passedCount: auditOut.counts.passed,
        failedCount: auditOut.counts.failed,
        needsReviewCount: auditOut.counts.needsReview,
        notApplicableCount: auditOut.counts.notApplicable,
        unableToVerifyCount: auditOut.counts.unableToVerify,
        overriddenCount: auditOut.counts.overridden,
        criticalCount: auditOut.counts.critical,
        highCount: auditOut.counts.high,
        mediumCount: auditOut.counts.medium,
        lowCount: auditOut.counts.low,
        compliancePct: auditOut.compliancePct,
        scoreFormula: auditOut.scoreFormula,
        visualVerificationStatus: auditOut.visualVerificationStatus,
        aiTokensUsed: 0,
        comparedToAuditId: projectAudits[0]?.id,
      };
      const fnds: FindingRecord[] = (auditOut.findings as Array<Omit<FindingRecord, 'id' | 'ownerId' | 'projectId' | 'auditId'>>).map(
        (f) => ({
          ...f,
          description: redactSecrets(f.description),
          evidenceExcerpt: redactSecrets(f.evidenceExcerpt),
          observedResult: redactSecrets(f.observedResult),
          recommendedCorrection: redactSecrets(f.recommendedCorrection),
          id: makeGuestId('fnd'),
          ownerId: 'guest',
          projectId: activeProject.id,
          auditId,
        }),
      );
      const auditNeedsReviewCount = fnds.filter(
        (f) => f.verificationStatus === 'Needs review' && f.category !== 'Generic AI Patterns',
      ).length;
      const aList = [auditRec, ...(guestWsRef.current.auditsByProject[activeProject.id] || [])];
      const ws = {
        ...guestWsRef.current,
        auditsByProject: { ...guestWsRef.current.auditsByProject, [activeProject.id]: aList },
        findingsByAudit: { ...guestWsRef.current.findingsByAudit, [auditId]: fnds },
        projects: guestWsRef.current.projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                latestAuditId: auditId,
                openFindingsCount: auditOut.counts.failed + auditNeedsReviewCount,
                highPriorityCount: auditOut.counts.critical + auditOut.counts.high,
                compliancePct: auditOut.compliancePct,
              }
            : p,
        ),
      };
      persistGuest(ws);
      setProjectAudits(aList);
      setSelectedAuditId(auditId);
      setAuditFindings(fnds);
      syncGuestSummaryState(ws);
      notify(
        `Audit complete: ${auditOut.counts.passed} passed, ${auditOut.counts.failed} failed, ${auditOut.counts.unableToVerify} unable to verify.`,
        'success',
      );
      return;
    }

    const auditId = await saveAuditRun(user!.uid, activeProject.id, {
      label,
      mode: 'deterministic',
      sourceFileCount: projectFiles.length,
      assignedBibleIds: activeProject.assignedBibleIds,
      counts: auditOut.counts,
      compliancePct: auditOut.compliancePct,
      scoreFormula: auditOut.scoreFormula,
      visualVerificationStatus: auditOut.visualVerificationStatus,
      aiTokensUsed: 0,
      comparedToAuditId: projectAudits[0]?.id,
      findings: auditOut.findings,
    });

    const [aList, fnds, pList] = await Promise.all([
      listAudits(user!.uid, activeProject.id),
      listFindings(user!.uid, activeProject.id, auditId),
      listProjects(user!.uid),
    ]);
    setProjectAudits(aList);
    setSelectedAuditId(auditId);
    setAuditFindings(fnds);
    setProjects(pList);
    if (aList[0]) {
      setRecentAudits((prev) => [{ audit: aList[0], projectName: activeProject.name }, ...prev]);
    }
    notify(
      `Audit complete: ${auditOut.counts.passed} passed, ${auditOut.counts.failed} failed, ${auditOut.counts.unableToVerify} unable to verify.`,
      'success',
    );
  };

  const handleSelectAudit = async (auditId: string) => {
    if (!activeProject || (!user && !isGuest)) return;
    setSelectedAuditId(auditId);
    if (isGuest && !user) {
      setAuditFindings(guestWsRef.current.findingsByAudit[auditId] || []);
      return;
    }
    try {
      setAuditFindings(await listFindings(user!.uid, activeProject.id, auditId));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load audit findings.', 'error');
    }
  };

  const handleUpdateFindingStatus = async (findingId: string, status: VerificationStatus, reason: string) => {
    if (!activeProject || !selectedAuditId || (!user && !isGuest)) return;
    if (isGuest && !user) {
      const fnds = (guestWsRef.current.findingsByAudit[selectedAuditId] || []).map((f) =>
        f.id === findingId ? { ...f, verificationStatus: status, overrideReason: reason } : f,
      );
      const ws = {
        ...guestWsRef.current,
        findingsByAudit: { ...guestWsRef.current.findingsByAudit, [selectedAuditId]: fnds },
      };
      persistGuest(ws);
      setAuditFindings(fnds);
      notify('Finding status updated.', 'success');
      return;
    }
    try {
      await updateFindingStatus(activeProject.id, selectedAuditId, findingId, status, reason);
      setAuditFindings(await listFindings(user!.uid, activeProject.id, selectedAuditId));
      notify('Finding status updated.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update finding status.', 'error');
    }
  };

  const handleRunProjectAiAction = async (
    operation: 'evaluate-hierarchy' | 'propose-alternatives' | 'generate-instructions',
    title: string,
    kind: 'instruction' | 'alternative' | 'patch',
    findingIds: string[],
    context: string,
    targetFile?: string,
  ): Promise<string> => {
    if (!activeProject || (!user && !isGuest)) return '';
    const totalUsed = aiLogs.reduce((s, l) => s + l.totalTokens, 0);
    const cap = preferences?.aiDailyTokenLimit ?? 100000;
    if (cap > 0 && totalUsed >= cap) {
      const capMsg = `Token cap reached (${totalUsed.toLocaleString()} / ${cap.toLocaleString()}). Increase limit in Settings → AI models & keys.`;
      setAiLastError(capMsg);
      throw new Error(capMsg);
    }

    const res = await fetch('/api/ai/analyze', {
      method: 'POST',
      headers: buildAiHeaders(),
      body: JSON.stringify({
        provider: selectedAiProvider,
        ...(activeCustomModelId ? { customModelId: activeCustomModelId } : {}),
        operation,
        context,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const safeErr = redactUserApiKey(data.error || 'AI analysis failed.', activeTabApiKey);
      const errStatus = classifyClientAiError(safeErr);
      setAiKeyStatuses((prev) => ({
        ...prev,
        [selectedAiProvider]: { status: errStatus, message: safeErr, checkedAt: Date.now() },
      }));
      setAiLastError(safeErr);
      throw new Error(safeErr);
    }
    setAiLastError('');
    setAiKeyStatuses((prev) => ({
      ...prev,
      [selectedAiProvider]: {
        status: 'verified',
        message: `Last request succeeded (${data.model}).`,
        modelUsed: data.model,
        checkedAt: Date.now(),
      },
    }));

    const safeAiContent = redactSecrets(data.content);

    if (isGuest && !user) {
      const imp: ImprovementRecord = {
        id: makeGuestId('imp'),
        ownerId: 'guest',
        projectId: activeProject.id,
        auditId: selectedAuditId || undefined,
        findingIds,
        title,
        kind,
        content: safeAiContent,
        targetFile,
        approvalStatus: 'draft',
        provider: `${data.provider}:${data.model}`,
        tokensUsed: data.totalTokens,
        cached: data.cached,
      };
      const log: AiUsageLogRecord = {
        id: makeGuestId('log'),
        ownerId: 'guest',
        projectId: activeProject.id,
        operation,
        provider: data.provider,
        model: data.model,
        cached: data.cached,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        totalTokens: data.totalTokens,
        estimatedCostUsd: data.estimatedCostUsd,
        costEstimated: Boolean(data.costEstimated),
        contextFiles: targetFile ? [targetFile] : [],
      };
      const imps = [imp, ...(guestWsRef.current.improvementsByProject[activeProject.id] || [])];
      const ws = {
        ...guestWsRef.current,
        improvementsByProject: { ...guestWsRef.current.improvementsByProject, [activeProject.id]: imps },
        aiLogs: [log, ...guestWsRef.current.aiLogs],
      };
      persistGuest(ws);
      setProjectImprovements(imps);
      syncGuestSummaryState(ws);
      notify(data.cached ? 'Served from cache (0 tokens).' : `Saved (${data.totalTokens} tokens).`, 'success');
      return safeAiContent;
    }

    await Promise.all([
      createImprovement(user!.uid, activeProject.id, {
        auditId: selectedAuditId || undefined,
        findingIds,
        title,
        kind,
        content: safeAiContent,
        targetFile,
        provider: `${data.provider}:${data.model}`,
        tokensUsed: data.totalTokens,
        cached: data.cached,
      }),
      recordAiUsageLog(user!.uid, {
        projectId: activeProject.id,
        operation,
        provider: data.provider,
        model: data.model,
        cached: data.cached,
        inputTokens: data.inputTokens,
        outputTokens: data.outputTokens,
        totalTokens: data.totalTokens,
        estimatedCostUsd: data.estimatedCostUsd,
        contextFiles: targetFile ? [targetFile] : [],
      }),
    ]);

    const [imps, logs] = await Promise.all([
      listImprovements(user!.uid, activeProject.id),
      listAiUsageLogs(user!.uid),
    ]);
    setProjectImprovements(imps);
    setAiLogs(logs);
    notify(data.cached ? 'Served from cache (0 tokens).' : `Saved (${data.totalTokens} tokens).`, 'success');
    return safeAiContent;
  };

  const handleUpdateImprovementStatus = async (improvementId: string, status: ApprovalStatus) => {
    if (!activeProject || (!user && !isGuest)) return;
    if (isGuest && !user) {
      const imps = (guestWsRef.current.improvementsByProject[activeProject.id] || []).map((i) =>
        i.id === improvementId ? { ...i, approvalStatus: status } : i,
      );
      const ws = {
        ...guestWsRef.current,
        improvementsByProject: { ...guestWsRef.current.improvementsByProject, [activeProject.id]: imps },
      };
      persistGuest(ws);
      setProjectImprovements(imps);
      notify(`Marked ${status}.`, 'success');
      return;
    }
    try {
      await updateImprovementStatus(activeProject.id, improvementId, status);
      setProjectImprovements(await listImprovements(user!.uid, activeProject.id));
      notify(`Marked ${status}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update status.', 'error');
    }
  };

  const handleSavePreferences = async (
    updates: Partial<Pick<UserPreference, 'aiEnabled' | 'aiDailyTokenLimit'>>,
  ) => {
    if (isGuest && !user) {
      const ws = { ...guestWsRef.current, preferences: { ...guestWsRef.current.preferences, ...updates } };
      persistGuest(ws);
      setPreferences(ws.preferences);
      notify('Preferences saved.', 'success');
      return;
    }
    if (!user || !preferences) return;
    try {
      await updateUserPreferences(user.uid, updates);
      setPreferences({ ...preferences, ...updates });
      notify('Preferences saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save preferences.', 'error');
    }
  };

  // Loading auth screen
  if (!authReady) {
    return (
      <div className="relative min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex items-center justify-center overflow-hidden">
        <div className="relative z-10 flex flex-col items-center gap-3">
          <DesignUnicornEmblem />
          <div className="text-[14px] text-[var(--text-muted)]">Loading DesignUnicorn</div>
        </div>
      </div>
    );
  }

  // Email verification gate for unverified email/password accounts (required by firestore.rules)
  if (user && !canAccessCloud(user)) {
    return (
      <div className="relative min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex flex-col overflow-hidden">
        <header className="relative z-10 flex h-16 items-center justify-between gap-8 px-6">
          <span className="font-display text-[18px] font-semibold tracking-tight whitespace-nowrap shrink-0">
            DesignUnicorn
          </span>
          <button
            type="button"
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            onClick={(e) => void handleToggleTheme(e)}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={18} />
          </button>
        </header>
        <main className="relative z-10 flex flex-1 items-center justify-center px-4 py-8">
          <div className="w-full max-w-sm rounded-[var(--radius-xl)] bg-[var(--surface)] p-6 sm:p-8 shadow-[var(--elevation-overlay)] flex flex-col gap-4">
            <h1 className="font-display text-[22px] font-semibold tracking-tight">Verify your email</h1>
            <p className="text-[14px] text-[var(--text-secondary)]">
              Open the verification link sent to {user.email} to unlock cloud storage.
            </p>
            {authError ? (
              <div className="rounded-[var(--radius-md)] bg-[var(--status-fail-soft)] px-4 py-3 text-[14px] text-[var(--status-fail)]">
                {authError}
              </div>
            ) : null}
            {authNotice ? (
              <div className="rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-4 py-3 text-[14px] text-[var(--text-secondary)]">
                {authNotice}
              </div>
            ) : null}
            <Button variant="primary" size="lg" loading={verifyBusyAction === 'refresh'} onClick={() => void handleRefreshVerification()}>
              I verified my email
            </Button>
            <Button variant="secondary" size="lg" loading={verifyBusyAction === 'resend'} onClick={() => void handleResendVerification()}>
              Resend verification email
            </Button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="h-12 rounded-full text-[15px] text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </main>
      </div>
    );
  }

  // Sign-In Screen (Vanta.js animated background ONLY on Login, light & dark modes)
  if (!user && !isGuest) {
    return (
      <div className="relative min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex flex-col overflow-hidden">
        <AmbientBackground theme={theme} />

        <header className="relative z-10 flex h-16 items-center justify-between gap-6 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <DesignUnicornEmblem />
            <span className="font-display text-[18px] font-semibold tracking-tight whitespace-nowrap shrink-0">
              DesignUnicorn
            </span>
          </div>
          <button
            type="button"
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            onClick={(e) => void handleToggleTheme(e)}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--text-primary)] shadow-[var(--elevation-popover)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={18} />
          </button>
        </header>

        <main className="relative z-10 flex flex-1 flex-col items-center justify-center px-4 py-6 sm:px-6 sm:py-10">
          <div className="w-full max-w-[400px] rounded-[var(--radius-xl)] bg-[var(--surface)] p-6 sm:p-8 shadow-[var(--elevation-overlay)] flex flex-col items-stretch gap-4">
            <div className="flex flex-col items-center gap-2 text-center pb-1">
              <h1 className="font-display text-[26px] font-semibold tracking-tight">
                Check your UI code before you ship
              </h1>
              <ol className="mt-1 flex flex-col gap-1 text-[14px] text-[var(--text-secondary)]">
                <li>1. Connect GitHub or upload a ZIP</li>
                <li>2. Catch contrast, layout, label, and generic pattern issues</li>
                <li>3. Copy before/after fix prompts for your coding tool</li>
              </ol>
            </div>

            {authError ? (
              <div className="rounded-[var(--radius-md)] bg-[var(--status-fail-soft)] px-4 py-3 text-[14px] text-[var(--status-fail)]">
                {authError}
              </div>
            ) : null}

            {authNotice ? (
              <div className="rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-4 py-3 text-[14px] text-[var(--text-secondary)]">
                {authNotice}
              </div>
            ) : null}

            <div className="flex flex-col items-center gap-1">
              <Button
                variant="primary"
                size="lg"
                loading={authBusyMethod === 'google'}
                onClick={() => void handleSignIn()}
                className="w-full"
              >
                {authBusyMethod !== 'google' ? <GoogleBrandLogo /> : null}
                <span>Continue with Google</span>
              </Button>
              {lastAuthMethod === 'google' ? (
                <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
              ) : null}
            </div>

            <div className="flex flex-col items-center gap-1">
              <Button
                variant="secondary"
                size="lg"
                icon="brand-github"
                loading={authBusyMethod === 'github'}
                onClick={() => void handleGitHubSignIn()}
                className="w-full"
              >
                Continue with GitHub
              </Button>
              {lastAuthMethod === 'github' ? (
                <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
              ) : null}
            </div>

            {!emailFormOpen ? (
              <div className="flex flex-col items-center gap-1">
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={() => {
                    setAuthError('');
                    setAuthNotice('');
                    setEmailFormOpen(true);
                  }}
                  className="w-full"
                >
                  <EmailEnvelopeIcon />
                  <span>Continue with email</span>
                </Button>
                {lastAuthMethod === 'email' ? (
                  <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
                ) : null}
              </div>
            ) : (
              <form onSubmit={(e) => void handleEmailSubmit(e)} className="flex flex-col gap-3 border-t border-[var(--divider)] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                    <EmailEnvelopeIcon />
                    <span>{emailMode === 'signup' ? 'Create account with email' : 'Sign in with email'}</span>
                  </span>
                  <button
                    type="button"
                    aria-label="Close email form"
                    onClick={() => setEmailFormOpen(false)}
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Icon name="x" size={16} />
                  </button>
                </div>
                <Field label="Email" htmlFor="auth-email-input">
                  <Input
                    id="auth-email-input"
                    type="email"
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </Field>
                <Field label="Password" htmlFor="auth-password-input">
                  <Input
                    id="auth-password-input"
                    type="password"
                    autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder={emailMode === 'signup' ? 'At least 6 characters' : 'Password'}
                    required
                  />
                </Field>
                <Button variant="primary" size="lg" type="submit" loading={authBusyMethod === 'email'} className="w-full">
                  {authBusyMethod !== 'email' ? <EmailEnvelopeIcon /> : null}
                  <span>{emailMode === 'signup' ? 'Create account' : 'Sign in'}</span>
                </Button>
                <div className="flex flex-wrap items-center justify-between gap-1 text-[14px] text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setAuthNotice('');
                      setEmailMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                    }}
                    className="h-12 rounded-full px-3 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {emailMode === 'signin' ? 'Create an account' : 'Already have an account'}
                  </button>
                  {emailMode === 'signin' ? (
                    <button
                      type="button"
                      onClick={() => void handlePasswordReset()}
                      className="h-12 rounded-full px-3 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Forgot password
                    </button>
                  ) : null}
                </div>
              </form>
            )}

            <div className="flex flex-col items-center gap-1 pt-1">
              <button
                type="button"
                onClick={handleContinueAsGuest}
                className="h-12 w-full rounded-full text-[15px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Continue as guest
              </button>
              {lastAuthMethod === 'guest' ? (
                <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
              ) : null}
            </div>

            <div className="flex items-center justify-center gap-3 text-[13px] text-[var(--text-muted)] border-t border-[var(--divider)] pt-2">
              <button
                type="button"
                onClick={() => setLegalDoc('privacy')}
                className="h-12 rounded-full px-3 hover:text-[var(--text-primary)] cursor-pointer"
              >
                Privacy Policy
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalDoc('terms')}
                className="h-12 rounded-full px-3 hover:text-[var(--text-primary)] cursor-pointer"
              >
                Terms of Service
              </button>
            </div>
          </div>
        </main>

        <LegalDialog kind={legalDoc} onClose={() => setLegalDoc(null)} />
      </div>
    );
  }

  const accountLabel = user ? user.displayName || user.email || 'Account' : 'Guest (local only)';

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between px-3">
          <button
            type="button"
            onClick={() => setView('projects')}
            className="h-12 font-display text-[17px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
          >
            DesignUnicorn
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex flex-col gap-1.5">
          {NAV_ITEMS.map((item) => {
            const active =
              view === item.id ||
              (view === 'project-detail' && item.id === 'projects');
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setView(item.id);
                  if (item.id === 'standards') setSelectedBibleId(null);
                  if (item.id === 'settings') setSettingsResetSignal((n) => n + 1);
                }}
                className={`flex h-12 items-center gap-3 rounded-full px-4 text-[15px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-2 pt-4">
        <div className="px-4 text-[13px] text-[var(--text-muted)] truncate">
          {accountLabel}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => void handleToggleTheme(e)}
            className="flex h-12 flex-1 items-center gap-2 rounded-full px-4 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={16} />
            <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
          </button>
          <button
            type="button"
            aria-label={user ? 'Sign out' : 'Sign in'}
            onClick={() => void handleExitGuestOrSignOut()}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-fail)] cursor-pointer"
          >
            <Icon name={user ? 'logout' : 'arrow-right'} size={17} />
          </button>
        </div>
        <div className="flex items-center gap-1 px-2 text-[12px] text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => setLegalDoc('privacy')}
            className="h-11 rounded-full px-3 hover:text-[var(--text-primary)] cursor-pointer"
          >
            Privacy
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLegalDoc('terms')}
            className="h-11 rounded-full px-3 hover:text-[var(--text-primary)] cursor-pointer"
          >
            Terms
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="relative min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar */}
      <aside className="relative z-20 hidden lg:block w-[var(--sidebar-width)] shrink-0 bg-[var(--surface)] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        {/* Phone Top Header (brand + quick theme ripple toggle) */}
        <header className="lg:hidden flex h-14 items-center justify-between px-4">
          <button
            type="button"
            onClick={() => setView('projects')}
            className="h-12 font-display text-[17px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
          >
            DesignUnicorn
          </button>
          <button
            type="button"
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            onClick={(e) => void handleToggleTheme(e)}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={18} />
          </button>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-2 pb-32 lg:px-8 lg:py-8">
          <div key={view} className="du-panel-enter">
            {view === 'projects' ? (
              <ProjectsView
                loading={workspaceLoading}
                projects={projects}
                bibles={bibles}
                recentAudits={recentAudits}
                defaultOfficialBibleId={defaultOfficialBibleId}
                onEnsureOfficialBible={ensureOfficialBible}
                createOpen={createProjectOpen}
                onCreateOpenChange={setCreateProjectOpen}
                onCreateProject={handleCreateProject}
                onUpdateProject={handleUpdateProject}
                onOpenProject={(id) => void openProject(id)}
                onToggleArchive={handleToggleArchive}
                onDeleteProject={handleDeleteProject}
              />
            ) : null}

            {view === 'project-detail' && activeProject ? (
              <ProjectDetailView
                project={activeProject}
                files={projectFiles}
                bibles={bibles}
                assignedRules={projectAssignedRules}
                audits={projectAudits}
                selectedAuditId={selectedAuditId}
                findings={auditFindings}
                improvements={projectImprovements}
                loadingDetails={projectDetailsLoading}
                aiConfigured={activeAiConfigured}
                aiEnabled={activeAiEnabled}
                aiModelLabel={activeEffectiveModelId}
                selectedAiProvider={selectedAiProvider}
                selectedModels={selectedModels}
                availableModelsByProvider={availableModelsByProvider}
                onSelectAiProvider={setSelectedAiProvider}
                onChangeProviderModel={handleChangeProviderModel}
                aiLastError={aiLastError}
                onClearAiError={() => setAiLastError('')}
                aiUnavailableReason={activeAiUnavailableReason}
                health={health}
                onBack={() => setView('projects')}
                onUpdateProject={(data) => handleUpdateProject(activeProject, data)}
                onIngestFiles={handleIngestFiles}
                onAssignBibles={handleAssignBibles}
                onRunAudit={handleRunAudit}
                onSelectAudit={handleSelectAudit}
                onLoadFindingsForAudit={async (auditId) =>
                  isGuest && !user
                    ? guestWsRef.current.findingsByAudit[auditId] || []
                    : user
                      ? listFindings(user.uid, activeProject.id, auditId)
                      : []
                }
                onUpdateFindingStatus={handleUpdateFindingStatus}
                onRunAiAction={handleRunProjectAiAction}
                onUpdateImprovementStatus={handleUpdateImprovementStatus}
                onNotify={notify}
                onMobileFullscreenChange={setMobileFullscreen}
              />
            ) : null}

            {view === 'standards' ? (
              <DesignBiblesView
                loading={workspaceLoading}
                bibles={bibles}
                selectedBibleId={selectedBibleId}
                rules={bibleRules}
                rulesLoading={bibleRulesLoading}
                aiConfigured={activeAiConfigured && activeAiEnabled}
                aiUnavailableReason={activeAiUnavailableReason}
                onSelectBible={(id) => void openBible(id)}
                onCreateBible={handleCreateBible}
                onDeleteBible={handleDeleteBible}
                onUpdateRule={handleUpdateRule}
                onAddRule={handleAddRule}
                onInterpretWithAi={handleInterpretBible}
              />
            ) : null}

            {view === 'settings' ? (
              <SettingsView
                theme={theme}
                accountLabel={accountLabel}
                isSignedIn={Boolean(user)}
                preferences={preferences}
                health={health}
                logs={aiLogs}
                selectedAiProvider={selectedAiProvider}
                sessionApiKeys={sessionApiKeys}
                selectedModels={selectedModels}
                availableModelsByProvider={availableModelsByProvider}
                modelsLoadingByProvider={modelsLoadingByProvider}
                modelsErrorByProvider={modelsErrorByProvider}
                aiKeyStatuses={aiKeyStatuses}
                aiLastError={aiLastError}
                onSelectAiProvider={setSelectedAiProvider}
                onSetSessionApiKey={handleSetSessionApiKey}
                onRemoveSessionApiKey={handleRemoveSessionApiKey}
                onChangeProviderModel={handleChangeProviderModel}
                onFetchProviderModels={handleFetchProviderModels}
                onTestAiConnection={handleTestAiConnection}
                onClearAiError={() => setAiLastError('')}
                resetSignal={settingsResetSignal}
                onToggleTheme={handleToggleTheme}
                onSignOutOrIn={handleExitGuestOrSignOut}
                onOpenLegal={setLegalDoc}
                onSavePreferences={handleSavePreferences}
              />
            ) : null}
          </div>
        </main>
      </div>

      {/* Phone Bottom Navigation Bar (3 thumb-reach targets, hidden during full-screen detail) */}
      {!mobileFullscreen ? (
        <nav
          aria-label="Primary navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 flex h-16 items-center justify-around bg-[var(--surface)] px-2 shadow-[var(--elevation-popover)]"
        >
          {NAV_ITEMS.map((item) => {
            const active =
              view === item.id ||
              (view === 'project-detail' && item.id === 'projects');
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => {
                  setView(item.id);
                  if (item.id === 'standards') setSelectedBibleId(null);
                  if (item.id === 'settings') setSettingsResetSignal((n) => n + 1);
                }}
                className={`flex h-12 min-w-[88px] flex-1 max-w-[140px] items-center justify-center gap-1.5 rounded-full px-3 text-[14px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      ) : null}

      <ToastBanner
        open={toast.open}
        onOpenChange={(open) => setToast((t) => ({ ...t, open }))}
        title={toast.title}
        tone={toast.tone}
      />
      <LegalDialog kind={legalDoc} onClose={() => setLegalDoc(null)} />
      <ToastViewport />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TooltipProvider>
        <ToastProvider swipeDirection="right">
          <AppShell />
        </ToastProvider>
      </TooltipProvider>
    </ErrorBoundary>
  );
}
