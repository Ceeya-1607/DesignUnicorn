import { useCallback, useEffect, useRef, useState } from 'react';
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
import { auth, googleProvider, testConnection } from './lib/firebase';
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
import { AiUsageView } from './views/AiUsageView';
import { DashboardView } from './views/DashboardView';
import { DesignBiblesView } from './views/DesignBiblesView';
import { DesignSystemView } from './views/DesignSystemView';
import { ProjectDetailView } from './views/ProjectDetailView';
import { ProjectsView } from './views/ProjectsView';
import { SelfAuditView } from './views/SelfAuditView';

const NAV_ITEMS: Array<{ id: AppView; label: string; icon: IconName }> = [
  { id: 'dashboard', label: 'Overview', icon: 'layout-dashboard' },
  { id: 'projects', label: 'Projects', icon: 'folders' },
  { id: 'bibles', label: 'Design Bibles', icon: 'book-2' },
  { id: 'ai-usage', label: 'AI Usage', icon: 'cpu' },
  { id: 'design-system', label: 'Design System', icon: 'palette' },
  { id: 'self-audit', label: 'Self-Audit', icon: 'shield-check' },
];

function AppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isGuest, setIsGuest] = useState<boolean>(() => {
    if (typeof window !== 'undefined') return window.localStorage.getItem('du-guest-mode') === '1';
    return false;
  });
  const guestWsRef = useRef<GuestWorkspace>(createEmptyGuestWorkspace());
  const [signInBusy, setSignInBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [emailFormOpen, setEmailFormOpen] = useState(false);
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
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

  const [view, setView] = useState<AppView>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [preferences, setPreferences] = useState<UserPreference | null>(null);

  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [bibles, setBibles] = useState<DesignBibleRecord[]>([]);
  const [aiLogs, setAiLogs] = useState<AiUsageLogRecord[]>([]);
  const [recentAudits, setRecentAudits] = useState<Array<{ audit: AuditRecord; projectName: string }>>([]);
  const [recentImprovements, setRecentImprovements] = useState<Array<{ improvement: ImprovementRecord; projectName: string }>>([]);

  // Project create dialog trigger from dashboard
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

  // Boot health check + Firestore connectivity check
  useEffect(() => {
    void testConnection();
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: ServerHealth) => setHealth(d))
      .catch(() => setHealth(null));
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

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
    const impsCollected: Array<{ improvement: ImprovementRecord; projectName: string }> = [];
    for (const p of ws.projects) {
      (ws.auditsByProject[p.id] || []).slice(0, 3).forEach((audit) => auditsCollected.push({ audit, projectName: p.name }));
      (ws.improvementsByProject[p.id] || []).slice(0, 3).forEach((improvement) => impsCollected.push({ improvement, projectName: p.name }));
    }
    setRecentAudits(auditsCollected);
    setRecentImprovements(impsCollected);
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
      const impsCollected: Array<{ improvement: ImprovementRecord; projectName: string }> = [];
      await Promise.all(
        slice.map(async (p) => {
          const [pAudits, pImps] = await Promise.all([listAudits(uid, p.id), listImprovements(uid, p.id)]);
          pAudits.slice(0, 3).forEach((audit) => auditsCollected.push({ audit, projectName: p.name }));
          pImps.slice(0, 3).forEach((improvement) => impsCollected.push({ improvement, projectName: p.name }));
        }),
      );
      auditsCollected.sort((a, b) => (b.audit.createdAt?.toMillis?.() || 0) - (a.audit.createdAt?.toMillis?.() || 0));
      impsCollected.sort((a, b) => (b.improvement.createdAt?.toMillis?.() || 0) - (a.improvement.createdAt?.toMillis?.() || 0));
      setRecentAudits(auditsCollected);
      setRecentImprovements(impsCollected);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load workspace.', 'error');
    } finally {
      setWorkspaceLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (!authReady) return;
    if (user && user.emailVerified) {
      setIsGuest(false);
      window.localStorage.removeItem('du-guest-mode');
      void loadWorkspace(user.uid, user);
    } else if (!user && isGuest) {
      const ws = loadGuestWorkspace();
      guestWsRef.current = ws;
      syncGuestSummaryState(ws);
    }
  }, [authReady, user, isGuest, loadWorkspace, syncGuestSummaryState]);

  const openProject = useCallback(
    async (projectId: string) => {
      if (isGuest && !user) {
        const ws = guestWsRef.current;
        setSelectedProjectId(projectId);
        setView('project-detail');
        setProjectFiles(ws.filesByProject[projectId] || []);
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
        const [fList, aList, iList] = await Promise.all([
          listProjectFiles(user.uid, projectId),
          listAudits(user.uid, projectId),
          listImprovements(user.uid, projectId),
        ]);
        setProjectFiles(fList);
        setProjectAudits(aList);
        setProjectImprovements(iList);
        if (aList.length > 0) {
          setSelectedAuditId(aList[0].id);
          const fnds = await listFindings(user.uid, projectId, aList[0].id);
          setAuditFindings(fnds);
        } else {
          setSelectedAuditId(null);
          setAuditFindings([]);
        }
      } finally {
        setProjectDetailsLoading(false);
      }
    },
    [user, isGuest],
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
      } finally {
        setBibleRulesLoading(false);
      }
    },
    [user, isGuest],
  );

  const rememberAuthMethod = (method: string) => {
    window.localStorage.setItem('du-last-auth-method', method);
    setLastAuthMethod(method);
  };

  const handleSignIn = async () => {
    setAuthError('');
    setAuthNotice('');
    setSignInBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      setIsGuest(false);
      window.localStorage.removeItem('du-guest-mode');
      rememberAuthMethod('google');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was canceled or blocked.');
    } finally {
      setSignInBusy(false);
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
    const email = emailInput.trim();
    if (!email || !passwordInput) {
      setAuthError('Enter both email and password.');
      return;
    }
    setAuthError('');
    setAuthNotice('');
    setSignInBusy(true);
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
      setSignInBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    const email = emailInput.trim();
    if (!email) {
      setAuthError('Enter your email address first to reset your password.');
      return;
    }
    setAuthError('');
    setAuthNotice('');
    setSignInBusy(true);
    try {
      await sendPasswordResetEmail(auth, email);
      setAuthNotice('Password reset link sent to your email.');
    } catch (err) {
      setAuthError(formatEmailAuthError(err));
    } finally {
      setSignInBusy(false);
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
    setView('dashboard');
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setVerifyBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      await sendEmailVerification(auth.currentUser);
      setAuthNotice('Verification email sent.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleRefreshVerification = async () => {
    if (!auth.currentUser) return;
    setVerifyBusy(true);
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
      setVerifyBusy(false);
    }
  };

  const handleExitGuestOrSignOut = async () => {
    if (isGuest && !user) {
      window.localStorage.removeItem('du-guest-mode');
      setIsGuest(false);
      setSelectedProjectId(null);
      setSelectedBibleId(null);
      setView('dashboard');
      return;
    }
    await signOut(auth);
  };

  const handleToggleTheme = async () => {
    const next: 'light' | 'dark' = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    if (isGuest && !user) {
      const ws = { ...guestWsRef.current, preferences: { ...guestWsRef.current.preferences, theme: next } };
      persistGuest(ws);
      setPreferences(ws.preferences);
      return;
    }
    if (user && preferences) {
      setPreferences({ ...preferences, theme: next });
      await updateUserPreferences(user.uid, { theme: next });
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
    notify('Project created.', 'success');
    await openProject(id);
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
    await deleteProject(user.uid, project.id);
    const updated = await listProjects(user.uid);
    setProjects(updated);
    if (selectedProjectId === project.id) {
      setSelectedProjectId(null);
      setView('projects');
    }
    notify('Project deleted.', 'success');
  };

  const handleCreateBible = async (payload: {
    name: string;
    description: string;
    sourceType: 'text' | 'markdown' | 'json' | 'file';
    sourceName: string;
    rawText: string;
  }) => {
    if (!user && !isGuest) return;
    const res = await fetch('/api/bible/parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawText: payload.rawText, sourceType: payload.sourceType }),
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
        rawText: payload.rawText,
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
        description: String(r.description || ''),
        originalWording: String(r.originalWording || ''),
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
      rules: parsed.rules,
    });
    setBibles(await listDesignBibles(user!.uid));
    notify(`Extracted ${parsed.ruleCount} rules (${parsed.conflictCount} conflicts).`, 'success');
    await openBible(id);
  };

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
      notify('Design Bible deleted.', 'success');
      return;
    }
    if (!user) return;
    await deleteDesignBible(user.uid, bibleId);
    setBibles(await listDesignBibles(user.uid));
    setSelectedBibleId(null);
    setBibleRules([]);
    notify('Design Bible deleted.', 'success');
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
    await updateBibleRule(bibleId, ruleId, updates);
    setBibleRules(await listBibleRules(user.uid, bibleId));
    notify('Rule updated.', 'success');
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

  const handleInterpretBible = async (bible: DesignBibleRecord): Promise<string> => {
    if (!user && !isGuest) return '';
    const res = await fetch('/api/ai/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operation: 'interpret-bible',
        context: `Design Bible: ${bible.name}\n\n${bible.rawText.slice(0, 10000)}`,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'AI interpretation failed.');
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
  ) => {
    if (!activeProject || (!user && !isGuest)) return;
    if (isGuest && !user) {
      onProgress?.(65, 'Saving source files');
      const savedFiles: ProjectFileRecord[] = files.slice(0, 120).map((f) => ({
        id: makeGuestId('fil'),
        ownerId: 'guest',
        projectId: activeProject.id,
        ...f,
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
      notify('Updated assigned Design Bibles.', 'success');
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
    notify('Updated assigned Design Bibles.', 'success');
  };

  const handleRunAudit = async (label: string) => {
    if (!activeProject || (!user && !isGuest)) return;
    const assignedRules: DesignRuleRecord[] = [];
    for (const bid of activeProject.assignedBibleIds) {
      if (isGuest && !user) {
        assignedRules.push(...(guestWsRef.current.rulesByBible[bid] || []));
      } else {
        const r = await listBibleRules(user!.uid, bid);
        assignedRules.push(...r);
      }
    }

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
        (f) => ({ ...f, id: makeGuestId('fnd'), ownerId: 'guest', projectId: activeProject.id, auditId }),
      );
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
                openFindingsCount: auditOut.counts.failed + auditOut.counts.needsReview,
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
    setAuditFindings(await listFindings(user!.uid, activeProject.id, auditId));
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
    await updateFindingStatus(activeProject.id, selectedAuditId, findingId, status, reason);
    setAuditFindings(await listFindings(user!.uid, activeProject.id, selectedAuditId));
    notify('Finding status updated.', 'success');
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
      throw new Error(`Token cap reached (${totalUsed.toLocaleString()} / ${cap.toLocaleString()}). Increase limit in AI Usage.`);
    }

    const res = await fetch('/api/ai/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operation, context }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'AI analysis failed.');

    if (isGuest && !user) {
      const imp: ImprovementRecord = {
        id: makeGuestId('imp'),
        ownerId: 'guest',
        projectId: activeProject.id,
        auditId: selectedAuditId || undefined,
        findingIds,
        title,
        kind,
        content: data.content,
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
      return data.content;
    }

    await Promise.all([
      createImprovement(user!.uid, activeProject.id, {
        auditId: selectedAuditId || undefined,
        findingIds,
        title,
        kind,
        content: data.content,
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
    return data.content;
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
    await updateImprovementStatus(activeProject.id, improvementId, status);
    setProjectImprovements(await listImprovements(user!.uid, activeProject.id));
    notify(`Marked ${status}.`, 'success');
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
    await updateUserPreferences(user.uid, updates);
    setPreferences({ ...preferences, ...updates });
    notify('Preferences saved.', 'success');
  };

  // Loading auth screen
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[var(--canvas)] flex items-center justify-center">
        <div className="text-[14px] text-[var(--text-muted)]">Loading DesignUnicorn</div>
      </div>
    );
  }

  // Email verification gate for unverified email/password accounts (required by firestore.rules)
  if (user && !user.emailVerified) {
    return (
      <div className="min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex flex-col">
        <header className="flex h-16 items-center justify-between gap-8 px-6">
          <span className="font-display text-[18px] font-semibold tracking-tight whitespace-nowrap shrink-0">
            DesignUnicorn
          </span>
        </header>
        <main className="flex flex-1 items-center justify-center px-6 py-8">
          <div className="w-full max-w-sm flex flex-col gap-4">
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
            <Button variant="primary" size="lg" loading={verifyBusy} onClick={() => void handleRefreshVerification()}>
              I verified my email
            </Button>
            <Button variant="secondary" size="lg" disabled={verifyBusy} onClick={() => void handleResendVerification()}>
              Resend verification email
            </Button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="h-11 text-[14px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </main>
      </div>
    );
  }

  // Sign-In Screen (clean, no hardcoded preview table)
  if (!user && !isGuest) {
    return (
      <div className="min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex flex-col">
        <header className="flex h-16 items-center justify-between gap-8 px-6">
          <span className="font-display text-[18px] font-semibold tracking-tight whitespace-nowrap shrink-0">
            DesignUnicorn
          </span>
          <button
            type="button"
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={18} />
          </button>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center px-6 py-8">
          <div className="w-full max-w-sm flex flex-col items-stretch gap-5">
            <div className="flex flex-col gap-1.5 text-center">
              <h1 className="font-display text-[28px] font-semibold tracking-tight">DesignUnicorn</h1>
              <p className="text-[16px] text-[var(--text-secondary)]">
                Audit UI source code against your design standards.
              </p>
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

            <div className="flex flex-col items-center gap-1.5">
              <Button
                variant="primary"
                size="lg"
                loading={signInBusy && !emailFormOpen}
                onClick={() => void handleSignIn()}
                className="w-full"
              >
                Continue with Google
              </Button>
              {lastAuthMethod === 'google' ? (
                <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
              ) : null}
            </div>

            {!emailFormOpen ? (
              <div className="flex flex-col items-center gap-1.5">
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
                  Continue with email
                </Button>
                {lastAuthMethod === 'email' ? (
                  <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
                ) : null}
              </div>
            ) : (
              <form onSubmit={(e) => void handleEmailSubmit(e)} className="flex flex-col gap-3 border-t border-[var(--divider)] pt-4">
                <Field label="Email">
                  <Input
                    type="email"
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="you@example.com"
                    required
                  />
                </Field>
                <Field label="Password">
                  <Input
                    type="password"
                    autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder={emailMode === 'signup' ? 'At least 6 characters' : 'Password'}
                    required
                  />
                </Field>
                <Button variant="primary" size="lg" type="submit" loading={signInBusy} className="w-full">
                  {emailMode === 'signup' ? 'Create account' : 'Sign in'}
                </Button>
                <div className="flex items-center justify-between text-[13px] text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setAuthNotice('');
                      setEmailMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                    }}
                    className="h-11 px-1 hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {emailMode === 'signin' ? 'Create an account' : 'Already have an account'}
                  </button>
                  {emailMode === 'signin' ? (
                    <button
                      type="button"
                      onClick={() => void handlePasswordReset()}
                      className="h-11 px-1 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      Forgot password
                    </button>
                  ) : null}
                </div>
              </form>
            )}

            <div className="flex flex-col items-center gap-1.5">
              <button
                type="button"
                onClick={handleContinueAsGuest}
                className="h-11 w-full rounded-[var(--radius-md)] text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Continue as guest
              </button>
              {lastAuthMethod === 'guest' ? (
                <span className="text-[12px] text-[var(--text-muted)]">Last used</span>
              ) : null}
            </div>

            <div className="flex items-center justify-center gap-4 text-[13px] text-[var(--text-muted)]">
              <button
                type="button"
                onClick={() => setLegalDoc('privacy')}
                className="h-11 px-2 hover:text-[var(--text-primary)] cursor-pointer"
              >
                Privacy Policy
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalDoc('terms')}
                className="h-11 px-2 hover:text-[var(--text-primary)] cursor-pointer"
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

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between p-4">
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between px-2">
          <button
            type="button"
            onClick={() => {
              setView('dashboard');
              setMobileNavOpen(false);
            }}
            className="h-11 font-display text-[17px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap cursor-pointer"
          >
            DesignUnicorn
          </button>
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <nav aria-label="Primary navigation" className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => {
            const active =
              view === item.id ||
              (view === 'project-detail' && item.id === 'projects') ||
              (view === 'bible-detail' && item.id === 'bibles');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setView(item.id);
                  if (item.id === 'bibles') setSelectedBibleId(null);
                  setMobileNavOpen(false);
                }}
                className={`flex h-11 items-center gap-3 rounded-[var(--radius-md)] px-3 text-[14px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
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
        <div className="px-3 text-[13px] text-[var(--text-muted)] truncate">
          {user ? user.displayName || user.email : 'Guest (local only)'}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleToggleTheme()}
            className="flex h-11 flex-1 items-center gap-2 rounded-[var(--radius-md)] px-3 text-[14px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={16} />
            <span>{theme === 'light' ? 'Dark' : 'Light'}</span>
          </button>
          <button
            type="button"
            aria-label={user ? 'Sign out' : 'Sign in'}
            onClick={() => void handleExitGuestOrSignOut()}
            className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--status-fail)] cursor-pointer"
          >
            <Icon name={user ? 'logout' : 'arrow-right'} size={17} />
          </button>
        </div>
        <div className="flex items-center gap-2 px-1 text-[12px] text-[var(--text-muted)]">
          <button
            type="button"
            onClick={() => setLegalDoc('privacy')}
            className="h-11 px-2 hover:text-[var(--text-primary)] cursor-pointer"
          >
            Privacy
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setLegalDoc('terms')}
            className="h-11 px-2 hover:text-[var(--text-primary)] cursor-pointer"
          >
            Terms
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--canvas)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[var(--sidebar-width)] shrink-0 bg-[var(--surface)] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/45" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 w-[var(--sidebar-width)] max-w-[85vw] bg-[var(--surface)] h-full shadow-[var(--elevation-overlay)]">
            {sidebarContent}
          </aside>
        </div>
      ) : null}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Header (compact, <= 15% height) */}
        <header className="lg:hidden flex h-16 items-center justify-between gap-4 bg-[var(--surface)] px-4 sticky top-0 z-30">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Open menu"
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
            >
              <Icon name="menu" size={20} />
            </button>
            <span className="font-display text-[17px] font-semibold tracking-tight">DesignUnicorn</span>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setView('projects');
              setCreateProjectOpen(true);
            }}
          >
            New Project
          </Button>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
          {view === 'dashboard' ? (
            <DashboardView
              loading={workspaceLoading}
              projects={projects}
              bibles={bibles}
              recentAudits={recentAudits}
              recentImprovements={recentImprovements}
              onOpenProject={(id) => void openProject(id)}
              onCreateProject={() => {
                setView('projects');
                setCreateProjectOpen(true);
              }}
              onNavigateBibles={() => setView('bibles')}
            />
          ) : null}

          {view === 'projects' ? (
            <ProjectsView
              loading={workspaceLoading}
              projects={projects}
              bibles={bibles}
              createOpen={createProjectOpen}
              onCreateOpenChange={setCreateProjectOpen}
              onCreateProject={handleCreateProject}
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
              audits={projectAudits}
              selectedAuditId={selectedAuditId}
              findings={auditFindings}
              improvements={projectImprovements}
              loadingDetails={projectDetailsLoading}
              aiConfigured={Boolean(health?.aiConfigured)}
              aiEnabled={preferences?.aiEnabled ?? true}
              health={health}
              onBack={() => setView('projects')}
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
            />
          ) : null}

          {view === 'bibles' ? (
            <DesignBiblesView
              loading={workspaceLoading}
              bibles={bibles}
              selectedBibleId={selectedBibleId}
              rules={bibleRules}
              rulesLoading={bibleRulesLoading}
              aiConfigured={Boolean(health?.aiConfigured)}
              onSelectBible={(id) => void openBible(id)}
              onCreateBible={handleCreateBible}
              onDeleteBible={handleDeleteBible}
              onUpdateRule={handleUpdateRule}
              onAddRule={handleAddRule}
              onInterpretWithAi={handleInterpretBible}
            />
          ) : null}

          {view === 'ai-usage' ? (
            <AiUsageView
              preferences={preferences}
              health={health}
              logs={aiLogs}
              onSavePreferences={handleSavePreferences}
            />
          ) : null}

          {view === 'design-system' ? <DesignSystemView /> : null}
          {view === 'self-audit' ? <SelfAuditView /> : null}
        </main>
      </div>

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
