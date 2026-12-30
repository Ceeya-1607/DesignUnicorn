import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { redactSecrets } from '../../shared/secretRedaction';
import type {
  AiUsageLogRecord,
  AuditRecord,
  ConfidenceLevel,
  DesignBibleRecord,
  DesignRuleRecord,
  FindingRecord,
  FrameworkType,
  ImprovementRecord,
  ProjectFileRecord,
  ProjectRecord,
  ProjectStatus,
  RuleClassification,
  RuleSeverity,
  SourceType,
  ThemePreference,
  UserPreference,
  VerificationStatus,
  ViewportProfile,
  ApprovalStatus,
} from './types';

function makeId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

function clampStr(val: string | undefined, max: number): string {
  return (val ?? '').slice(0, max);
}

// --- User Preferences ---

export async function getOrCreateUserPreferences(user: {
  uid: string;
  displayName: string | null;
  email: string | null;
}): Promise<UserPreference> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return snap.data() as UserPreference;
    }
    const payload = {
      userId: user.uid,
      displayName: clampStr(user.displayName || user.email?.split('@')[0] || 'Design Reviewer', 120),
      email: clampStr(user.email || '', 254),
      theme: 'light' as ThemePreference,
      aiEnabled: true,
      aiProvider: 'gemini' as const,
      aiDailyTokenLimit: 100000,
      defaultViewport: 'desktop' as ViewportProfile,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      userId: payload.userId,
      displayName: payload.displayName,
      email: payload.email,
      theme: payload.theme,
      aiEnabled: payload.aiEnabled,
      aiProvider: payload.aiProvider,
      aiDailyTokenLimit: payload.aiDailyTokenLimit,
      defaultViewport: payload.defaultViewport,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserPreferences(
  userId: string,
  updates: Partial<Pick<UserPreference, 'displayName' | 'theme' | 'aiEnabled' | 'aiProvider' | 'aiDailyTokenLimit' | 'defaultViewport'>>,
): Promise<void> {
  const path = `users/${userId}`;
  try {
    const ref = doc(db, 'users', userId);
    await updateDoc(ref, {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Projects ---

export async function listProjects(ownerId: string): Promise<ProjectRecord[]> {
  const path = 'projects';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      orderBy('updatedAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createProject(
  ownerId: string,
  input: {
    name: string;
    description: string;
    intendedDirection: string;
    framework: FrameworkType;
    assignedBibleIds?: string[];
  },
): Promise<string> {
  const id = makeId('prj');
  const path = `projects/${id}`;
  try {
    await setDoc(doc(db, 'projects', id), {
      ownerId,
      name: clampStr(input.name.trim(), 120),
      description: clampStr(input.description.trim(), 1000),
      intendedDirection: clampStr(input.intendedDirection.trim(), 600),
      framework: input.framework,
      status: 'active',
      sourceType: 'none',
      fileCount: 0,
      totalBytes: 0,
      assignedBibleIds: (input.assignedBibleIds || []).slice(0, 12),
      openFindingsCount: 0,
      highPriorityCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateProjectMeta(
  projectId: string,
  data: {
    name: string;
    description: string;
    intendedDirection: string;
    framework: FrameworkType;
    status: ProjectStatus;
    assignedBibleIds: string[];
  },
): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    await updateDoc(doc(db, 'projects', projectId), {
      name: clampStr(data.name.trim(), 120),
      description: clampStr(data.description.trim(), 1000),
      intendedDirection: clampStr(data.intendedDirection.trim(), 600),
      framework: data.framework,
      status: data.status,
      assignedBibleIds: data.assignedBibleIds.slice(0, 12),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteProject(ownerId: string, projectId: string): Promise<void> {
  const path = `projects/${projectId}`;
  try {
    const filesSnap = await getDocs(
      query(collection(db, 'projects', projectId, 'files'), where('ownerId', '==', ownerId), limit(150)),
    );
    const auditsSnap = await getDocs(
      query(collection(db, 'projects', projectId, 'audits'), where('ownerId', '==', ownerId), limit(50)),
    );
    const impSnap = await getDocs(
      query(collection(db, 'projects', projectId, 'improvements'), where('ownerId', '==', ownerId), limit(100)),
    );

    const deletes: Array<() => Promise<void>> = [];
    for (const f of filesSnap.docs) deletes.push(() => deleteDoc(f.ref));
    for (const i of impSnap.docs) deletes.push(() => deleteDoc(i.ref));
    for (const a of auditsSnap.docs) {
      const fSnap = await getDocs(
        query(collection(db, 'projects', projectId, 'audits', a.id, 'findings'), where('ownerId', '==', ownerId), limit(250)),
      );
      for (const fd of fSnap.docs) deletes.push(() => deleteDoc(fd.ref));
      deletes.push(() => deleteDoc(a.ref));
    }
    for (const fn of deletes) await fn();
    await deleteDoc(doc(db, 'projects', projectId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Project Files ---

export async function listProjectFiles(ownerId: string, projectId: string): Promise<ProjectFileRecord[]> {
  const path = `projects/${projectId}/files`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<ProjectFileRecord, 'id'>) }))
      .sort((a, b) => a.path.localeCompare(b.path));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function replaceProjectFiles(
  ownerId: string,
  projectId: string,
  sourceType: SourceType,
  files: Array<{ path: string; language: string; size: number; lineCount: number; content: string }>,
  repoUrl?: string,
  onProgress?: (pct: number, stage: string) => void,
  signal?: AbortSignal,
): Promise<ProjectFileRecord[]> {
  const path = `projects/${projectId}/files`;
  try {
    if (signal?.aborted) {
      throw new DOMException('Upload cancelled.', 'AbortError');
    }
    onProgress?.(55, 'Clearing previous files');
    const existing = await getDocs(
      query(collection(db, path), where('ownerId', '==', ownerId), limit(200)),
    );
    if (signal?.aborted) {
      throw new DOMException('Upload cancelled.', 'AbortError');
    }
    if (!existing.empty) {
      const delBatch = writeBatch(db);
      existing.docs.forEach((d) => delBatch.delete(d.ref));
      await delBatch.commit();
    }

    const capped = files.slice(0, 120);
    let totalBytes = 0;
    const savedRecords: ProjectFileRecord[] = [];
    const chunkSize = 30;
    const chunks: Array<typeof capped> = [];
    for (let i = 0; i < capped.length; i += chunkSize) {
      chunks.push(capped.slice(i, i + chunkSize));
    }

    let completedChunks = 0;
    onProgress?.(62, 'Saving source files');

    await Promise.all(
      chunks.map(async (chunk) => {
        if (signal?.aborted) {
          throw new DOMException('Upload cancelled.', 'AbortError');
        }
        const batch = writeBatch(db);
        for (const file of chunk) {
          const fileId = makeId('fil');
          const safeSize = Math.max(0, Math.min(500000, file.size));
          const safeLineCount = Math.max(0, Math.min(50000, file.lineCount));
          const safePath = clampStr(file.path, 300);
          const safeLang = clampStr(file.language, 40);
          const safeContent = clampStr(redactSecrets(file.content), 119000);
          totalBytes += safeSize;
          savedRecords.push({
            id: fileId,
            ownerId,
            projectId,
            path: safePath,
            language: safeLang,
            size: safeSize,
            lineCount: safeLineCount,
            content: safeContent,
          });
          batch.set(doc(db, path, fileId), {
            ownerId,
            projectId,
            path: safePath,
            language: safeLang,
            size: safeSize,
            lineCount: safeLineCount,
            content: safeContent,
            createdAt: serverTimestamp(),
          });
        }
        await batch.commit();
        completedChunks += 1;
        const pct = 62 + Math.round((completedChunks / Math.max(1, chunks.length)) * 32);
        onProgress?.(pct, 'Saving source files');
      }),
    );

    onProgress?.(96, 'Finalizing project');
    await updateDoc(doc(db, 'projects', projectId), {
      sourceType,
      repoUrl: clampStr(repoUrl || '', 300),
      fileCount: capped.length,
      totalBytes,
      updatedAt: serverTimestamp(),
    });

    onProgress?.(100, 'Ready');
    return savedRecords.sort((a, b) => a.path.localeCompare(b.path));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// --- Design Bibles & Rules ---

export async function listDesignBibles(ownerId: string): Promise<DesignBibleRecord[]> {
  const path = 'designBibles';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      orderBy('updatedAt', 'desc'),
      limit(60),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DesignBibleRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createDesignBibleWithRules(
  ownerId: string,
  input: {
    name: string;
    description: string;
    sourceType: 'text' | 'markdown' | 'json' | 'file';
    sourceName: string;
    rawText: string;
    rules: Array<{
      ruleKey: string;
      category: string;
      title: string;
      description: string;
      originalWording: string;
      sourceReference: string;
      classification: RuleClassification;
      severity: RuleSeverity;
      checkType: 'deterministic' | 'visual' | 'subjective';
      automatedCheckId?: string;
      conflictNote?: string;
      duplicateOfKey?: string;
    }>;
  },
): Promise<string> {
  const bibleId = makeId('bbl');
  const path = `designBibles/${bibleId}`;
  try {
    const conflictCount = input.rules.filter((r) => Boolean(r.conflictNote)).length;
    await setDoc(doc(db, 'designBibles', bibleId), {
      ownerId,
      name: clampStr(input.name.trim(), 120),
      description: clampStr(input.description.trim(), 600),
      sourceType: input.sourceType,
      sourceName: clampStr(input.sourceName, 180),
      rawText: clampStr(redactSecrets(input.rawText), 199000),
      ruleCount: input.rules.length,
      conflictCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const chunkSize = 40;
    const ruleIdByKey = new Map<string, string>();
    const prepared = input.rules.slice(0, 120).map((r) => {
      const id = makeId('rul');
      ruleIdByKey.set(r.ruleKey, id);
      return { id, ...r };
    });

    for (let i = 0; i < prepared.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const r of prepared.slice(i, i + chunkSize)) {
        batch.set(doc(db, 'designBibles', bibleId, 'rules', r.id), {
          ownerId,
          bibleId,
          ruleKey: clampStr(r.ruleKey, 80),
          category: clampStr(r.category, 60),
          title: clampStr(r.title, 180),
          description: clampStr(redactSecrets(r.description), 1000),
          originalWording: clampStr(redactSecrets(r.originalWording), 1500),
          sourceReference: clampStr(r.sourceReference, 200),
          classification: r.classification,
          severity: r.severity,
          checkType: r.checkType,
          automatedCheckId: clampStr(r.automatedCheckId, 80),
          conflictNote: clampStr(r.conflictNote, 400),
          duplicateOfId: r.duplicateOfKey ? ruleIdByKey.get(r.duplicateOfKey) || '' : '',
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return bibleId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listBibleRules(ownerId: string, bibleId: string): Promise<DesignRuleRecord[]> {
  const path = `designBibles/${bibleId}/rules`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(200));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DesignRuleRecord, 'id'>) }))
      .sort((a, b) => a.ruleKey.localeCompare(b.ruleKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateBibleRule(
  bibleId: string,
  ruleId: string,
  updates: Partial<
    Pick<
      DesignRuleRecord,
      'category' | 'title' | 'description' | 'classification' | 'severity' | 'checkType' | 'status' | 'conflictNote'
    >
  >,
): Promise<void> {
  const path = `designBibles/${bibleId}/rules/${ruleId}`;
  try {
    await updateDoc(doc(db, 'designBibles', bibleId, 'rules', ruleId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function addBibleRule(
  ownerId: string,
  bibleId: string,
  rule: {
    ruleKey: string;
    category: string;
    title: string;
    description: string;
    originalWording: string;
    sourceReference: string;
    classification: RuleClassification;
    severity: RuleSeverity;
    checkType: 'deterministic' | 'visual' | 'subjective';
  },
  nextRuleCount: number,
  conflictCount: number,
): Promise<void> {
  const ruleId = makeId('rul');
  const path = `designBibles/${bibleId}/rules/${ruleId}`;
  try {
    await setDoc(doc(db, 'designBibles', bibleId, 'rules', ruleId), {
      ownerId,
      bibleId,
      ruleKey: clampStr(rule.ruleKey, 80),
      category: clampStr(rule.category, 60),
      title: clampStr(rule.title, 180),
      description: clampStr(rule.description, 1000),
      originalWording: clampStr(rule.originalWording, 1500),
      sourceReference: clampStr(rule.sourceReference, 200),
      classification: rule.classification,
      severity: rule.severity,
      checkType: rule.checkType,
      automatedCheckId: '',
      conflictNote: '',
      duplicateOfId: '',
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'designBibles', bibleId), {
      ruleCount: nextRuleCount,
      conflictCount,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteDesignBible(ownerId: string, bibleId: string): Promise<void> {
  const path = `designBibles/${bibleId}`;
  try {
    const rSnap = await getDocs(
      query(collection(db, 'designBibles', bibleId, 'rules'), where('ownerId', '==', ownerId), limit(200)),
    );
    const batch = writeBatch(db);
    rSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'designBibles', bibleId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Audits & Findings ---

export async function listAudits(ownerId: string, projectId: string): Promise<AuditRecord[]> {
  const path = `projects/${projectId}/audits`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AuditRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveAuditRun(
  ownerId: string,
  projectId: string,
  auditInput: {
    label: string;
    mode: 'deterministic' | 'hybrid';
    sourceFileCount: number;
    assignedBibleIds: string[];
    counts: {
      total: number;
      passed: number;
      failed: number;
      needsReview: number;
      notApplicable: number;
      unableToVerify: number;
      overridden: number;
      critical: number;
      high: number;
      medium: number;
      low: number;
    };
    compliancePct: number | null;
    scoreFormula: string;
    visualVerificationStatus: string;
    aiTokensUsed: number;
    comparedToAuditId?: string;
    findings: Array<{
      findingCode: string;
      category: string;
      ruleId?: string;
      ruleTitle: string;
      severity: RuleSeverity;
      confidence?: ConfidenceLevel;
      classification: RuleClassification;
      checkSource: 'deterministic' | 'axe-core' | 'visual' | 'ai';
      description: string;
      evidenceFile: string;
      evidenceLine: number;
      evidenceExcerpt: string;
      affectedComponent: string;
      expectedResult: string;
      observedResult: string;
      recommendedCorrection: string;
      mustNotBreak?: string;
      verificationStatus: VerificationStatus;
    }>;
  },
): Promise<string> {
  const auditId = makeId('aud');
  const path = `projects/${projectId}/audits/${auditId}`;
  try {
    await setDoc(doc(db, 'projects', projectId, 'audits', auditId), {
      ownerId,
      projectId,
      label: clampStr(auditInput.label, 120),
      mode: auditInput.mode,
      status: 'completed',
      sourceFileCount: auditInput.sourceFileCount,
      assignedBibleIds: auditInput.assignedBibleIds.slice(0, 12),
      totalFindings: auditInput.counts.total,
      passedCount: auditInput.counts.passed,
      failedCount: auditInput.counts.failed,
      needsReviewCount: auditInput.counts.needsReview,
      notApplicableCount: auditInput.counts.notApplicable,
      unableToVerifyCount: auditInput.counts.unableToVerify,
      overriddenCount: auditInput.counts.overridden,
      criticalCount: auditInput.counts.critical,
      highCount: auditInput.counts.high,
      mediumCount: auditInput.counts.medium,
      lowCount: auditInput.counts.low,
      ...(auditInput.compliancePct !== null ? { compliancePct: auditInput.compliancePct } : {}),
      scoreFormula: clampStr(auditInput.scoreFormula, 400),
      visualVerificationStatus: clampStr(auditInput.visualVerificationStatus, 160),
      aiTokensUsed: auditInput.aiTokensUsed,
      comparedToAuditId: clampStr(auditInput.comparedToAuditId || '', 128),
      createdAt: serverTimestamp(),
    });

    const chunkSize = 40;
    for (let i = 0; i < auditInput.findings.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const f of auditInput.findings.slice(i, i + chunkSize)) {
        const findingId = makeId('fnd');
        batch.set(doc(db, 'projects', projectId, 'audits', auditId, 'findings', findingId), {
          ownerId,
          projectId,
          auditId,
          findingCode: clampStr(f.findingCode, 40),
          category: clampStr(f.category, 80),
          ruleId: clampStr(f.ruleId || '', 128),
          ruleTitle: clampStr(f.ruleTitle, 200),
          severity: f.severity,
          ...(f.confidence ? { confidence: f.confidence } : {}),
          classification: f.classification,
          checkSource: f.checkSource,
          description: clampStr(redactSecrets(f.description), 1200),
          evidenceFile: clampStr(f.evidenceFile, 300),
          evidenceLine: Math.max(0, Math.min(100000, f.evidenceLine)),
          evidenceExcerpt: clampStr(redactSecrets(f.evidenceExcerpt), 1200),
          affectedComponent: clampStr(f.affectedComponent, 160),
          expectedResult: clampStr(f.expectedResult, 600),
          observedResult: clampStr(redactSecrets(f.observedResult), 600),
          recommendedCorrection: clampStr(redactSecrets(f.recommendedCorrection), 1000),
          ...(f.mustNotBreak ? { mustNotBreak: clampStr(f.mustNotBreak, 600) } : {}),
          verificationStatus: f.verificationStatus,
          overrideReason: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    const auditNeedsReviewCount = auditInput.findings.filter(
      (f) => f.verificationStatus === 'Needs review' && f.category !== 'Generic AI Patterns',
    ).length;

    await updateDoc(doc(db, 'projects', projectId), {
      latestAuditId: auditId,
      openFindingsCount: auditInput.counts.failed + auditNeedsReviewCount,
      highPriorityCount: auditInput.counts.critical + auditInput.counts.high,
      ...(auditInput.compliancePct !== null ? { compliancePct: auditInput.compliancePct } : {}),
      updatedAt: serverTimestamp(),
    });

    return auditId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listFindings(
  ownerId: string,
  projectId: string,
  auditId: string,
): Promise<FindingRecord[]> {
  const path = `projects/${projectId}/audits/${auditId}/findings`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', ownerId), limit(250));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<FindingRecord, 'id'>) }))
      .sort((a, b) => a.findingCode.localeCompare(b.findingCode));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function updateFindingStatus(
  projectId: string,
  auditId: string,
  findingId: string,
  verificationStatus: VerificationStatus,
  overrideReason: string,
): Promise<void> {
  const path = `projects/${projectId}/audits/${auditId}/findings/${findingId}`;
  try {
    await updateDoc(doc(db, path), {
      verificationStatus,
      overrideReason: clampStr(overrideReason, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Improvements ---

export async function listImprovements(ownerId: string, projectId: string): Promise<ImprovementRecord[]> {
  const path = `projects/${projectId}/improvements`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(80),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ImprovementRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createImprovement(
  ownerId: string,
  projectId: string,
  input: {
    auditId?: string;
    findingIds: string[];
    title: string;
    kind: 'instruction' | 'alternative' | 'patch';
    content: string;
    advantages?: string;
    disadvantages?: string;
    targetFile?: string;
    provider: string;
    tokensUsed: number;
    cached: boolean;
  },
): Promise<string> {
  const id = makeId('imp');
  const path = `projects/${projectId}/improvements/${id}`;
  try {
    await setDoc(doc(db, 'projects', projectId, 'improvements', id), {
      ownerId,
      projectId,
      auditId: clampStr(input.auditId || '', 128),
      findingIds: input.findingIds.slice(0, 25),
      title: clampStr(input.title, 180),
      kind: input.kind,
      content: clampStr(redactSecrets(input.content), 11900),
      advantages: clampStr(redactSecrets(input.advantages || ''), 2000),
      disadvantages: clampStr(redactSecrets(input.disadvantages || ''), 2000),
      targetFile: clampStr(input.targetFile || '', 300),
      approvalStatus: 'draft',
      provider: clampStr(input.provider, 60),
      tokensUsed: Math.max(0, input.tokensUsed),
      cached: input.cached,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateImprovementStatus(
  projectId: string,
  improvementId: string,
  approvalStatus: ApprovalStatus,
): Promise<void> {
  const path = `projects/${projectId}/improvements/${improvementId}`;
  try {
    await updateDoc(doc(db, path), {
      approvalStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- AI Usage Logs ---

export async function recordAiUsageLog(
  ownerId: string,
  entry: {
    projectId?: string;
    operation: string;
    provider: string;
    model: string;
    cached: boolean;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    contextFiles: string[];
  },
): Promise<void> {
  const id = makeId('log');
  const path = `aiUsageLogs/${id}`;
  try {
    await setDoc(doc(db, 'aiUsageLogs', id), {
      ownerId,
      projectId: clampStr(entry.projectId || '', 128),
      operation: clampStr(entry.operation, 80),
      provider: clampStr(entry.provider, 40),
      model: clampStr(entry.model, 80),
      cached: entry.cached,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      totalTokens: entry.totalTokens,
      estimatedCostUsd: entry.estimatedCostUsd,
      contextFiles: entry.contextFiles.slice(0, 20),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listAiUsageLogs(ownerId: string): Promise<AiUsageLogRecord[]> {
  const path = 'aiUsageLogs';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerId),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AiUsageLogRecord, 'id'>) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
