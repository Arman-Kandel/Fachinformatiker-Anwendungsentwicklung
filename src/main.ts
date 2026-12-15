import './styles.css';
import { getApprovedSourceUrl, getModuleCatalog, getModuleIndex, getModuleById, getQuizByModuleId } from './app/content-loader/content-loader';
import { isMemoryFallbackActive, loadAppState, normalizeAppState, parseAppStateExport, removeAppState, saveAppState, serializeAppState } from './app/storage/local-store';
import { escapeHtml, renderSimpleMarkdown } from './lib/html';
import { sound, confetti, triggerRewardPill } from './lib/juice';
import { transitionUiFlow } from './lib/ui-flow';
import type { UiFlowEvent, UiFlowState } from './lib/ui-flow';
import {
  DEFAULT_CELEBRATION_ID,
  DEFAULT_OWNED_STORE_ITEMS,
  DEFAULT_THEME_ID,
  getStoreItem,
  purchaseStoreItem,
  STORE_ITEMS,
} from './lib/store';
import featuresMarkdown from '../FEATURES.md?raw';
import versionsMarkdown from '../VERSIONS.md?raw';
import {
  answerExamQuestion,
  buildExamDeck,
  buildModuleOverview,
  buildModuleProgress,
  buildReviewQueue,
  buildStudyAgenda,
  computeAccuracy,
  expireExamSession,
  getExamRemainingSeconds,
  getExamResult,
  getMasteryLevel,
  getQuestionAnswerKey,
  getQuestionById,
  getQuestionDisplayOrder,
  isAnswerValidForQuestion,
  isQuestionAnswerCorrect,
  reconcileModuleProgress,
  startExamSession,
  updateModuleProgressForAnswer,
  validateModule,
} from './lib/learning';
import type { AppState, ExamSession, Module, ModuleOverview, ModuleProgress, ModuleSummary, Question, QuestionAnswer, StudyAgendaItem } from './types';

const STORAGE_KEY = 'ihk-lernplattform-state-v1';
const EXAM_SECONDS_PER_QUESTION = 90;
const MIN_EXAM_DURATION_SECONDS = 5 * 60;
const MAX_EXAM_DURATION_SECONDS = 20 * 60;
const MAX_STATE_IMPORT_BYTES = 1_000_000;
const MENU_SECTIONS = [
  { id: 'learning', label: 'Lernen' },
  { id: 'practice', label: 'Üben' },
  { id: 'store', label: 'Shop' },
  { id: 'profile', label: 'Profil' },
] as const;
type MenuSection = typeof MENU_SECTIONS[number]['id'];
const moduleCatalog = getModuleCatalog();
const moduleIndex: ModuleSummary[] = getModuleIndex();
const firstModule = moduleCatalog.find((module) => module.exam === 'AP2') ?? moduleCatalog[0];
const moduleById = new Map(moduleCatalog.map((module) => [module.moduleId, module]));

function readLegacyXp(): number {
  try {
    const storedXp = Number(localStorage.getItem('ihk-xp') ?? 0);
    return Number.isSafeInteger(storedXp) && storedXp >= 0 ? storedXp : 0;
  } catch {
    return 0;
  }
}

const initialCoins = readLegacyXp();

const defaultState: AppState = {
  resumeModuleId: firstModule?.moduleId ?? null,
  currentQuestionId: getQuizByModuleId(firstModule?.moduleId ?? '')?.questions[0]?.id ?? null,
  selectedModuleId: firstModule?.moduleId ?? null,
  studySectionId: firstModule?.sections[0]?.id ?? null,
  reviewQueue: {},
  moduleProgress: {},
  answeredQuestions: {},
  examSession: null,
  retryQuestionId: null,
  xp: initialCoins,
  coins: initialCoins,
  ownedStoreItems: [...DEFAULT_OWNED_STORE_ITEMS],
  equippedTheme: DEFAULT_THEME_ID,
  equippedCelebration: DEFAULT_CELEBRATION_ID,
  lastUpdatedAt: null,
};

function reconcileStateWithContent(candidate: AppState): AppState {
  const preferredModuleId = candidate.selectedModuleId ?? candidate.resumeModuleId;
  const selectedModule = (preferredModuleId ? moduleById.get(preferredModuleId) : undefined) ?? firstModule;
  if (!selectedModule) throw new Error('No module available');

  const validAnswers: Record<string, QuestionAnswer> = {};
  for (const [answerKey, answer] of Object.entries(candidate.answeredQuestions)) {
    const separator = answerKey.lastIndexOf('::');
    if (separator < 0) {
      validAnswers[answerKey] = answer;
      continue;
    }
    const moduleId = answerKey.slice(0, separator);
    const questionId = answerKey.slice(separator + 2);
    if (!moduleById.has(moduleId)) {
      validAnswers[answerKey] = answer;
      continue;
    }
    const question = getQuizByModuleId(moduleId)?.questions.find((entry) => entry.id === questionId);
    if (!question || isAnswerValidForQuestion(question, answer)) {
      validAnswers[answerKey] = answer;
    }
  }

  const moduleProgress: Record<string, ModuleProgress> = { ...candidate.moduleProgress };
  const reviewQueue: Record<string, string[]> = { ...candidate.reviewQueue };
  for (const module of moduleCatalog) {
    const questions = getQuizByModuleId(module.moduleId)?.questions ?? [];
    const existingProgress = candidate.moduleProgress[module.moduleId];
    const reconciledProgress = existingProgress
      ? reconcileModuleProgress(existingProgress, questions.length)
      : buildModuleProgress(module.moduleId, questions.length, 0, 0, '');
    const answered = questions.filter((question) =>
      validAnswers[getQuestionAnswerKey(module.moduleId, question.id)] !== undefined
    );
    const correct = answered.filter((question) =>
      isQuestionAnswerCorrect(question, validAnswers[getQuestionAnswerKey(module.moduleId, question.id)])
    ).length;
    moduleProgress[module.moduleId] = buildModuleProgress(
      module.moduleId,
      questions.length,
      Math.max(reconciledProgress.seen, answered.length),
      Math.max(reconciledProgress.correct, correct),
      reconciledProgress.lastPracticedAt,
    );
    reviewQueue[module.moduleId] = buildReviewQueue(questions, validAnswers, module.moduleId);
  }

  const selectedQuiz = getQuizByModuleId(selectedModule.moduleId);
  const selectedQuestions = selectedQuiz?.questions ?? [];
  const candidateModuleMatchesSelection = candidate.selectedModuleId === selectedModule.moduleId
    || (!candidate.selectedModuleId && candidate.resumeModuleId === selectedModule.moduleId);
  const currentQuestionIsValid = candidateModuleMatchesSelection
    && selectedQuestions.some((question) => question.id === candidate.currentQuestionId);
  const firstUnanswered = selectedQuestions.find((question) =>
    validAnswers[getQuestionAnswerKey(selectedModule.moduleId, question.id)] === undefined
  );
  const currentQuestionId = currentQuestionIsValid
    ? candidate.currentQuestionId
    : firstUnanswered?.id ?? selectedQuestions[0]?.id ?? null;
  const selectedSectionId = candidateModuleMatchesSelection
    && selectedModule.sections.some((section) => section.id === candidate.studySectionId)
    ? candidate.studySectionId
    : selectedModule.sections[0]?.id ?? null;

  let examSession = candidate.examSession ?? null;
  if (examSession) {
    const storedExamSession = examSession;
    const examQuestions = getQuizByModuleId(storedExamSession.moduleId)?.questions;
    const examQuestionsById = new Map((examQuestions ?? []).map((question) => [question.id, question]));
    if (examQuestions && storedExamSession.questionIds.every((questionId) => examQuestionsById.has(questionId))) {
      const validExamAnswers = Object.fromEntries(Object.entries(storedExamSession.answers).filter(([questionId, answer]) => {
        const question = examQuestionsById.get(questionId);
        return question !== undefined && storedExamSession.questionIds.includes(questionId)
          && isAnswerValidForQuestion(question, answer);
      }));
      const nextUnansweredIndex = storedExamSession.questionIds.findIndex((questionId) =>
        validExamAnswers[questionId] === undefined
      );
      examSession = {
        ...storedExamSession,
        answers: validExamAnswers,
        currentIndex: nextUnansweredIndex < 0 ? storedExamSession.questionIds.length : nextUnansweredIndex,
        status: storedExamSession.status === 'active' && nextUnansweredIndex < 0 ? 'completed' : storedExamSession.status,
        completedAt: storedExamSession.status === 'active' && nextUnansweredIndex < 0
          ? storedExamSession.completedAt ?? Date.now()
          : storedExamSession.completedAt,
      };
    }
  }

  const selectedReviewQueue = reviewQueue[selectedModule.moduleId] ?? [];
  const retryQuestionId = candidate.retryQuestionId && selectedReviewQueue.includes(candidate.retryQuestionId)
    ? candidate.retryQuestionId
    : null;
  const candidateCoins = candidate.coins ?? candidate.xp;
  const validCoins = typeof candidateCoins === 'number' && Number.isSafeInteger(candidateCoins) && candidateCoins >= 0
    ? candidateCoins
    : defaultState.coins ?? 0;
  const ownedStoreItems = [...new Set([
    ...DEFAULT_OWNED_STORE_ITEMS,
    ...(candidate.ownedStoreItems ?? []).filter((itemId) =>
      DEFAULT_OWNED_STORE_ITEMS.includes(itemId) || getStoreItem(itemId) !== undefined
    ),
  ])];
  const candidateTheme = candidate.equippedTheme ?? '';
  const candidateCelebration = candidate.equippedCelebration ?? '';
  const equippedTheme = ownedStoreItems.includes(candidateTheme)
    && (candidateTheme === DEFAULT_THEME_ID || getStoreItem(candidateTheme)?.category === 'theme')
    ? candidateTheme
    : DEFAULT_THEME_ID;
  const equippedCelebration = ownedStoreItems.includes(candidateCelebration)
    && (candidateCelebration === DEFAULT_CELEBRATION_ID || getStoreItem(candidateCelebration)?.category === 'celebration')
    ? candidateCelebration
    : DEFAULT_CELEBRATION_ID;

  return {
    ...candidate,
    resumeModuleId: selectedModule.moduleId,
    selectedModuleId: selectedModule.moduleId,
    currentQuestionId,
    studySectionId: selectedSectionId,
    answeredQuestions: validAnswers,
    reviewQueue,
    moduleProgress,
    examSession,
    retryQuestionId,
    xp: validCoins,
    coins: validCoins,
    ownedStoreItems,
    equippedTheme,
    equippedCelebration,
  };
}

const loadedState = loadAppState<AppState>(STORAGE_KEY, defaultState, normalizeAppState);
const state = reconcileStateWithContent(loadedState);
if (JSON.stringify(loadedState) !== JSON.stringify(state)) {
  saveAppState(STORAGE_KEY, state);
}
const app = document.querySelector('#app') as HTMLElement;
let examTimer: number | null = null;
let toastNotice = '';
let toastTimer: number | null = null;
let uiFlowState: UiFlowState = state.examSession?.status === 'active'
  ? 'exam-active'
  : state.examSession ? 'exam-result' : 'learning';
let activeStageTab: 'quiz' | 'theory' | 'sources' = 'quiz';
let activeLearningMenuView: 'modules' | 'agenda' = 'modules';
let activeSortMode: 'relevanz' | 'schwierigkeit' | 'fortschritt' | 'alphabetisch' = 'relevanz';
let activeModuleFilter: 'alle' | 'hoch' | 'offen' = 'alle';
let activeMenuSection: MenuSection | null = null;
let menuOpenTimer: number | null = null;
let menuCloseTimer: number | null = null;
let restoringMenuFocus = false;
let streak = 0;
let coins = state.coins ?? state.xp ?? 0;
let animateCoinBalance = false;
let coinAnimationFrom: number | null = null;
let coinAnimationFrame: number | null = null;
const answerDrafts = new Map<string, QuestionAnswer>();

function positionMenuPopover(button: HTMLButtonElement): void {
  const popover = button.parentElement?.querySelector<HTMLElement>('.menu-popover');
  if (!popover) return;

  const anchor = button.getBoundingClientRect();
  const viewportInset = window.innerWidth <= 700 ? 4 : 8;
  const popoverWidth = Math.max(0, Math.min(420, window.innerWidth - viewportInset * 2));
  const left = Math.max(
    viewportInset,
    Math.min(
      anchor.left + (anchor.width - popoverWidth) / 2,
      window.innerWidth - popoverWidth - viewportInset,
    ),
  );
  const anchorOffset = Math.max(
    8,
    Math.min(anchor.left + anchor.width / 2 - left, popoverWidth - 8),
  );
  const accent = window.getComputedStyle(button).getPropertyValue('--menu-segment-color').trim();

  popover.style.width = `${popoverWidth}px`;
  popover.style.left = `${left}px`;
  popover.style.top = `${anchor.bottom + 4}px`;
  popover.style.setProperty('--menu-popover-anchor', `${anchorOffset}px`);
  if (accent) popover.style.setProperty('--menu-popover-accent', accent);
}

function positionOpenMenuPopovers(): void {
  app.querySelectorAll<HTMLButtonElement>('[data-menu-section]').forEach((button) => {
    if (button.parentElement?.matches(':hover, :focus-within, .is-open')) {
      positionMenuPopover(button);
    }
  });
}

function clearMenuOpenTimer(): void {
  if (menuOpenTimer === null) return;
  window.clearTimeout(menuOpenTimer);
  menuOpenTimer = null;
}

function clearMenuCloseTimer(): void {
  if (menuCloseTimer === null) return;
  window.clearTimeout(menuCloseTimer);
  menuCloseTimer = null;
}

function clearMenuTimers(): void {
  clearMenuOpenTimer();
  clearMenuCloseTimer();
}

function setActiveMenuSection(section: MenuSection | null): void {
  activeMenuSection = section;
  app.querySelectorAll<HTMLButtonElement>('[data-menu-section]').forEach((button) => {
    const isOpen = button.dataset['menuSection'] === section;
    button.setAttribute('aria-expanded', String(isOpen));
    button.parentElement?.classList.toggle('is-open', isOpen);
    if (isOpen) positionMenuPopover(button);
  });
}

function scheduleMenuOpen(section: MenuSection): void {
  clearMenuCloseTimer();
  if (activeMenuSection === section) return;
  clearMenuOpenTimer();
  menuOpenTimer = window.setTimeout(() => {
    menuOpenTimer = null;
    setActiveMenuSection(section);
  }, 100);
}

function scheduleMenuClose(): void {
  clearMenuOpenTimer();
  clearMenuCloseTimer();
  if (activeMenuSection === null) return;

  menuCloseTimer = window.setTimeout(() => {
    menuCloseTimer = null;
    if (app.querySelector('.menu-segment-container:hover, .menu-segment-container:focus-within')) return;
    setActiveMenuSection(null);
  }, 220);
}

window.addEventListener('resize', positionOpenMenuPopovers);
document.addEventListener('pointerdown', (event) => {
  const menuBar = app.querySelector('.menu-bar');
  if (event.target instanceof Node && menuBar?.contains(event.target)) return;
  clearMenuTimers();
  setActiveMenuSection(null);
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || activeMenuSection === null) return;
  const activeSection = activeMenuSection;
  const trigger = Array.from(app.querySelectorAll<HTMLButtonElement>('[data-menu-section]'))
    .find((button) => button.dataset['menuSection'] === activeSection);
  clearMenuTimers();
  setActiveMenuSection(null);
  if (trigger && document.activeElement !== trigger) {
    restoringMenuFocus = true;
    trigger.focus();
    restoringMenuFocus = false;
  }
});

function transitionUi(event: UiFlowEvent): boolean {
  const nextState = transitionUiFlow(uiFlowState, event);
  if (!nextState) return false;
  uiFlowState = nextState;
  return true;
}

function restoreUiFlowFromState(): void {
  uiFlowState = state.examSession?.status === 'active'
    ? 'exam-active'
    : state.examSession ? 'exam-result' : 'learning';
}

function createDefaultState(): AppState {
  return {
    ...defaultState,
    reviewQueue: {},
    moduleProgress: {},
    answeredQuestions: {},
    examSession: null,
  };
}

function safePercentWidth(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

function showToast(msg: string): void {
  toastNotice = msg;
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastNotice = '';
    const el = document.querySelector('.toast-notice');
    if (el) el.remove();
  }, 3200);
  render();
}

function getOwnedStoreItems(): string[] {
  return state.ownedStoreItems ?? [...DEFAULT_OWNED_STORE_ITEMS];
}

function formatCoins(value: number): string {
  return new Intl.NumberFormat('de-DE').format(value);
}

function awardCoins(gain: number, streakCount: number, originX: number, originY: number): void {
  coinAnimationFrom ??= coins;
  coins += gain;
  state.coins = coins;
  state.xp = coins;
  animateCoinBalance = true;
  sound.playSuccess(streakCount);

  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const celebration = state.equippedCelebration ?? DEFAULT_CELEBRATION_ID;
    if (celebration === 'celebration-prism') confetti.burst(originX, originY, 55);
    if (celebration === 'celebration-gold-rain') confetti.coinBurst(originX, originY, 32);
    else confetti.coinBurst(originX, originY, celebration === 'celebration-prism' ? 22 : 14);
  }

  triggerRewardPill(`+${formatCoins(gain)} Münzen${streakCount > 1 ? ` · Serie x${streakCount}` : ''}`, originX, originY);
}

function ensureModuleState(moduleId: string): void {
  getModuleProgress(moduleId);
}

function getModuleProgress(moduleId: string): ModuleProgress {
  const module = getModuleById(moduleId);
  const quiz = getQuizByModuleId(moduleId);
  if (!module || !quiz) {
    throw new Error(`Modulinhalte fehlen für ${moduleId}`);
  }

  const existing = state.moduleProgress[moduleId];
  if (!existing) {
    const initialProgress = buildModuleProgress(moduleId, quiz.questions.length, 0, 0, new Date().toISOString());
    state.moduleProgress[moduleId] = initialProgress;
    return initialProgress;
  }

  const progress = reconcileModuleProgress(existing, quiz.questions.length);
  state.moduleProgress[moduleId] = progress;
  return progress;
}

function getSelectedModule(): Module {
  const selectedId = state.selectedModuleId ?? firstModule?.moduleId ?? null;
  if (!selectedId) throw new Error('No module available');

  const selectedModule = getModuleById(selectedId);
  if (!selectedModule) throw new Error(`Module not found: ${selectedId}`);

  return selectedModule;
}

function getCurrentQuiz() {
  const selectedModule = getSelectedModule();
  const quiz = getQuizByModuleId(selectedModule.moduleId);
  return quiz ?? { quizId: selectedModule.moduleId, title: selectedModule.title, questions: [] };
}

function getCurrentProgress(): ModuleProgress {
  const selectedModule = getSelectedModule();
  return getModuleProgress(selectedModule.moduleId);
}

function getCurrentReviewQueue(): string[] {
  const selectedModule = getSelectedModule();
  const currentQuiz = getCurrentQuiz();
  const persistedQueue = state.reviewQueue[selectedModule.moduleId] ?? [];
  const derivedQueue = buildReviewQueue(currentQuiz.questions, state.answeredQuestions, selectedModule.moduleId);
  const validQueue = [...new Set([...derivedQueue, ...persistedQueue])].filter((questionId) =>
    currentQuiz.questions.some((question) => question.id === questionId)
  );

  state.reviewQueue[selectedModule.moduleId] = validQueue;
  return validQueue;
}

function getStudyAgenda(): StudyAgendaItem[] {
  const questionIdsByModule: Record<string, string[]> = {};
  const reviewQueues: Record<string, string[]> = {};

  for (const module of moduleCatalog) {
    const questions = getQuizByModuleId(module.moduleId)?.questions ?? [];
    getModuleProgress(module.moduleId);
    questionIdsByModule[module.moduleId] = questions.map((question) => question.id);
    reviewQueues[module.moduleId] = [...new Set([
      ...buildReviewQueue(questions, state.answeredQuestions, module.moduleId),
      ...(state.reviewQueue[module.moduleId] ?? []),
    ])].filter((id) => questions.some((question) => question.id === id));
  }

  return buildStudyAgenda(moduleCatalog, questionIdsByModule, reviewQueues, state.answeredQuestions, 3, state.moduleProgress);
}

function selectModule(moduleId: string, nextQuestionId: string | null = null): void {
  const module = getModuleById(moduleId);
  if (!module) return;

  const questions = getQuizByModuleId(moduleId)?.questions ?? [];
  const firstUnanswered = questions.find((question) =>
    state.answeredQuestions[getQuestionAnswerKey(moduleId, question.id)] === undefined
  );
  const targetQuestion = (nextQuestionId
    ? questions.find((question) => question.id === nextQuestionId)
    : undefined) ?? firstUnanswered ?? questions[0];
  state.selectedModuleId = module.moduleId;
  state.resumeModuleId = module.moduleId;
  state.studySectionId = module.sections[0]?.id ?? null;
  state.currentQuestionId = targetQuestion?.id ?? null;
  state.retryQuestionId = null;
  ensureModuleState(module.moduleId);
}

function openAgendaItem(item: StudyAgendaItem): void {
  if (!transitionUi('open-agenda')) return;
  const module = getModuleById(item.moduleId);
  if (!module) return;

  selectModule(item.moduleId, item.questionId);
  state.retryQuestionId = item.kind === 'review' ? item.questionId : null;
  state.studySectionId = module.sections[0]?.id ?? null;
  activeStageTab = 'quiz';
  activeMenuSection = null;
  saveCurrentState();
  sound.playClick();
  render();
}

function getCurrentSection() {
  const selectedModule = getSelectedModule();
  const section = selectedModule.sections.find((item) => item.id === state.studySectionId) ?? selectedModule.sections[0] ?? null;

  if (section) {
    state.studySectionId = section.id;
  }

  return section;
}

function renderSourceRefs(sourceRefs: Array<{ sourceId: string; quote: string; section: string; type?: string }>): string {
  return sourceRefs
    .map((ref) => {
      const sourceUrl = getApprovedSourceUrl(ref.sourceId);
      const sourceLink = sourceUrl
        ? `<a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">Originalquelle öffnen ↗</a>`
        : '<span>Quelle nicht im Register</span>';

      return `
        <li>
          <strong>${escapeHtml(ref.sourceId)} · ${escapeHtml(ref.section)}</strong>
          <p>"${escapeHtml(ref.quote)}"</p>
          ${sourceLink}
        </li>
      `;
    })
    .join('');
}

function renderModuleCard(item: ModuleSummary): string {
  const active = item.moduleId === state.selectedModuleId;
  const sourceModule = getModuleById(item.moduleId);
  const overview = buildModuleOverview(moduleCatalog, state.moduleProgress).find((entry) => entry.moduleId === item.moduleId) ?? {
    moduleId: item.moduleId,
    title: item.title,
    exam: sourceModule?.exam ?? 'AP1',
    difficulty: sourceModule?.difficulty ?? item.difficulty,
    percent: 0,
    mastery: 'starter',
    status: 'not-started',
  } satisfies ModuleOverview;

  return `
    <button class="module-card ${active ? 'active' : ''}" type="button" data-module-id="${escapeHtml(item.moduleId)}" ${state.examSession ? 'disabled' : ''}>
      <div class="module-topline">
        <span class="module-tag">${escapeHtml(item.exam)}</span>
        <span class="module-tag">${escapeHtml(item.difficulty)}</span>
        <span class="module-time">${escapeHtml(item.estimatedMinutes)} min</span>
        <span class="module-relevance relevance-${item.examRelevance}">
          <span class="relevance-dot" aria-hidden="true"></span>
          ${escapeHtml(item.examRelevance)}
        </span>
      </div>
      <strong>${escapeHtml(item.title)}</strong>
      <small>${escapeHtml(overview.mastery.toUpperCase())} · ${escapeHtml(overview.percent)}%</small>
      <div class="mini-progress">
        <span style="width: ${safePercentWidth(overview.percent)}%"></span>
      </div>
    </button>
  `;
}

function getSortedModuleIndex(): ModuleSummary[] {
  const filtered = moduleIndex.filter((item) => {
    if (activeModuleFilter === 'hoch') return item.examRelevance === 'hoch';
    if (activeModuleFilter === 'offen') return getModuleProgress(item.moduleId).status !== 'completed';
    return true;
  });

  const relevanceOrder = { hoch: 0, mittel: 1, niedrig: 2 };
  const difficultyOrder: Record<string, number> = { schwer: 0, mittel: 1, leicht: 2 };

  return filtered.sort((left, right) => {
    const examPriority = Number(right.exam === 'AP2') - Number(left.exam === 'AP2');
    if (examPriority !== 0) return examPriority;
    if (activeSortMode === 'relevanz') {
      return relevanceOrder[left.examRelevance] - relevanceOrder[right.examRelevance]
        || left.title.localeCompare(right.title, 'de');
    }
    if (activeSortMode === 'schwierigkeit') {
      return (difficultyOrder[left.difficulty] ?? Number.MAX_SAFE_INTEGER)
        - (difficultyOrder[right.difficulty] ?? Number.MAX_SAFE_INTEGER)
        || left.title.localeCompare(right.title, 'de');
    }
    if (activeSortMode === 'fortschritt') {
      const leftProgress = getModuleProgress(left.moduleId);
      const rightProgress = getModuleProgress(right.moduleId);
      const leftPercent = leftProgress.total > 0 ? leftProgress.seen / leftProgress.total : 0;
      const rightPercent = rightProgress.total > 0 ? rightProgress.seen / rightProgress.total : 0;
      const progressDifference = leftPercent - rightPercent;
      return progressDifference || left.title.localeCompare(right.title, 'de');
    }
    return left.title.localeCompare(right.title, 'de');
  });
}

function getAnswerDraftKey(mode: 'practice' | 'exam', moduleId: string, questionId: string): string {
  return `${mode}:${moduleId}::${questionId}`;
}

function renderQuestionInputs(
  question: Question,
  moduleId: string,
  mode: 'practice' | 'exam',
  answer: QuestionAnswer | undefined,
  locked: boolean,
): string {
  const questionId = escapeHtml(question.id);
  const moduleKey = escapeHtml(moduleId);
  const isExam = mode === 'exam';
  const answerAttribute = isExam ? 'data-exam-answer' : 'data-answer-index';

  switch (question.type) {
    case undefined:
    case 'single-choice':
    case 'true-false':
      return `
        <div class="options-grid">
          ${getQuestionDisplayOrder(question.id, question.options.length)
            .map((optionIndex, displayIndex) => `
              <button
                type="button"
                class="answer-option ${!isExam && answer !== undefined && optionIndex === question.correctIndex ? 'correct' : ''} ${!isExam && answer === optionIndex && answer !== question.correctIndex ? 'incorrect' : ''}"
                ${answerAttribute}="${optionIndex}"
                data-question-id="${questionId}"
                ${locked ? 'disabled' : ''}
              >
                <span>${String.fromCharCode(65 + displayIndex)}</span>
                <span>${escapeHtml(question.options[optionIndex] ?? '')}</span>
              </button>
            `)
            .join('')}
        </div>
      `;
    case 'multiple-select': {
      const selectedIndices = Array.isArray(answer) ? answer : [];
      return `
        <div class="options-grid">
          ${getQuestionDisplayOrder(question.id, question.options.length)
            .map((optionIndex, displayIndex) => `
              <label class="answer-choice ${!isExam && answer !== undefined && question.correctIndices.includes(optionIndex) ? 'correct' : ''} ${!isExam && answer !== undefined && selectedIndices.includes(optionIndex) && !question.correctIndices.includes(optionIndex) ? 'incorrect' : ''}">
                <input type="checkbox" data-answer-mode="${mode}" data-question-id="${questionId}" data-module-id="${moduleKey}" data-multiple-choice-index="${optionIndex}" ${selectedIndices.includes(optionIndex) ? 'checked' : ''} ${locked ? 'disabled' : ''}>
                <span class="answer-key">${String.fromCharCode(65 + displayIndex)}</span>
                <span>${escapeHtml(question.options[optionIndex] ?? '')}</span>
              </label>
            `)
            .join('')}
        </div>
        <button type="button" class="primary" data-submit-answer="${mode}" data-question-id="${questionId}" data-module-id="${moduleKey}" ${locked ? 'disabled' : ''}>Antwort prüfen</button>
      `;
    }
    case 'short-answer':
      return `
        <div class="short-answer-controls">
          <input type="text" data-answer-mode="${mode}" data-question-id="${questionId}" data-module-id="${moduleKey}" data-short-answer maxlength="200" value="${escapeHtml(typeof answer === 'string' ? answer : '')}" aria-label="Antwort eingeben" ${locked ? 'disabled' : ''}>
          <button type="button" class="primary" data-submit-answer="${mode}" data-question-id="${questionId}" data-module-id="${moduleKey}" ${locked ? 'disabled' : ''}>Antwort prüfen</button>
        </div>
      `;
    case 'ordering': {
      const draftKey = getAnswerDraftKey(mode, moduleId, question.id);
      const draftOrder = answerDrafts.get(draftKey);
      const itemOrder = Array.isArray(answer)
        ? answer
        : Array.isArray(draftOrder) ? draftOrder : getQuestionDisplayOrder(question.id, question.items.length);
      return `
        <ol class="ordering-list">
          ${itemOrder.map((itemIndex, position) => `
            <li>
              <span>${escapeHtml(question.items[itemIndex] ?? '')}</span>
              <div>
                <button type="button" data-order-move="${mode}" data-module-id="${moduleKey}" data-question-id="${questionId}" data-order-position="${position}" data-order-direction="-1" aria-label="Nach oben" ${locked || position === 0 ? 'disabled' : ''}>↑</button>
                <button type="button" data-order-move="${mode}" data-module-id="${moduleKey}" data-question-id="${questionId}" data-order-position="${position}" data-order-direction="1" aria-label="Nach unten" ${locked || position === itemOrder.length - 1 ? 'disabled' : ''}>↓</button>
              </div>
            </li>
          `).join('')}
        </ol>
        <button type="button" class="primary" data-submit-answer="${mode}" data-question-id="${questionId}" data-module-id="${moduleKey}" ${locked ? 'disabled' : ''}>Reihenfolge prüfen</button>
      `;
    }
    default:
      throw new Error('Unsupported question type');
  }
}

function renderAnswerSummary(question: Question, answer: QuestionAnswer | undefined): string {
  if (answer === undefined) return 'Keine Antwort';

  switch (question.type) {
    case undefined:
    case 'single-choice':
    case 'true-false':
      return typeof answer === 'number' ? question.options[answer] ?? 'Ungültige Antwort' : 'Ungültige Antwort';
    case 'multiple-select':
      return Array.isArray(answer)
        ? answer.map((index) => question.options[index] ?? 'Ungültige Auswahl').join(', ') || 'Keine Auswahl'
        : 'Ungültige Antwort';
    case 'short-answer':
      return typeof answer === 'string' ? answer : 'Ungültige Antwort';
    case 'ordering':
      return Array.isArray(answer)
        ? answer.map((index) => question.items[index] ?? 'Ungültige Position').join(' → ')
        : 'Ungültige Antwort';
    default:
      throw new Error('Unsupported question type');
  }
}

function renderCorrectAnswerSummary(question: Question): string {
  switch (question.type) {
    case undefined:
    case 'single-choice':
    case 'true-false':
      return question.options[question.correctIndex] ?? '';
    case 'multiple-select':
      return question.correctIndices.map((index) => question.options[index] ?? '').join(', ');
    case 'short-answer':
      return question.acceptedAnswers[0] ?? '';
    case 'ordering':
      return question.correctOrder.map((index) => question.items[index] ?? '').join(' → ');
    default:
      throw new Error('Unsupported question type');
  }
}

function renderQuestion(question: Question): string {
  const selectedModule = getSelectedModule();
  const currentQuiz = getCurrentQuiz();
  const selectedAnswer = state.answeredQuestions[getQuestionAnswerKey(selectedModule.moduleId, question.id)];
  const isAnswered = selectedAnswer !== undefined;
  const isRetrying = state.retryQuestionId === question.id;
  const showResult = isAnswered && !isRetrying;
  const canRetry = (state.reviewQueue[selectedModule.moduleId] ?? []).includes(question.id);
  const isCorrect = showResult && isQuestionAnswerCorrect(question, selectedAnswer);
  const practiceDraft = answerDrafts.get(getAnswerDraftKey('practice', selectedModule.moduleId, question.id));
  const inputAnswer = isRetrying || !isAnswered ? practiceDraft : selectedAnswer;

  const currentIndex = currentQuiz.questions.findIndex((q) => q.id === question.id);
  const hasNextQuestion = currentIndex >= 0 && currentIndex < currentQuiz.questions.length - 1;

  return `
    <div class="quiz-wrapper">
      <div class="quiz-stepper">
        <span>Frage ${currentIndex + 1} von ${currentQuiz.questions.length}</span>
        <div class="stepper-dots">
          ${currentQuiz.questions
            .map((q) => {
              const ansKey = getQuestionAnswerKey(selectedModule.moduleId, q.id);
              const ans = state.answeredQuestions[ansKey];
              let statusClass = '';
              if (q.id === question.id) statusClass = 'active';
              else if (ans !== undefined) statusClass = isQuestionAnswerCorrect(q, ans) ? 'done' : 'wrong';
              return `<span class="step-dot ${statusClass}"></span>`;
            })
            .join('')}
        </div>
        <span class="pill">${escapeHtml(question.id.toUpperCase())}</span>
      </div>

      <div class="question-box ${showResult ? (isCorrect ? 'celebrate-glow' : 'shake-animation') : ''}">
        <div class="question-prompt">${escapeHtml(question.question)}</div>
        ${renderQuestionInputs(question, selectedModule.moduleId, 'practice', inputAnswer, isAnswered && !isRetrying)}

        ${showResult ? `
          <div class="result-feedback-card ${isCorrect ? 'correct-feedback' : 'incorrect-feedback'}">
            <div class="feedback-headline">
              <strong>${isCorrect ? '✨ Fantastisch! Richtig beantwortet' : '💡 Nicht ganz richtig'}</strong>
              ${isCorrect ? `<span class="pill" style="border-color: var(--green); color: var(--green);">+${formatCoins(50 * Math.max(1, streak))} Münzen</span>` : ''}
            </div>
            ${!isCorrect ? `<p class="feedback-text">Deine Antwort: ${escapeHtml(renderAnswerSummary(question, selectedAnswer))}<br>Korrekt: ${escapeHtml(renderCorrectAnswerSummary(question))}</p>` : ''}
            <p class="feedback-text">${escapeHtml(question.explanation)}</p>
            <div class="feedback-actions">
              ${hasNextQuestion ? `<button type="button" class="primary" data-action="next-question">Nächste Frage →</button>` : `<button type="button" data-action="show-modules">Weitere Module →</button>`}
              ${canRetry ? `<button type="button" data-review-retry="${escapeHtml(question.id)}">Erneut beantworten ↺</button>` : ''}
            </div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

function formatExamTime(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function renderExamSession(session: ExamSession): string {
  const module = getModuleById(session.moduleId);
  const quiz = getQuizByModuleId(session.moduleId);
  if (!module || !quiz) {
    return `
      <div class="exam-view-wrapper">
        <p>Diese Prüfung kann nicht mehr geladen werden.</p>
        <button type="button" data-action="close-exam">Schließen</button>
      </div>
    `;
  }

  if (session.status === 'active') {
    const questionId = session.questionIds[session.currentIndex];
    const question = quiz.questions.find((item) => item.id === questionId);
    if (!question) {
      return `
        <div class="exam-view-wrapper">
          <p>Die aktuelle Prüfungsfrage fehlt im Inhalt.</p>
          <button type="button" data-action="close-exam">Prüfung beenden</button>
        </div>
      `;
    }

    const remaining = getExamRemainingSeconds(session, Date.now());
    return `
      <div class="exam-view-wrapper">
        <div class="exam-timer-bar">
          <div>
            <span class="pill" style="border-color: var(--green); color: var(--green);">Prüfung läuft</span>
            <strong style="margin-left: 8px;">${escapeHtml(module.title)}</strong>
            <span class="exam-wallet">🪙 ${formatCoins(coins)}</span>
          </div>
          <div class="exam-timer-clock" data-exam-timer>${escapeHtml(formatExamTime(remaining))}</div>
          <button type="button" data-action="close-exam">Abbrechen</button>
        </div>

        <div class="quiz-stepper">
          <span>Frage ${session.currentIndex + 1} von ${session.questionIds.length}</span>
          <div class="mini-progress" style="width: 140px;">
            <span style="width: ${safePercentWidth((session.currentIndex / session.questionIds.length) * 100)}%"></span>
          </div>
        </div>

        <div class="question-box">
          <div class="question-prompt">${escapeHtml(question.question)}</div>
          ${renderQuestionInputs(question, session.moduleId, 'exam', undefined, false)}
        </div>
      </div>
    `;
  }

  const result = getExamResult(session, quiz.questions);
  return `
    <div class="exam-view-wrapper">
      <div class="exam-result-hero">
        <span class="pill">${escapeHtml(session.status === 'expired'
          ? 'Zeit abgelaufen'
          : result.percent >= 60 ? 'Prüfung bestanden' : 'Nicht bestanden')}</span>
        <div class="exam-score-big">${escapeHtml(result.percent)}%</div>
        <p style="margin: 0; color: #e0d4ff;">${escapeHtml(result.correct)} von ${escapeHtml(result.total)} Fragen richtig</p>
        <button type="button" class="primary" data-action="close-exam" style="margin-top: 10px;">Zurück zum Lernbereich</button>
      </div>

      <div class="sidebar-scrollable" style="flex: 1;">
        ${session.questionIds
          .map((questionId, index) => {
            const question = quiz.questions.find((item) => item.id === questionId);
            if (!question) return '';
            const answer = session.answers[questionId];
            const isCorrect = isQuestionAnswerCorrect(question, answer);
            return `
              <div class="result-feedback-card ${isCorrect ? 'correct-feedback' : 'incorrect-feedback'}">
                <div class="feedback-headline">
                  <strong>${index + 1}. ${escapeHtml(question.question)}</strong>
                  <span class="pill">${isCorrect ? 'Richtig' : 'Falsch'}</span>
                </div>
                <p class="feedback-text">Deine Antwort: ${escapeHtml(renderAnswerSummary(question, answer))}</p>
                <p class="feedback-text" style="color: var(--green);">Korrekt: ${escapeHtml(renderCorrectAnswerSummary(question))}</p>
                <p class="feedback-text">${escapeHtml(question.explanation)}</p>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function saveCurrentState(): void {
  state.lastUpdatedAt = new Date().toISOString();
  saveAppState(STORAGE_KEY, state);
}

function readSubmittedAnswer(
  question: Question,
  root: Element,
  mode: 'practice' | 'exam',
  moduleId: string,
): QuestionAnswer | null {
  switch (question.type) {
    case undefined:
    case 'single-choice':
    case 'true-false':
      return null;
    case 'multiple-select': {
      const selected = [...root.querySelectorAll<HTMLInputElement>('[data-multiple-choice-index]')]
        .filter((input) => input.checked)
        .map((input) => Number(input.dataset['multipleChoiceIndex']));
      return selected.length > 0 && selected.every(Number.isSafeInteger) ? selected : null;
    }
    case 'short-answer': {
      const input = root.querySelector<HTMLInputElement>('[data-short-answer]');
      const answer = input?.value.trim();
      return answer ? answer : null;
    }
    case 'ordering':
      {
        const draft = answerDrafts.get(getAnswerDraftKey(mode, moduleId, question.id));
        return Array.isArray(draft) ? draft : getQuestionDisplayOrder(question.id, question.items.length);
      }
    default:
      throw new Error('Unsupported question type');
  }
}

function savePracticeAnswer(question: Question, answer: QuestionAnswer, event?: Event): void {
  if (
    uiFlowState !== 'learning'
    || state.currentQuestionId !== question.id
    || !isAnswerValidForQuestion(question, answer)
  ) return;
  const selectedModule = getSelectedModule();
  const nextProgress = getCurrentProgress();
  const answerKey = getQuestionAnswerKey(selectedModule.moduleId, question.id);
  const previousAnswer = state.answeredQuestions[answerKey];
  const isRetry = state.retryQuestionId === question.id;
  if (previousAnswer !== undefined && !isRetry) return;

  const isCorrect = isQuestionAnswerCorrect(question, answer);
  state.answeredQuestions[answerKey] = answer;
  state.retryQuestionId = null;
  answerDrafts.delete(getAnswerDraftKey('practice', selectedModule.moduleId, question.id));

  const moduleReviewQueue = state.reviewQueue[selectedModule.moduleId] ?? [];
  const nextReviewQueue = moduleReviewQueue.filter((id) => id !== question.id);

  if (!isCorrect) {
    nextReviewQueue.push(question.id);
    streak = 0;
    sound.playWrong();
  } else {
    streak++;
    const gain = 50 * streak;
    const mouseEvent = event instanceof MouseEvent ? event : null;
    const originX = mouseEvent?.clientX || window.innerWidth / 2;
    const originY = mouseEvent?.clientY || window.innerHeight / 2;
    awardCoins(gain, streak, originX, originY);
  }

  state.reviewQueue[selectedModule.moduleId] = [...new Set(nextReviewQueue)];
  state.moduleProgress[selectedModule.moduleId] = updateModuleProgressForAnswer(
    nextProgress,
    previousAnswer,
    answer,
    question,
    new Date().toISOString(),
  );

  saveCurrentState();
  render();
}

function saveExamAnswer(session: ExamSession, question: Question, answer: QuestionAnswer): void {
  if (
    uiFlowState !== 'exam-active'
    || state.examSession !== session
    || session.questionIds[session.currentIndex] !== question.id
    || !isAnswerValidForQuestion(question, answer)
  ) return;
  const updatedSession = answerExamQuestion(session, question.id, answer, Date.now());
  if (updatedSession === session) return;
  state.examSession = updatedSession;
  answerDrafts.delete(getAnswerDraftKey('exam', session.moduleId, question.id));
  if (updatedSession.status === 'completed') transitionUi('complete-exam');
  else if (updatedSession.status === 'expired') transitionUi('expire-exam');
  saveCurrentState();

  if (updatedSession.status === 'completed') {
    const quiz = getQuizByModuleId(session.moduleId);
    const result = quiz ? getExamResult(updatedSession, quiz.questions) : null;
    if (result && result.percent >= 60) {
      sound.playFanfare();
      confetti.burst(window.innerWidth / 2, window.innerHeight * 0.4, 70);
      showToast(`Prüfung mit ${result.percent}% bestanden! 🏆`);
    }
  }
  render();
}

async function restoreStateFromFile(file: File): Promise<void> {
  if (!transitionUi('import-state')) return;
  if (file.size > MAX_STATE_IMPORT_BYTES) {
    showToast('Datei ist zu groß (> 1MB).');
    return;
  }

  let raw: string;
  try {
    raw = await file.text();
  } catch {
    showToast('Datei konnte nicht gelesen werden.');
    return;
  }

  if (!transitionUi('import-state')) {
    showToast('Beende zuerst die laufende Prüfung.');
    return;
  }
  const parsedState = parseAppStateExport(raw, defaultState);
  if (!parsedState) {
    showToast('Ungültiges Format.');
    return;
  }

  const rawSelectedModuleId = parsedState.selectedModuleId ?? parsedState.resumeModuleId;
  const importedModule = rawSelectedModuleId ? getModuleById(rawSelectedModuleId) : firstModule;
  const importedQuiz = importedModule ? getQuizByModuleId(importedModule.moduleId) : undefined;
  const validSelection = (!parsedState.selectedModuleId || getModuleById(parsedState.selectedModuleId) !== undefined)
    && (!parsedState.resumeModuleId || getModuleById(parsedState.resumeModuleId) !== undefined);
  const validQuestion = !parsedState.currentQuestionId
    || importedQuiz?.questions.some((question) => question.id === parsedState.currentQuestionId) === true;
  const validSection = !parsedState.studySectionId
    || importedModule?.sections.some((section) => section.id === parsedState.studySectionId) === true;
  const importedExamModule = parsedState.examSession ? getModuleById(parsedState.examSession.moduleId) : undefined;
  const importedExamQuiz = importedExamModule ? getQuizByModuleId(importedExamModule.moduleId) : undefined;
  const validExam = !parsedState.examSession || (importedExamQuiz !== undefined
    && parsedState.examSession.questionIds.every((questionId) => importedExamQuiz.questions.some((question) => question.id === questionId)));

  if (!validSelection || !validQuestion || !validSection || !validExam) {
    showToast('Inhalte in dieser Version nicht verfügbar.');
    return;
  }
  const imported = reconcileStateWithContent(parsedState);

  if (!window.confirm('Aktuelle Daten mit importiertem Stand überschreiben?')) {
    return;
  }

  Object.assign(state, imported);
  coins = imported.coins ?? imported.xp ?? 0;
  streak = 0;
  answerDrafts.clear();
  restoreUiFlowFromState();
  activeStageTab = 'quiz';
  saveCurrentState();
  sound.playSuccess(2);
  showToast('Lernstand erfolgreich importiert! 📂');
}

function downloadCurrentState(): void {
  saveCurrentState();
  const blob = new Blob([serializeAppState(state)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `ihk-lernplattform-state-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  sound.playClick();
  showToast('Lernstand als JSON exportiert! 💾');
}

function render(): void {
  clearMenuTimers();
  if (coinAnimationFrame !== null) {
    window.cancelAnimationFrame(coinAnimationFrame);
    coinAnimationFrame = null;
  }
  const coinCountFrom = coinAnimationFrom;
  coinAnimationFrom = null;
  const pulseCoinBalance = animateCoinBalance;
  animateCoinBalance = false;
  if (examTimer !== null) {
    window.clearInterval(examTimer);
    examTimer = null;
  }

  const storedExamSession = state.examSession ?? null;
  if (storedExamSession?.status === 'active' && Date.now() >= storedExamSession.deadlineAt) {
    state.examSession = expireExamSession(storedExamSession, Date.now());
    transitionUi('expire-exam');
    saveCurrentState();
  }

  const examSession = state.examSession ?? null;
  const selectedModule = getSelectedModule();
  const currentQuiz = getCurrentQuiz();
  const currentSection = getCurrentSection();
  const validationErrors = validateModule(selectedModule);
  moduleCatalog.forEach((module) => getModuleProgress(module.moduleId));
  const progress = getCurrentProgress();
  const reviewQueue = getCurrentReviewQueue();
  const studyAgenda = getStudyAgenda();
  const sortedModuleIndex = getSortedModuleIndex();
  const currentQuestion = getQuestionById(currentQuiz.questions, state.currentQuestionId);
  const mastery = getMasteryLevel(progress);
  ensureModuleState(selectedModule.moduleId);

  const ownedStoreItems = getOwnedStoreItems();
  document.documentElement.dataset['storeTheme'] = state.equippedTheme ?? DEFAULT_THEME_ID;
  const moduleListView = `
    <div class="sidebar-controls">
      <label>
        <span>Sortieren</span>
        <select data-sort-mode aria-label="Module sortieren">
          <option value="relevanz" ${activeSortMode === 'relevanz' ? 'selected' : ''}>Prüfungsrelevanz</option>
          <option value="schwierigkeit" ${activeSortMode === 'schwierigkeit' ? 'selected' : ''}>Schwierigkeit</option>
          <option value="fortschritt" ${activeSortMode === 'fortschritt' ? 'selected' : ''}>Fortschritt</option>
          <option value="alphabetisch" ${activeSortMode === 'alphabetisch' ? 'selected' : ''}>Alphabetisch</option>
        </select>
      </label>
      <label>
        <span>Filter</span>
        <select data-module-filter aria-label="Module filtern">
          <option value="alle" ${activeModuleFilter === 'alle' ? 'selected' : ''}>Alle</option>
          <option value="hoch" ${activeModuleFilter === 'hoch' ? 'selected' : ''}>Hohe Relevanz</option>
          <option value="offen" ${activeModuleFilter === 'offen' ? 'selected' : ''}>Nicht abgeschlossen</option>
        </select>
      </label>
    </div>
    <div class="sidebar-scrollable">
      ${sortedModuleIndex.map(renderModuleCard).join('')}
    </div>
    <div class="menu-popover-footer">
      <span>Genauigkeit <strong>${computeAccuracy(progress.correct, progress.total)}%</strong></span>
      <span>Gelöst <strong>${progress.seen}/${progress.total}</strong></span>
      <button class="review-badge-btn" type="button" data-action="review-next" ${reviewQueue.length === 0 ? 'disabled' : ''}>
        <span>Wiederholungs-Queue</span><strong>${reviewQueue.length}</strong>
      </button>
    </div>
  `;
  const agendaListView = studyAgenda.length > 0
    ? `<div class="sidebar-scrollable">
        ${studyAgenda.map((item, index) => `
          <button class="agenda-item" type="button" data-agenda-module="${escapeHtml(item.moduleId)}" data-agenda-question="${escapeHtml(item.questionId)}">
            <span class="agenda-order">${String(index + 1).padStart(2, '0')}</span>
            <div class="agenda-copy">
              <strong>${escapeHtml(item.title)}</strong>
              <small>${escapeHtml(item.kind === 'review' ? `Wiederholen (${item.pendingCount})` : `Weiterlernen (${item.pendingCount})`)}</small>
            </div>
            <span class="agenda-arrow">→</span>
          </button>
        `).join('')}
      </div>`
    : '<p class="menu-empty-state">Alle Tagesaufgaben erledigt! 🎉</p>';
  const menuContents: Record<MenuSection, string> = {
    learning: examSession ? '' : `
      <div class="menu-popover-title">Lernen</div>
      <div class="menu-subnav" role="group" aria-label="Lernmenü">
        <button type="button" class="${activeLearningMenuView === 'modules' ? 'active' : ''}" data-learning-view="modules" aria-pressed="${activeLearningMenuView === 'modules'}">Module (${moduleCatalog.length})</button>
        <button type="button" class="${activeLearningMenuView === 'agenda' ? 'active' : ''}" data-learning-view="agenda" aria-pressed="${activeLearningMenuView === 'agenda'}">Heute üben (${studyAgenda.length})</button>
      </div>
      ${activeLearningMenuView === 'modules' ? moduleListView : agendaListView}
    `,
    practice: examSession ? '' : `
      <div class="menu-popover-title">Üben & Prüfen</div>
      <button class="menu-action" type="button" data-action="quick-test">⚡ Schnelltest starten</button>
      <button class="menu-action" type="button" data-action="exam-mode">📝 Prüfungssimulation starten</button>
      <p class="menu-empty-state">Deine Antworten im Übungsmodus bringen Münzen. Prüfungen bleiben frei von Shop-Vorteilen.</p>
    `,
    store: `
      <div class="store-heading">
        <div>
          <div class="menu-popover-title">Lernladen</div>
          <p>Nur Spielmünzen · kosmetische Extras · keine Zufallskäufe</p>
        </div>
        <div class="store-balance" aria-live="polite">
          <span aria-hidden="true">🪙</span>
          <strong class="coin-balance ${pulseCoinBalance ? 'is-changing' : ''}">${formatCoins(coins)}</strong>
          <small>Münzen</small>
        </div>
      </div>
      <div class="store-grid">
        ${STORE_ITEMS.map((item) => {
          const owned = ownedStoreItems.includes(item.id);
          const equipped = item.category === 'theme'
            ? state.equippedTheme === item.id
            : state.equippedCelebration === item.id;
          const canBuy = coins >= item.price && !examSession;
          const action = owned
            ? `<button type="button" class="store-action" data-store-equip="${item.id}" ${equipped || examSession ? 'disabled' : ''}>${equipped ? '✓ Ausgerüstet' : 'Ausrüsten'}</button>`
            : `<button type="button" class="store-action" data-store-buy="${item.id}" ${canBuy ? '' : 'disabled'}>${examSession ? 'Prüfung läuft' : `🪙 ${formatCoins(item.price)} kaufen`}</button>`;
          return `
            <article class="store-item store-item--${item.category} store-item--${item.id} ${owned ? 'is-owned' : ''}">
              <div class="store-item-preview" aria-hidden="true">${item.category === 'theme' ? '◈' : '✦'}</div>
              <div class="store-item-copy">
                <strong>${escapeHtml(item.name)}</strong>
                <small>${escapeHtml(item.description)}</small>
                <span>${item.category === 'theme' ? 'Cockpit-Design' : 'Antwort-Animation'}</span>
              </div>
              ${action}
            </article>
          `;
        }).join('')}
      </div>
      <p class="store-footnote">Richtige Antworten bringen 50 Münzen, plus Serienbonus. Käufe verändern keine Lerninhalte oder Prüfungsergebnisse.</p>
    `,
    profile: `
      <div class="menu-popover-title">Profil & Lernstand</div>
      <div class="menu-status-list">
        <span>🔥 Aktuelle Serie</span><strong>${streak}</strong>
        <span>🪙 Spielmünzen</span><strong class="coin-balance">${formatCoins(coins)}</strong>
        <span>🏆 Mastery</span><strong>${escapeHtml(mastery.label)} (${mastery.percent}%)</strong>
      </div>
      <div class="profile-actions">
        <button class="menu-action" type="button" data-action="export-state">💾 Lernstand sichern</button>
        <button class="menu-action" type="button" data-action="import-state" ${examSession ? 'disabled' : ''}>📂 Lernstand importieren</button>
        <button class="menu-action" type="button" data-action="toggle-sound">${sound.isMuted() ? '🔇 Sound aktivieren' : '🔊 Sound stummschalten'}</button>
        <button class="menu-action" type="button" data-action="open-settings" ${examSession ? 'disabled' : ''}>⚙️ Einstellungen</button>
      </div>
    `,
  };
  const menuMarkup = uiFlowState === 'settings'
    ? '<button class="menu-segment menu-segment--back" type="button" data-action="close-settings" aria-label="Zurück zum Dashboard" title="Zurück zum Dashboard"></button>'
    : MENU_SECTIONS.map(({ id, label }) => {
      const menuDisabled = examSession !== null && (id === 'learning' || id === 'practice');
      const menuLabel = id === 'store' ? `${label}, ${formatCoins(coins)} Münzen` : label;
      return `
        <div class="menu-segment-container ${activeMenuSection === id ? 'is-open' : ''}">
          <button
            class="menu-segment menu-segment--${id}"
            type="button"
            data-menu-section="${id}"
            aria-label="${escapeHtml(menuLabel)}"
            aria-controls="menu-${id}"
            aria-haspopup="true"
            aria-expanded="${activeMenuSection === id}"
            title="${escapeHtml(menuLabel)}"
            ${menuDisabled ? 'disabled' : ''}
          ></button>
          ${menuContents[id] ? `<div class="menu-popover" id="menu-${id}" role="region" aria-label="${escapeHtml(label)}">${menuContents[id]}</div>` : ''}
        </div>
      `;
    }).join('');

  app.innerHTML = `
    <div class="app-shell">
      <header class="page-header">
        <nav class="menu-bar" aria-label="Hauptnavigation">
          ${menuMarkup}
        </nav>
      </header>

      ${isMemoryFallbackActive() ? `
        <div class="storage-warning" role="status">
          Speicherstatus prüfen: Der Browser-Speicher ist nicht verfügbar oder enthält ein unbekanntes Format. Änderungen sind möglicherweise nicht dauerhaft gespeichert.
        </div>
      ` : ''}

      ${uiFlowState === 'settings' ? `
        <!-- SETTINGS PAGE (ONLY VIEW WITH SCROLLING PERMITTED) -->
        <main class="settings-page">
          <div class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h2>⚙️ Einstellungen & System</h2>
              <button type="button" class="primary" data-action="close-settings">← Zurück zum Dashboard</button>
            </div>

            <div class="settings-row">
              <div class="settings-label">
                <strong>Sound-Effekte & Synthesizer</strong>
                <small>Echtzeit-Audio-Chimes und Fanfaren bei korrekten Antworten und Abschlüssen</small>
              </div>
              <button type="button" data-action="toggle-sound">
                ${sound.isMuted() ? '🔇 Stummgeschaltet' : '🔊 Aktiviert'}
              </button>
            </div>

            <div class="settings-row">
              <div class="settings-label">
                <strong>Lernstand sichern & übertragen</strong>
                <small>Exportiere oder importiere deinen Fortschritt als validierte JSON-Datei</small>
              </div>
              <div style="display: flex; gap: 8px;">
                <button type="button" data-action="export-state">💾 Exportieren</button>
                <button type="button" data-action="import-state">📂 Importieren</button>
              </div>
            </div>

            <div class="settings-row">
              <div class="settings-label">
                <strong>Lernstand zurücksetzen</strong>
                <small>Löscht alle gespeicherten Antworten, Queues und Spielmünzen aus dem lokalen Browser-Speicher</small>
              </div>
              <button type="button" data-action="reset-state" style="border-color: var(--red); color: var(--red);">
                ⚠️ Alles zurücksetzen
              </button>
            </div>
          </div>

          <!-- GANZ UNTEN: BEIDE MARKDOWN DATEIEN -->
          <div class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h3>✨ Features & Goodies (FEATURES.md)</h3>
              <span class="pill">Dokumentation</span>
            </div>
            <div class="markdown-doc">
              ${renderSimpleMarkdown(featuresMarkdown)}
            </div>
          </div>

          <div class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h3>📋 Versionsliste & Changelog (VERSIONS.md)</h3>
              <span class="pill">Changelog</span>
            </div>
            <div class="markdown-doc">
              ${renderSimpleMarkdown(versionsMarkdown)}
            </div>
          </div>
        </main>
      ` : `
        <!-- DASHBOARD (STRICT SINGLE PAGE 100vh, NO WINDOW SCROLLING) -->
        <main class="layout ${examSession ? 'is-exam-active' : ''}">
          <section class="stage-panel">
            ${examSession ? renderExamSession(examSession) : `
              <div class="stage-header">
                <div class="stage-title-wrap">
                  <span class="pill" style="border-color: var(--purple-bright);">${escapeHtml(selectedModule.exam)}</span>
                  <h2>${escapeHtml(selectedModule.title)}</h2>
                </div>
                <div class="stage-wallet ${pulseCoinBalance ? 'is-changing' : ''}" aria-label="${formatCoins(coins)} Spielmünzen" title="Spielmünzen">
                  <span aria-hidden="true">🪙</span>
                  <strong class="coin-balance">${formatCoins(coins)}</strong>
                </div>
                <div class="stage-tabs" role="group" aria-label="Lernbereich">
                  <button class="stage-tab-btn ${activeStageTab === 'quiz' ? 'active' : ''}" type="button" data-stage-tab="quiz" aria-pressed="${activeStageTab === 'quiz'}">
                    🎯 Quiz
                  </button>
                  <button class="stage-tab-btn ${activeStageTab === 'theory' ? 'active' : ''}" type="button" data-stage-tab="theory" aria-pressed="${activeStageTab === 'theory'}">
                    📖 Theorie (${selectedModule.sections.length})
                  </button>
                  <button class="stage-tab-btn ${activeStageTab === 'sources' ? 'active' : ''}" type="button" data-stage-tab="sources" aria-pressed="${activeStageTab === 'sources'}">
                    📑 Quellen
                  </button>
                </div>
              </div>

              <div class="stage-content-area">
                ${activeStageTab === 'quiz' ? `
                  ${currentQuestion ? renderQuestion(currentQuestion) : '<p>Keine Fragen für dieses Modul verfügbar.</p>'}
                ` : activeStageTab === 'theory' ? `
                  <div class="theory-wrapper">
                    <div class="theory-section-selector">
                      ${selectedModule.sections.map((sec) => `
                        <button
                          type="button"
                          class="theory-pill-btn ${sec.id === state.studySectionId ? 'active' : ''}"
                          data-section-id="${escapeHtml(sec.id)}"
                        >
                          ${escapeHtml(sec.title)}
                        </button>
                      `).join('')}
                    </div>
                    ${currentSection ? `
                      <div class="theory-reader-card">
                        <h3>${escapeHtml(currentSection.title)}</h3>
                        <p>${escapeHtml(currentSection.content)}</p>
                        <ul class="source-list">${renderSourceRefs(currentSection.sourceRefs)}</ul>
                      </div>
                    ` : ''}
                  </div>
                ` : `
                  <div class="theory-reader-card">
                    <h3>Offizielle Quellenbelege (${selectedModule.title})</h3>
                    <ul class="source-list">${renderSourceRefs(selectedModule.sourceRefs)}</ul>
                  </div>
                `}
              </div>
            `}
          </section>
        </main>
      `}

      ${toastNotice ? `
        <div class="toast-notice" role="status">
          <span>⚡</span>
          <span>${escapeHtml(toastNotice)}</span>
        </div>
      ` : ''}
      ${validationErrors.length > 0 ? `<div style="display:none;" class="validation-warning">${escapeHtml(validationErrors.join(', '))}</div>` : ''}
    </div>
  `;

  if (coinCountFrom !== null && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const coinCountTo = coins;
    const animationStartedAt = performance.now();
    const animateCount = (timestamp: number): void => {
    const progress = Math.min(1, (timestamp - animationStartedAt) / 720);
    const easedProgress = 1 - Math.pow(1 - progress, 3);
    const displayedBalance = formatCoins(Math.round(
      coinCountFrom + (coinCountTo - coinCountFrom) * easedProgress,
    ));
    app.querySelectorAll('.coin-balance').forEach((balance) => {
      balance.textContent = displayedBalance;
    });
    if (progress < 1) coinAnimationFrame = window.requestAnimationFrame(animateCount);
    else coinAnimationFrame = null;
    };
    coinAnimationFrame = window.requestAnimationFrame(animateCount);
  }

  if (pulseCoinBalance) {
    window.setTimeout(() => {
      app.querySelectorAll('.coin-balance.is-changing').forEach((balance) => balance.classList.remove('is-changing'));
      app.querySelector('.stage-wallet')?.classList.remove('is-changing');
    }, 850);
  }

  positionOpenMenuPopovers();

  // Attach Event Listeners
  app.querySelectorAll<HTMLButtonElement>('[data-menu-section]').forEach((button) => {
    const menuSection = MENU_SECTIONS.find((item) => item.id === button.dataset['menuSection']);
    const container = button.parentElement;
    if (!menuSection || !container) return;
    const popover = container.querySelector<HTMLElement>('.menu-popover');
    if (!popover || button.disabled) return;

    container.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      scheduleMenuOpen(menuSection.id);
    });
    container.addEventListener('pointerleave', (event) => {
      if (event.relatedTarget instanceof Node && container.contains(event.relatedTarget)) return;
      scheduleMenuClose();
    });
    container.addEventListener('focusout', (event) => {
      if (event.relatedTarget instanceof Node && container.contains(event.relatedTarget)) return;
      scheduleMenuClose();
    });

    popover.addEventListener('pointerenter', clearMenuCloseTimer);
    popover.addEventListener('pointerleave', (event) => {
      if (event.relatedTarget instanceof Node && container.contains(event.relatedTarget)) return;
      scheduleMenuClose();
    });
    button.addEventListener('focus', () => {
      if (restoringMenuFocus) return;
      if (window.matchMedia('(hover: none)').matches) return;
      clearMenuTimers();
      setActiveMenuSection(menuSection.id);
    });
    button.addEventListener('click', () => {
      if (!transitionUi('change-menu')) return;
      sound.playClick();
      if (window.matchMedia('(hover: none)').matches) {
        setActiveMenuSection(activeMenuSection === menuSection.id ? null : menuSection.id);
      } else if (activeMenuSection !== menuSection.id) {
        clearMenuTimers();
        setActiveMenuSection(menuSection.id);
      }
    });
  });

  app.querySelector<HTMLSelectElement>('[data-sort-mode]')?.addEventListener('change', (event) => {
    const select = event.currentTarget;
    if (!(select instanceof HTMLSelectElement)) return;
    if (!transitionUi('change-menu')) return;
    if (
      select.value === 'relevanz'
      || select.value === 'schwierigkeit'
      || select.value === 'fortschritt'
      || select.value === 'alphabetisch'
    ) {
      activeSortMode = select.value;
      render();
    }
  });

  app.querySelector<HTMLSelectElement>('[data-module-filter]')?.addEventListener('change', (event) => {
    const select = event.currentTarget;
    if (!(select instanceof HTMLSelectElement)) return;
    if (!transitionUi('change-menu')) return;
    if (select.value === 'alle' || select.value === 'hoch' || select.value === 'offen') {
      activeModuleFilter = select.value;
      render();
    }
  });

  app.querySelectorAll<HTMLButtonElement>('[data-learning-view]').forEach((button) => {
    button.addEventListener('click', () => {
      const view = button.getAttribute('data-learning-view');
      if (view !== 'modules' && view !== 'agenda') return;
      activeLearningMenuView = view;
      render();
    });
  });

  app.querySelectorAll<HTMLButtonElement>('[data-store-buy]').forEach((button) => {
    button.addEventListener('click', () => {
      if (state.examSession) return;
      const itemId = button.getAttribute('data-store-buy');
      if (!itemId) return;
      const result = purchaseStoreItem(coins, getOwnedStoreItems(), itemId);
      if (result.status !== 'purchased') {
        const message = result.status === 'insufficient-funds'
          ? 'Dafür fehlen noch Münzen. Richtige Übungsantworten bringen neue dazu.'
          : result.status === 'already-owned' ? 'Diesen Artikel besitzt du bereits.' : 'Shop-Artikel nicht gefunden.';
        showToast(message);
        return;
      }

      coins = result.balance;
      coinAnimationFrom ??= coins + result.item.price;
      animateCoinBalance = true;
      state.coins = result.balance;
      state.xp = result.balance;
      state.ownedStoreItems = result.ownedItems;
      saveCurrentState();
      const bounds = button.getBoundingClientRect();
      const originX = bounds.left + bounds.width / 2;
      const originY = bounds.top + bounds.height / 2;
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        confetti.coinBurst(originX, originY, 24);
      }
      triggerRewardPill(`−${formatCoins(result.item.price)} Münzen`, originX, originY);
      sound.playSuccess();
      showToast(`${result.item.name} gehört jetzt dir!`);
    });
  });

  app.querySelectorAll<HTMLButtonElement>('[data-store-equip]').forEach((button) => {
    button.addEventListener('click', () => {
      const itemId = button.getAttribute('data-store-equip');
      const item = itemId ? getStoreItem(itemId) : undefined;
      if (!item || !getOwnedStoreItems().includes(item.id) || state.examSession) return;
      if (item.category === 'theme') state.equippedTheme = item.id;
      else state.equippedCelebration = item.id;
      saveCurrentState();
      sound.playSuccess();
      showToast(`${item.name} ausgerüstet!`);
    });
  });

  document.querySelectorAll('[data-stage-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!transitionUi('change-stage')) return;
      const tab = btn.getAttribute('data-stage-tab') as 'quiz' | 'theory' | 'sources';
      if (tab) {
        activeStageTab = tab;
        sound.playClick();
        render();
      }
    });
  });

  document.querySelectorAll('.module-card[data-module-id]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!transitionUi('select-module')) return;
      const nextId = button.getAttribute('data-module-id');
      if (!nextId) return;

      selectModule(nextId);
      activeStageTab = 'quiz';
      activeMenuSection = null;
      saveCurrentState();
      sound.playClick();
      render();
    });
  });

  document.querySelectorAll<HTMLInputElement>('[data-multiple-choice-index]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!transitionUi('edit-answer')) return;
      const mode = input.getAttribute('data-answer-mode');
      const moduleId = input.getAttribute('data-module-id');
      const questionId = input.getAttribute('data-question-id');
      const questionBox = input.closest('.question-box');
      if ((mode !== 'practice' && mode !== 'exam') || !moduleId || !questionId || !questionBox) return;
      const selected = [...questionBox.querySelectorAll<HTMLInputElement>('[data-multiple-choice-index]')]
        .filter((option) => option.checked)
        .map((option) => Number(option.dataset['multipleChoiceIndex']));
      answerDrafts.set(getAnswerDraftKey(mode, moduleId, questionId), selected);
    });
  });

  document.querySelectorAll<HTMLInputElement>('[data-short-answer]').forEach((input) => {
    input.addEventListener('input', () => {
      if (!transitionUi('edit-answer')) return;
      const mode = input.getAttribute('data-answer-mode');
      const moduleId = input.getAttribute('data-module-id');
      const questionId = input.getAttribute('data-question-id');
      if ((mode !== 'practice' && mode !== 'exam') || !moduleId || !questionId) return;
      answerDrafts.set(getAnswerDraftKey(mode, moduleId, questionId), input.value);
    });
  });

  document.querySelectorAll('[data-section-id]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!transitionUi('change-stage')) return;
      const sectionId = button.getAttribute('data-section-id');
      if (!sectionId) return;
      state.studySectionId = sectionId;
      saveCurrentState();
      sound.playClick();
      render();
    });
  });

  document.querySelectorAll('[data-answer-index]').forEach((button) => {
    button.addEventListener('click', (e) => {
      if (!transitionUi('answer-practice')) return;
      const questionId = button.getAttribute('data-question-id');
      const answerIndex = Number(button.getAttribute('data-answer-index'));
      if (!questionId || !Number.isSafeInteger(answerIndex)) return;

      const currentQuiz = getCurrentQuiz();
      const currentQuestion = getQuestionById(currentQuiz.questions, questionId);
      if (!currentQuestion || state.currentQuestionId !== questionId) return;
      savePracticeAnswer(currentQuestion, answerIndex, e);
    });
  });

  document.querySelectorAll('[data-review-question]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!transitionUi('navigate-practice')) return;
      const reviewQuestionId = button.getAttribute('data-review-question');
      if (!reviewQuestionId) return;
      state.currentQuestionId = reviewQuestionId;
      state.retryQuestionId = null;
      activeStageTab = 'quiz';
      saveCurrentState();
      sound.playClick();
      render();
    });
  });

  document.querySelectorAll('[data-review-retry]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!transitionUi('navigate-practice')) return;
      const retryQuestionId = button.getAttribute('data-review-retry');
      if (!retryQuestionId || !getCurrentReviewQueue().includes(retryQuestionId)) return;
      state.currentQuestionId = retryQuestionId;
      state.retryQuestionId = retryQuestionId;
      activeStageTab = 'quiz';
      saveCurrentState();
      sound.playClick();
      render();
    });
  });

  document.querySelectorAll('[data-agenda-module]').forEach((button) => {
    button.addEventListener('click', () => {
      const moduleId = button.getAttribute('data-agenda-module');
      const questionId = button.getAttribute('data-agenda-question');
      const item = studyAgenda.find((entry) => entry.moduleId === moduleId && entry.questionId === questionId);
      if (item && !state.examSession) openAgendaItem(item);
    });
  });

  document.querySelectorAll('[data-exam-answer]').forEach((button) => {
    button.addEventListener('click', () => {
      const session = state.examSession;
      const questionId = session?.questionIds[session.currentIndex];
      const renderedQuestionId = button.getAttribute('data-question-id');
      const answerIndex = Number(button.getAttribute('data-exam-answer'));
      if (!transitionUi('answer-exam') || !session || !questionId || renderedQuestionId !== questionId || !Number.isSafeInteger(answerIndex)) return;
      const question = getQuizByModuleId(session.moduleId)?.questions.find((item) => item.id === questionId);
      if (!question) return;
      sound.playClick();
      saveExamAnswer(session, question, answerIndex);
    });
  });

  document.querySelectorAll('[data-submit-answer]').forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.getAttribute('data-submit-answer');
      const questionId = button.getAttribute('data-question-id');
      const moduleId = button.getAttribute('data-module-id');
      const questionBox = button.closest('.question-box');
      if ((mode !== 'practice' && mode !== 'exam') || !questionId || !moduleId || !questionBox) return;

      const question = getQuizByModuleId(moduleId)?.questions.find((item) => item.id === questionId);
      if (!question) return;

      const answer = readSubmittedAnswer(question, questionBox, mode, moduleId);
      if (answer === null) {
        showToast(question.type === 'short-answer' ? 'Bitte gib eine Antwort ein.' : 'Bitte wähle mindestens eine Antwort aus.');
        return;
      }

      sound.playClick();
      if (mode === 'practice') {
        if (!transitionUi('answer-practice')) return;
        if (getSelectedModule().moduleId !== moduleId) return;
        savePracticeAnswer(question, answer);
      } else {
        if (!transitionUi('answer-exam')) return;
        const session = state.examSession;
        if (!session || session.moduleId !== moduleId || session.questionIds[session.currentIndex] !== questionId) return;
        saveExamAnswer(session, question, answer);
      }
    });
  });

  document.querySelectorAll('[data-order-move]').forEach((button) => {
    button.addEventListener('click', () => {
      const mode = button.getAttribute('data-order-move');
      const moduleId = button.getAttribute('data-module-id');
      const questionId = button.getAttribute('data-question-id');
      const position = Number(button.getAttribute('data-order-position'));
      const direction = Number(button.getAttribute('data-order-direction'));
      if ((mode !== 'practice' && mode !== 'exam') || !moduleId || !questionId
        || !Number.isSafeInteger(position) || (direction !== -1 && direction !== 1)) return;

      if (!transitionUi('edit-answer')) return;
      if (mode === 'practice' && getSelectedModule().moduleId !== moduleId) return;
      if (mode === 'exam' && state.examSession?.moduleId !== moduleId) return;
      const question = getQuizByModuleId(moduleId)?.questions.find((item) => item.id === questionId);
      if (!question || question.type !== 'ordering') return;

      const draftKey = getAnswerDraftKey(mode, moduleId, questionId);
      const currentDraft = answerDrafts.get(draftKey);
      const order = [...(Array.isArray(currentDraft) ? currentDraft : getQuestionDisplayOrder(questionId, question.items.length))];
      const targetPosition = position + direction;
      if (targetPosition < 0 || targetPosition >= order.length) return;
      [order[position], order[targetPosition]] = [order[targetPosition]!, order[position]!];
      answerDrafts.set(draftKey, order);
      render();
    });
  });

  document.querySelectorAll('[data-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.getAttribute('data-action');
      if (!action) return;

      const selectedModule = getSelectedModule();
      const currentQuiz = getCurrentQuiz();
      const reviewQueue = getCurrentReviewQueue();

      if (action === 'open-settings') {
        if (!transitionUi('open-settings')) return;
        activeMenuSection = null;
        sound.playClick();
        render();
        return;
      }

      if (action === 'close-settings') {
        if (!transitionUi('close-settings')) return;
        activeMenuSection = null;
        sound.playClick();
        render();
        return;
      }

      if (action === 'reset-state') {
        if (window.confirm('Möchtest du wirklich deinen gesamten lokalen Lernstand und Spielmünzen zurücksetzen?')) {
          if (!transitionUi('reset-state')) return;
          removeAppState(STORAGE_KEY);
          removeAppState('ihk-xp');
          Object.assign(state, createDefaultState());
          coins = 0;
          coinAnimationFrom = null;
          state.coins = 0;
          state.xp = 0;
          streak = 0;
          answerDrafts.clear();
          restoreUiFlowFromState();
          activeStageTab = 'quiz';
          activeMenuSection = null;
          saveCurrentState();
          sound.playWrong();
          showToast('Lernstand vollständig zurückgesetzt 🔄');
          render();
        }
        return;
      }

      if (action === 'toggle-sound') {
        if (!transitionUi('toggle-sound')) return;
        sound.toggleMute();
        render();
        return;
      }

      if (action === 'next-question') {
        if (!transitionUi('navigate-practice')) return;
        const questionIndex = currentQuiz.questions.findIndex((q) => q.id === state.currentQuestionId);
        if (questionIndex >= 0 && questionIndex < currentQuiz.questions.length - 1) {
          state.currentQuestionId = currentQuiz.questions[questionIndex + 1]?.id ?? null;
          state.retryQuestionId = null;
          saveCurrentState();
          sound.playClick();
          render();
        }
        return;
      }

      if (action === 'review-next' && reviewQueue.length > 0) {
        if (!transitionUi('navigate-practice')) return;
        state.currentQuestionId = reviewQueue[0] ?? currentQuiz.questions[0]?.id ?? null;
        state.retryQuestionId = state.currentQuestionId;
        activeStageTab = 'quiz';
        saveCurrentState();
        sound.playClick();
        showToast('Wiederholungsfrage geladen 🔄');
        render();
        return;
      }

      if (action === 'export-state') {
        if (!transitionUi('export-state')) return;
        downloadCurrentState();
        return;
      }

      if (action === 'import-state') {
        if (!transitionUi('import-state')) return;
        app.querySelector<HTMLInputElement>('[data-state-import-input]')?.click();
        return;
      }

      if (action === 'exam-mode') {
        const examDeck = buildExamDeck(currentQuiz.questions, reviewQueue);
        const durationSeconds = Math.min(
          MAX_EXAM_DURATION_SECONDS,
          Math.max(MIN_EXAM_DURATION_SECONDS, examDeck.length * EXAM_SECONDS_PER_QUESTION),
        );
        const examSession = startExamSession(selectedModule.moduleId, examDeck, Date.now(), durationSeconds);
        if (!examSession) {
          showToast('Für dieses Modul ist keine Prüfung verfügbar.');
          return;
        }
        if (!transitionUi('start-exam')) return;
        activeMenuSection = null;
        state.examSession = examSession;
        saveCurrentState();
        sound.playClick();
        render();
        return;
      }

      if (action === 'close-exam') {
        const session = state.examSession;
        if (session?.status === 'active' && !window.confirm('Prüfung wirklich abbrechen? Dein aktueller Versuch wird beendet.')) return;
        if (!transitionUi('close-exam')) return;
        activeMenuSection = null;
        for (const key of answerDrafts.keys()) {
          if (key.startsWith('exam:')) answerDrafts.delete(key);
        }
        state.examSession = null;
        saveCurrentState();
        sound.playClick();
        render();
        return;
      }

      if (action === 'study-today') {
        const firstAgendaItem = studyAgenda[0];
        if (firstAgendaItem) openAgendaItem(firstAgendaItem);
        return;
      }

      if (action === 'quick-test') {
        if (!transitionUi('quick-test')) return;
        activeMenuSection = null;
        const nextQuestion = currentQuiz.questions.find((question) =>
          state.answeredQuestions[getQuestionAnswerKey(selectedModule.moduleId, question.id)] === undefined
        );
        const targetQuestion = nextQuestion ?? reviewQueue
          .map((questionId) => currentQuiz.questions.find((question) => question.id === questionId))
          .find((question) => question !== undefined);
        if (!targetQuestion) {
          showToast('Alle Fragen dieses Moduls sind erledigt. Wähle ein anderes Modul.');
          return;
        }
        state.currentQuestionId = targetQuestion.id;
        state.retryQuestionId = nextQuestion ? null : targetQuestion.id;
        activeStageTab = 'quiz';
        saveCurrentState();
        sound.playClick();
        showToast('Schnelltest aktiv 🚀');
        render();
        return;
      }

      if (action === 'show-modules') {
        if (!transitionUi('change-menu')) return;
        activeMenuSection = 'learning';
        activeLearningMenuView = 'modules';
        render();
        return;
      }

    });
  });

  app.querySelector<HTMLInputElement>('[data-state-import-input]')?.addEventListener('change', (event) => {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement)) return;

    const file = input.files?.[0];
    input.value = '';
    if (file) void restoreStateFromFile(file);
  });

  const activeSession = state.examSession;
  if (activeSession?.status === 'active') {
    examTimer = window.setInterval(() => {
      const session = state.examSession;
      if (!session || session.status !== 'active') return;

      const remaining = getExamRemainingSeconds(session, Date.now());
      const timerElement = app.querySelector('[data-exam-timer]');
      if (timerElement) timerElement.textContent = formatExamTime(remaining);

      if (remaining === 0) {
        state.examSession = expireExamSession(session, Date.now());
        saveCurrentState();
        sound.playWrong();
        showToast('Die Prüfungszeit ist abgelaufen! ⏱️');
        render();
      }
    }, 1_000);
  }
}

render();
