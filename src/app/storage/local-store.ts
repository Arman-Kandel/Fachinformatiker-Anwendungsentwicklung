import type { AppState, ExamSession, ModuleProgress, QuestionAnswer } from '../../types';

const STORAGE_VERSION = 1;
const EXPORT_FORMAT = 'ihk-lernplattform-state';
const EXPORT_VERSION = 1;

const memoryStore = new Map<string, string>();
const unsupportedStorageKeys = new Set<string>();
let memoryFallbackActive = false;

type StoredPayload<T> = {
  version: number;
  data: T;
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function nonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function finiteTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function normalizeStringRecord(value: unknown, fallback: Record<string, string[]>): Record<string, string[]> {
  if (!isRecord(value)) return fallback;

  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    Array.isArray(entry) ? entry.filter(isString) : [],
  ]));
}

function normalizeQuestionAnswer(value: unknown): QuestionAnswer | null {
  const number = nonNegativeInteger(value);
  if (number !== null) return number;
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.every((entry) => nonNegativeInteger(entry) !== null)) {
    return value.filter((entry): entry is number => nonNegativeInteger(entry) !== null);
  }
  return null;
}

function normalizeAnswerRecord(value: unknown, fallback: Record<string, QuestionAnswer>): Record<string, QuestionAnswer> {
  if (!isRecord(value)) return fallback;

  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
    const answer = normalizeQuestionAnswer(entry);
    return answer === null ? [] : [[key, answer]];
  }));
}

function normalizeModuleProgress(value: unknown, moduleId: string): ModuleProgress | null {
  if (!isRecord(value)) return null;

  const seenValue = nonNegativeInteger(value['seen']);
  const correctValue = nonNegativeInteger(value['correct']);
  const total = nonNegativeInteger(value['total']);
  if (seenValue === null || correctValue === null || total === null) return null;

  const seen = Math.min(seenValue, total);
  const correct = Math.min(correctValue, seen);
  const lastPracticedAt = isString(value['lastPracticedAt']) ? value['lastPracticedAt'] : '';

  return {
    moduleId,
    seen,
    correct,
    total,
    lastPracticedAt,
    status: total > 0 && seen >= total ? 'completed' : seen > 0 ? 'in-progress' : 'not-started',
  };
}

function normalizeProgressRecord(value: unknown, fallback: Record<string, ModuleProgress>): Record<string, ModuleProgress> {
  if (!isRecord(value)) return fallback;

  return Object.fromEntries(Object.entries(value).flatMap(([moduleId, entry]) => {
    const progress = normalizeModuleProgress(entry, moduleId);
    return progress === null ? [] : [[moduleId, progress]];
  }));
}

function normalizeExamSession(value: unknown): ExamSession | null {
  if (!isRecord(value) || !isString(value['moduleId']) || !Array.isArray(value['questionIds'])) return null;

  const questionIds = [...new Set(value['questionIds'].filter(isString))];
  if (questionIds.length !== value['questionIds'].length) return null;
  const currentIndex = nonNegativeInteger(value['currentIndex']);
  const startedAt = finiteTimestamp(value['startedAt']);
  const deadlineAt = finiteTimestamp(value['deadlineAt']);
  const status = value['status'];
  const completedAt = value['completedAt'] === null ? null : finiteTimestamp(value['completedAt']);

  if (
    questionIds.length === 0
    || currentIndex === null
    || currentIndex > questionIds.length
    || startedAt === null
    || deadlineAt === null
    || deadlineAt <= startedAt
    || (status !== 'active' && status !== 'completed' && status !== 'expired')
    || completedAt === null && value['completedAt'] !== null
    || status === 'active' && currentIndex >= questionIds.length
  ) {
    return null;
  }

  const answers = normalizeAnswerRecord(value['answers'], {});
  const validAnswers = Object.fromEntries(Object.entries(answers).filter(([questionId]) => questionIds.includes(questionId)));

  return {
    moduleId: value['moduleId'],
    questionIds,
    answers: validAnswers,
    currentIndex,
    startedAt,
    deadlineAt,
    status,
    completedAt,
  };
}

export function normalizeAppState(value: unknown, fallback: AppState): AppState {
  const record = isRecord(value) ? value : {};
  const coinBalance = nonNegativeInteger(record['coins'])
    ?? nonNegativeInteger(record['xp'])
    ?? fallback.coins
    ?? fallback.xp;
  const ownedStoreItems = record['ownedStoreItems'];
  const normalizedOwnedStoreItems = Array.isArray(ownedStoreItems)
    ? [...new Set(ownedStoreItems.filter(isString))]
    : fallback.ownedStoreItems ?? [];
  const equippedTheme = isString(record['equippedTheme'])
    ? record['equippedTheme']
    : fallback.equippedTheme;
  const equippedCelebration = isString(record['equippedCelebration'])
    ? record['equippedCelebration']
    : fallback.equippedCelebration;
  const nullableString = (key: string, defaultValue: string | null): string | null => {
    const entry = record[key];
    return entry === null || isString(entry) ? entry : defaultValue;
  };

  return {
    resumeModuleId: nullableString('resumeModuleId', fallback.resumeModuleId),
    currentQuestionId: nullableString('currentQuestionId', fallback.currentQuestionId),
    selectedModuleId: nullableString('selectedModuleId', fallback.selectedModuleId),
    studySectionId: nullableString('studySectionId', fallback.studySectionId),
    reviewQueue: normalizeStringRecord(record['reviewQueue'], fallback.reviewQueue),
    moduleProgress: normalizeProgressRecord(record['moduleProgress'], fallback.moduleProgress),
    answeredQuestions: normalizeAnswerRecord(record['answeredQuestions'], fallback.answeredQuestions),
    examSession: normalizeExamSession(record['examSession']),
    retryQuestionId: nullableString('retryQuestionId', fallback.retryQuestionId ?? null),
    ...(coinBalance !== undefined ? { coins: coinBalance, xp: coinBalance } : {}),
    ...(Array.isArray(ownedStoreItems) || fallback.ownedStoreItems !== undefined
      ? { ownedStoreItems: normalizedOwnedStoreItems }
      : {}),
    ...(equippedTheme !== undefined ? { equippedTheme } : {}),
    ...(equippedCelebration !== undefined ? { equippedCelebration } : {}),
    lastUpdatedAt: nullableString('lastUpdatedAt', fallback.lastUpdatedAt),
  };
}

export function serializeAppState(state: AppState, exportedAt = new Date().toISOString()): string {
  return JSON.stringify({
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt,
    data: state,
  }, null, 2);
}

export function parseAppStateExport(raw: string, fallback: AppState): AppState | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed['format'] !== EXPORT_FORMAT || parsed['version'] !== EXPORT_VERSION || !('data' in parsed)) {
      return null;
    }

    const data = parsed['data'];
    const normalized = normalizeAppState(data, fallback);
    if (
      isRecord(data)
      && 'examSession' in data
      && data['examSession'] !== null
      && normalized.examSession === null
    ) {
      return null;
    }

    return normalized;
  } catch {
    return null;
  }
}

function getMemoryStorage(): StorageLike {
  memoryFallbackActive = true;
  return {
    getItem: (key: string) => memoryStore.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memoryStore.set(key, value);
    },
    removeItem: (key: string) => {
      memoryStore.delete(key);
    },
  };
}

function getStorage(): StorageLike {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const storage = globalThis.localStorage;
      if (storage) {
        return {
          getItem: (key: string) => {
            try {
              return storage.getItem(key) ?? memoryStore.get(key) ?? null;
            } catch {
              memoryFallbackActive = true;
              return memoryStore.get(key) ?? null;
            }
          },
          setItem: (key: string, value: string) => {
            memoryStore.set(key, value);
            try {
              storage.setItem(key, value);
            } catch {
              memoryFallbackActive = true;
            }
          },
          removeItem: (key: string) => {
            memoryStore.delete(key);
            try {
              storage.removeItem(key);
            } catch {
              memoryFallbackActive = true;
            }
          },
        };
      }
    }
  } catch {
    return getMemoryStorage();
  }

  return getMemoryStorage();
}

export function isMemoryFallbackActive(): boolean {
  return memoryFallbackActive || unsupportedStorageKeys.size > 0;
}

export function loadAppState<T>(key: string, fallback: T, normalize: (value: unknown, fallback: T) => T): T {
  const raw = getStorage().getItem(key);

  if (!raw) {
    return fallback;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    let data = parsed;
    if (isRecord(parsed) && 'version' in parsed) {
      if (parsed['version'] !== STORAGE_VERSION || !('data' in parsed)) {
        unsupportedStorageKeys.add(key);
        return fallback;
      }

      unsupportedStorageKeys.delete(key);
      data = parsed['data'];
    }

    if (data === undefined) {
      return fallback;
    }

    return normalize(data, fallback);
  } catch {
    unsupportedStorageKeys.add(key);
    return fallback;
  }
}

export function saveAppState<T>(key: string, value: T): void {
  if (unsupportedStorageKeys.has(key)) return;

  const payload: StoredPayload<T> = {
    version: STORAGE_VERSION,
    data: value,
  };

  getStorage().setItem(key, JSON.stringify(payload));
}

export function removeAppState(key: string): void {
  unsupportedStorageKeys.delete(key);
  getStorage().removeItem(key);
}
