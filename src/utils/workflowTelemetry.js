/**
 * Client-side Workflow Telemetry & Nuance Signal Collector (#5)
 * Tracks observable pacing & friction signals (error-paste streaks, retries, edit bursts)
 * without invading privacy or leaving the browser unless included in chat telemetry.
 */

const STORAGE_KEY = 'laf_nuance_manual_mode';

export function getManualNuanceMode() {
  try {
    return localStorage.getItem(STORAGE_KEY) || 'auto';
  } catch {
    return 'auto';
  }
}

export function setManualNuanceMode(mode = 'auto') {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {}
}

export function createWorkflowTracker() {
  let errorPasteStreak = 0;
  let retryCount = 0;
  let editBursts = 0;
  let lastPromptAt = 0;
  let lastPromptNorm = '';

  return {
    recordTypingBurst() {
      editBursts = Math.min(20, editBursts + 1);
    },
    recordSend(prompt = '') {
      const now = Date.now();
      const norm = String(prompt || '').trim().toLowerCase().slice(0, 120);
      const hasErr = /(traceback|exception|error:|typeerror|referenceerror|syntaxerror|enoent|failed|stack)/i.test(prompt);

      if (hasErr) {
        errorPasteStreak += 1;
      } else {
        errorPasteStreak = Math.max(0, errorPasteStreak - 1);
      }

      if (norm && (norm === lastPromptNorm || (now - lastPromptAt < 25000 && hasErr))) {
        retryCount += 1;
      } else if (now - lastPromptAt > 60000) {
        retryCount = 0;
      }

      lastPromptAt = now;
      lastPromptNorm = norm;

      const snapshot = {
        promptLength: prompt.length,
        errorPasteStreak,
        retryCount,
        editBursts,
        localHour: new Date().getHours(),
        manualMode: getManualNuanceMode()
      };

      editBursts = 0;
      return snapshot;
    }
  };
}
