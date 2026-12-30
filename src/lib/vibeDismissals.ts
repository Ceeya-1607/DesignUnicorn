const STORAGE_PREFIX = 'du-vibe-dismissed:';

export function loadDismissedVibeSigns(projectId: string): string[] {
  if (!projectId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

export function saveDismissedVibeSigns(projectId: string, dismissedIds: string[]): void {
  if (!projectId || typeof window === 'undefined') return;
  try {
    const unique = Array.from(new Set(dismissedIds.filter((id) => typeof id === 'string' && id.length > 0)));
    if (unique.length === 0) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${projectId}`);
    } else {
      window.localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, JSON.stringify(unique));
    }
  } catch {
    // Ignore storage quota or private browsing write errors cleanly
  }
}
