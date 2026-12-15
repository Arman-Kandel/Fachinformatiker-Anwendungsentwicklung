import { describe, expect, it } from 'vitest';

import { getApprovedSourceUrl, getModuleById, getModuleCatalog, getModuleIndex, getQuizByModuleId } from '../src/app/content-loader/content-loader';
import { isMemoryFallbackActive, loadAppState, normalizeAppState, parseAppStateExport, removeAppState, saveAppState, serializeAppState } from '../src/app/storage/local-store';
import { escapeHtml } from '../src/lib/html';
import { answerExamQuestion, buildExamDeck, buildModuleOverview, buildModuleProgress, buildReviewQueue, buildStudyAgenda, computeAccuracy, expireExamSession, getExamRemainingSeconds, getExamResult, getMasteryLevel, getQuestionAnswerKey, getQuestionDisplayOrder, isAnswerValidForQuestion, isQuestionAnswerCorrect, reconcileModuleProgress, startExamSession, updateModuleProgressForAnswer, validateModule } from '../src/lib/learning';
import type { AppState, Module, Question } from '../src/types';
import sourceCatalog from '../sources/catalog.json';

describe('learning logic', () => {
  it('escapes text before inserting it into HTML templates', () => {
    expect(escapeHtml(`<img src=x onerror='alert("x")'>&`)).toBe('&lt;img src=x onerror=&#39;alert(&quot;x&quot;)&#39;&gt;&amp;');
  });

  it('validates a complete module with source references', () => {
    const module: Module = {
      moduleId: 'ap1-01-datenmodellierung',
      exam: 'AP1',
      title: 'Datenmodellierung',
      difficulty: 'mittel',
      status: 'draft',
      tags: ['DB'],
      learningObjectives: ['Entitäten verstehen'],
      dependencies: [],
      sourceRefs: [
        {
          sourceId: 'FIAUSBV',
          quote: 'Grundlagen der Datenmodellierung.',
          section: 'Ausbildungsrahmen',
          type: 'official',
        },
      ],
      sections: [
        {
          id: 's1',
          type: 'theory',
          title: 'Grundlagen',
          content: 'Entitäten modellieren fachliche Objekte.',
          sourceRefs: [
            {
              sourceId: 'FIAUSBV',
              quote: 'Datenmodellierung ist fachlich relevant.',
              section: 'Ausbildungsrahmen',
              type: 'official',
            },
          ],
        },
      ],
    };

    expect(validateModule(module)).toEqual([]);
  });

  it('registers the AP1 exam framework module with source-backed questions', () => {
    const module = getModuleById('ap1-03-pruefungsrahmen');
    const quiz = getQuizByModuleId('ap1-03-pruefungsrahmen');

    expect(getModuleCatalog()).toContain(module);
    expect(getModuleIndex().some((entry) => entry.moduleId === 'ap1-03-pruefungsrahmen')).toBe(true);
    expect(module).toBeDefined();
    expect(quiz?.questions).toHaveLength(8);
    if (!module || !quiz) return;

    expect(validateModule(module)).toEqual([]);
    expect(module.sourceRefs.every((ref) => ref.sourceId === 'FIAUSBV' && ref.quote.length > 0)).toBe(true);
    expect(quiz.questions.every((question) => question.sourceRefs.some((ref) => ref.sourceId === 'FIAUSBV' && ref.quote.length > 0))).toBe(true);
  });

  it('registers an AP2 overview with the complete legal exam scope and varied question types', () => {
    const module = getModuleById('ap2-01-pruefungsbereiche-ae');
    const quiz = getQuizByModuleId('ap2-01-pruefungsbereiche-ae');

    expect(module?.exam).toBe('AP2');
    expect(quiz?.questions).toHaveLength(12);
    expect(new Set(quiz?.questions.map((question) => question.type ?? 'single-choice')).size).toBeGreaterThan(1);
    expect(getModuleIndex().some((entry) => entry.moduleId === module?.moduleId && entry.exam === 'AP2')).toBe(true);
  });

  it('provides at least eight source-backed questions per module with unique ids', () => {
    for (const module of getModuleCatalog()) {
      const quiz = getQuizByModuleId(module.moduleId);
      expect(quiz?.questions.length).toBeGreaterThanOrEqual(8);
      expect(new Set(quiz?.questions.map((question) => question.id)).size).toBe(quiz?.questions.length);
    }
  });

  it('mixes displayed options consistently without making every correct choice option A', () => {
    const firstOrder = getQuestionDisplayOrder('stable-question', 4);
    expect(getQuestionDisplayOrder('stable-question', 4)).toEqual(firstOrder);
    expect([...firstOrder].sort((left, right) => left - right)).toEqual([0, 1, 2, 3]);

    const correctPositions = getModuleCatalog().flatMap((module) =>
      getQuizByModuleId(module.moduleId)?.questions.flatMap((question) => {
        if (question.type !== undefined && question.type !== 'single-choice' && question.type !== 'true-false') return [];
        return [getQuestionDisplayOrder(question.id, question.options.length).indexOf(question.correctIndex)];
      }) ?? []
    );
    expect(new Set(correctPositions).size).toBeGreaterThan(1);
  });

  it('evaluates multi-select, short-answer, and ordering responses', () => {
    const multiQuestion: Question = {
      id: 'multi',
      type: 'multiple-select',
      question: 'Choose both',
      options: ['one', 'two', 'three'],
      correctIndices: [0, 2],
      explanation: '',
      sourceRefs: [],
    };
    expect(isQuestionAnswerCorrect(multiQuestion, [2, 0])).toBe(true);
    expect(isAnswerValidForQuestion(multiQuestion, [2, 0])).toBe(true);
    expect(isAnswerValidForQuestion(multiQuestion, [0, 0])).toBe(false);
    expect(isAnswerValidForQuestion(multiQuestion, [0, 3])).toBe(false);
    expect(isQuestionAnswerCorrect({
      id: 'text',
      type: 'short-answer',
      question: 'Short answer',
      acceptedAnswers: ['SQL'],
      explanation: '',
      sourceRefs: [],
    }, '  sql  ')).toBe(true);
    expect(isQuestionAnswerCorrect({
      id: 'order',
      type: 'ordering',
      question: 'Order these',
      items: ['first', 'second', 'third'],
      correctOrder: [0, 1, 2],
      explanation: '',
      sourceRefs: [],
    }, [0, 2, 1])).toBe(false);
  });

  it('uses only approved source excerpts for module and quiz claims', () => {
    const approvedEvidence = new Set(sourceCatalog.sources
      .filter((source) => source.status === 'approved')
      .flatMap((source) => source.evidence.map((evidence) => `${source.sourceId}::${evidence.section}::${evidence.quote}`)));
    const modules = getModuleCatalog();
    const refs = modules.flatMap((module) => [
      ...module.sourceRefs,
      ...module.sections.flatMap((section) => section.sourceRefs),
      ...(getQuizByModuleId(module.moduleId)?.questions.flatMap((question) => question.sourceRefs) ?? []),
    ]).concat(getModuleIndex().flatMap((entry) => entry.sourceRefs));
    const unresolvedRefs = refs.filter((ref) => !approvedEvidence.has(`${ref.sourceId}::${ref.section}::${ref.quote}`));

    expect(refs.length).toBeGreaterThan(0);
    expect(modules.every((module) => module.sections.every((section) => section.sourceRefs.length > 0))).toBe(true);
    expect(modules.every((module) => (getQuizByModuleId(module.moduleId)?.questions ?? []).every((question) => question.sourceRefs.length > 0))).toBe(true);
    expect(unresolvedRefs).toEqual([]);
  });

  it('resolves only registered source ids to external references', () => {
    expect(getApprovedSourceUrl('POSTGRESQL-TUTORIAL-SELECT')).toBe('https://www.postgresql.org/docs/18/tutorial-select.html');
    expect(getApprovedSourceUrl('unknown-source')).toBeNull();
  });

  it('computes a normal accuracy percentage', () => {
    expect(computeAccuracy(3, 4)).toBe(75);
  });

  it('creates a progress object for module tracking', () => {
    const progress = buildModuleProgress('ap1-01-datenmodellierung', 3, 2, 1, '2026-11-10T12:00:00.000Z');

    expect(progress.moduleId).toBe('ap1-01-datenmodellierung');
    expect(progress.seen).toBe(2);
    expect(progress.correct).toBe(1);
    expect(progress.total).toBe(3);
    expect(progress.status).toBe('in-progress');
  });

  it('preserves completed answers while recalculating progress for an expanded quiz', () => {
    const expanded = reconcileModuleProgress(
      buildModuleProgress('module-one', 3, 3, 2, '2026-11-10T12:00:00.000Z'),
      8,
    );

    expect(expanded).toEqual({
      moduleId: 'module-one',
      seen: 3,
      correct: 2,
      total: 8,
      lastPracticedAt: '2026-11-10T12:00:00.000Z',
      status: 'in-progress',
    });
  });

  it('creates a review queue for wrong answers', () => {
    const reviewQueue = buildReviewQueue(
      [
        { id: 'q1', correctIndex: 1, question: 'Q1', options: ['a', 'b'], explanation: '', sourceRefs: [] },
        { id: 'q2', correctIndex: 1, question: 'Q2', options: ['a', 'b'], explanation: '', sourceRefs: [] },
        { id: 'q3', correctIndex: 2, question: 'Q3', options: ['a', 'b', 'c'], explanation: '', sourceRefs: [] },
      ],
      {
        [getQuestionAnswerKey('module-one', 'q1')]: 0,
        [getQuestionAnswerKey('module-one', 'q2')]: 0,
        [getQuestionAnswerKey('module-one', 'q3')]: 2,
      },
      'module-one',
    );

    expect(reviewQueue).toEqual(['q1', 'q2']);
  });

  it('isolates answers when different modules reuse question ids', () => {
    const questions = [
      { id: 'q1', correctIndex: 1, question: 'Q1', options: ['a', 'b'], explanation: '', sourceRefs: [] },
    ];
    const answers = { [getQuestionAnswerKey('module-one', 'q1')]: 0 };

    expect(buildReviewQueue(questions, answers, 'module-one')).toEqual(['q1']);
    expect(buildReviewQueue(questions, answers, 'module-two')).toEqual([]);
  });

  it('updates progress when a wrong answer is corrected without double-counting', () => {
    const progress = buildModuleProgress('module-one', 3, 1, 0, '2026-11-10T12:00:00.000Z');
    const retried = updateModuleProgressForAnswer(
      progress,
      0,
      1,
      { id: 'q1', question: 'Q1', options: ['a', 'b'], correctIndex: 1, explanation: '', sourceRefs: [] },
      '2026-11-10T12:05:00.000Z',
    );

    expect(retried.seen).toBe(1);
    expect(retried.correct).toBe(1);
    expect(retried.status).toBe('in-progress');
    expect(retried.lastPracticedAt).toBe('2026-11-10T12:05:00.000Z');
  });

  it('derives mastery level from progress', () => {
    const mastery = getMasteryLevel({
      moduleId: 'ap1-01-datenmodellierung',
      seen: 3,
      correct: 3,
      total: 3,
      lastPracticedAt: '2026-11-10T12:00:00.000Z',
      status: 'completed',
    });

    expect(mastery.label).toBe('mastered');
    expect(mastery.percent).toBe(100);
  });

  it('builds a targeted exam deck from review and general questions', () => {
    const examDeck = buildExamDeck(
      [
        { id: 'q1', correctIndex: 0, question: 'Q1', options: ['a', 'b'], explanation: '', sourceRefs: [] },
        { id: 'q2', correctIndex: 1, question: 'Q2', options: ['a', 'b'], explanation: '', sourceRefs: [] },
        { id: 'q3', correctIndex: 0, question: 'Q3', options: ['a', 'b'], explanation: '', sourceRefs: [] },
      ],
      ['q3'],
      2,
    );

    expect(examDeck).toEqual(['q3', 'q1']);
  });

  it('includes every available question in an exam deck unless a limit is supplied', () => {
    const questions = Array.from({ length: 10 }, (_, index) => ({
      id: `q${index + 1}`,
      correctIndex: 0,
      question: `Q${index + 1}`,
      options: ['a', 'b'],
      explanation: '',
      sourceRefs: [],
    }));

    expect(buildExamDeck(questions, [])).toHaveLength(10);
    expect(buildExamDeck(questions, [], 4)).toHaveLength(4);
  });

  it('runs a timed exam session and calculates its final result', () => {
    const started = startExamSession('module-one', ['q1', 'q2', 'q3'], 1_000, 60);
    expect(started).not.toBeNull();
    if (!started) return;

    expect(getExamRemainingSeconds(started, 1_000)).toBe(60);
    const firstAnswer = answerExamQuestion(started, 'q1', 1, 2_000);
    expect(firstAnswer.currentIndex).toBe(1);
    expect(firstAnswer.status).toBe('active');

    const secondAnswer = answerExamQuestion(firstAnswer, 'q2', 1, 3_000);
    const completed = answerExamQuestion(secondAnswer, 'q3', 0, 4_000);
    expect(completed.status).toBe('completed');
    expect(completed.completedAt).toBe(4_000);
    expect(getExamResult(completed, [
      { id: 'q1', correctIndex: 1, question: 'Q1', options: ['a', 'b'], explanation: '', sourceRefs: [] },
      { id: 'q2', correctIndex: 0, question: 'Q2', options: ['a', 'b'], explanation: '', sourceRefs: [] },
      { id: 'q3', correctIndex: 0, question: 'Q3', options: ['a', 'b'], explanation: '', sourceRefs: [] },
    ])).toEqual({ correct: 2, total: 3, percent: 67 });
  });

  it('skips restored answers after the current exam question', () => {
    const started = startExamSession('module-one', ['q1', 'q2', 'q3'], 1_000, 60);
    expect(started).not.toBeNull();
    if (!started) return;

    const resumed = { ...started, answers: { q2: 1 } };
    const next = answerExamQuestion(resumed, 'q1', 0, 2_000);

    expect(next.currentIndex).toBe(2);
    expect(next.status).toBe('active');
    expect(next.answers).toEqual({ q1: 0, q2: 1 });
  });

  it('scores composite answers in exam sessions', () => {
    const questions = [
      {
        id: 'q-multi',
        type: 'multiple-select' as const,
        question: 'Select both',
        options: ['one', 'two', 'three'],
        correctIndices: [0, 2],
        explanation: '',
        sourceRefs: [],
      },
      {
        id: 'q-text',
        type: 'short-answer' as const,
        question: 'Name the language',
        acceptedAnswers: ['TypeScript'],
        explanation: '',
        sourceRefs: [],
      },
    ];
    const started = startExamSession('module-one', ['q-multi', 'q-text'], 1_000, 120);
    expect(started).not.toBeNull();
    if (!started) return;

    const first = answerExamQuestion(started, 'q-multi', [2, 0], 2_000);
    const completed = answerExamQuestion(first, 'q-text', 'typescript', 3_000);
    expect(getExamResult(completed, questions)).toEqual({ correct: 2, total: 2, percent: 100 });
  });

  it('expires an unanswered exam at its deadline', () => {
    const started = startExamSession('module-one', ['q1', 'q2'], 1_000, 60);
    expect(started).not.toBeNull();
    if (!started) return;

    expect(getExamRemainingSeconds(started, 60_999)).toBe(1);
    const expired = answerExamQuestion(started, 'q1', 1, 61_000);
    expect(expired.status).toBe('expired');
    expect(expired.completedAt).toBe(61_000);
    expect(expireExamSession(started, 61_000)).toEqual(expired);
  });

  it('builds a module overview for the curriculum', () => {
    const overview = buildModuleOverview(
      [
        { moduleId: 'ap1-01-datenmodellierung', exam: 'AP1', title: 'Datenmodellierung', difficulty: 'mittel', status: 'draft', tags: [], learningObjectives: [], dependencies: [], sourceRefs: [], sections: [] },
        { moduleId: 'ap1-02-sql', exam: 'AP1', title: 'SQL-Grundlagen', difficulty: 'mittel', status: 'draft', tags: [], learningObjectives: [], dependencies: [], sourceRefs: [], sections: [] },
      ],
      {
        'ap1-01-datenmodellierung': { moduleId: 'ap1-01-datenmodellierung', seen: 4, correct: 3, total: 4, lastPracticedAt: '2026-11-10T12:00:00.000Z', status: 'completed' },
        'ap1-02-sql': { moduleId: 'ap1-02-sql', seen: 1, correct: 1, total: 3, lastPracticedAt: '2026-11-10T12:00:00.000Z', status: 'in-progress' },
      },
    );

    expect(overview[0]?.title).toBe('Datenmodellierung');
    expect(overview[0]?.percent).toBe(75);
    expect(overview[0]?.mastery).toBe('ready');
    expect(overview[1]?.title).toBe('SQL-Grundlagen');
    expect(overview[1]?.percent).toBe(33);
    expect(overview[1]?.mastery).toBe('learning');
  });

  it('prioritizes reviews in the study agenda before unanswered questions', () => {
    const agenda = buildStudyAgenda(
      [
        { moduleId: 'module-one', exam: 'AP1', title: 'Modul Eins', difficulty: 'mittel', status: 'draft', tags: [], learningObjectives: [], dependencies: [], sourceRefs: [], sections: [] },
        { moduleId: 'module-two', exam: 'AP1', title: 'Modul Zwei', difficulty: 'mittel', status: 'draft', tags: [], learningObjectives: [], dependencies: [], sourceRefs: [], sections: [] },
      ],
      { 'module-one': ['q1', 'q2'], 'module-two': ['q1', 'q2'] },
      { 'module-one': ['q1'], 'module-two': [] },
      { [getQuestionAnswerKey('module-one', 'q1')]: 0 },
      3,
    );

    expect(agenda).toEqual([
      { moduleId: 'module-one', title: 'Modul Eins', kind: 'review', questionId: 'q1', pendingCount: 1 },
      { moduleId: 'module-one', title: 'Modul Eins', kind: 'continue', questionId: 'q2', pendingCount: 1 },
      { moduleId: 'module-two', title: 'Modul Zwei', kind: 'continue', questionId: 'q1', pendingCount: 2 },
    ]);
  });

  it('does not schedule completed modules when only legacy answer keys remain', () => {
    const agenda = buildStudyAgenda(
      [
        { moduleId: 'module-one', exam: 'AP1', title: 'Modul Eins', difficulty: 'mittel', status: 'draft', tags: [], learningObjectives: [], dependencies: [], sourceRefs: [], sections: [] },
      ],
      { 'module-one': ['q1', 'q2'] },
      { 'module-one': [] },
      { q1: 1, q2: 1 },
      3,
      { 'module-one': buildModuleProgress('module-one', 2, 2, 2, '2026-11-10T12:00:00.000Z') },
    );

    expect(agenda).toEqual([]);
  });

  it('persists and loads app state from local storage', () => {
    const key = 'test-state';
    const fallback: AppState = {
      resumeModuleId: null,
      currentQuestionId: null,
      selectedModuleId: null,
      studySectionId: null,
      reviewQueue: {},
      moduleProgress: {},
      answeredQuestions: {},
      examSession: null,
      retryQuestionId: null,
      lastUpdatedAt: null,
    };

    const state: AppState = {
      ...fallback,
      resumeModuleId: 'ap1-01-datenmodellierung',
      selectedModuleId: 'ap1-01-datenmodellierung',
      studySectionId: 's2',
      reviewQueue: {
        'ap1-01-datenmodellierung': ['q1'],
      },
    };

    saveAppState(key, state);
    expect(loadAppState(key, fallback, normalizeAppState)).toEqual(state);
  });

  it('exports and restores a versioned learner state while rejecting unknown formats', () => {
    const fallback: AppState = {
      resumeModuleId: null,
      currentQuestionId: null,
      selectedModuleId: null,
      studySectionId: null,
      reviewQueue: {},
      moduleProgress: {},
      answeredQuestions: {},
      examSession: null,
      retryQuestionId: null,
      lastUpdatedAt: null,
    };
    const state: AppState = {
      ...fallback,
      selectedModuleId: 'ap1-01-datenmodellierung',
      answeredQuestions: { 'ap1-01-datenmodellierung::q1': 1 },
      xp: 125,
      coins: 125,
      ownedStoreItems: ['theme-classic', 'celebration-coins', 'theme-ocean'],
      equippedTheme: 'theme-ocean',
      equippedCelebration: 'celebration-coins',
    };
    const exported = serializeAppState(state, '2026-11-10T12:00:00.000Z');

    expect(parseAppStateExport(exported, fallback)).toEqual(state);
    expect(parseAppStateExport('{"format":"unknown","version":1,"data":{}}', fallback)).toBeNull();
  });

  it('preserves legacy XP through normalization and rejects duplicate exam question ids', () => {
    const fallback: AppState = {
      resumeModuleId: null,
      currentQuestionId: null,
      selectedModuleId: null,
      studySectionId: null,
      reviewQueue: {},
      moduleProgress: {},
      answeredQuestions: {},
      examSession: null,
      retryQuestionId: null,
      xp: 275,
      lastUpdatedAt: null,
    };

    expect(normalizeAppState({ selectedModuleId: 'module-one' }, fallback)).toMatchObject({
      xp: 275,
      coins: 275,
    });
    expect(normalizeAppState({
      coins: 42,
      xp: 275,
      ownedStoreItems: ['theme-ocean', 'theme-ocean', 3],
      equippedTheme: 'theme-ocean',
    }, fallback)).toMatchObject({
      coins: 42,
      xp: 42,
      ownedStoreItems: ['theme-ocean'],
      equippedTheme: 'theme-ocean',
    });
    expect(normalizeAppState({
      examSession: {
        moduleId: 'module-one',
        questionIds: ['q1', 'q1', 'q2'],
        answers: {},
        currentIndex: 1,
        startedAt: 1_000,
        deadlineAt: 61_000,
        status: 'active',
        completedAt: null,
      },
    }, fallback).examSession).toBeNull();
    expect(parseAppStateExport(JSON.stringify({
      format: 'ihk-lernplattform-state',
      version: 1,
      data: {
        ...fallback,
        examSession: {
          moduleId: 'module-one',
          questionIds: ['q1', 'q1', 'q2'],
          answers: {},
          currentIndex: 1,
          startedAt: 1_000,
          deadlineAt: 61_000,
          status: 'active',
          completedAt: null,
        },
      },
    }), fallback)).toBeNull();
  });

  it('uses the memory fallback when browser storage access is blocked', () => {
    const key = 'blocked-storage-state';
    const fallback: AppState = {
      resumeModuleId: null,
      currentQuestionId: null,
      selectedModuleId: null,
      studySectionId: null,
      reviewQueue: {},
      moduleProgress: {},
      answeredQuestions: {},
      examSession: null,
      retryQuestionId: null,
      lastUpdatedAt: null,
    };
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get: () => {
          throw new Error('Storage access blocked');
        },
      });
      saveAppState(key, { ...fallback, selectedModuleId: 'module-one' });
      expect(loadAppState(key, fallback, normalizeAppState).selectedModuleId).toBe('module-one');

      const failingOperationsKey = 'failing-storage-operations';
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get: () => ({
          getItem: () => {
            throw new Error('Storage read failed');
          },
          setItem: () => {
            throw new Error('Storage write failed');
          },
          removeItem: () => {
            throw new Error('Storage remove failed');
          },
        }),
      });
      saveAppState(failingOperationsKey, { ...fallback, selectedModuleId: 'module-two' });
      expect(loadAppState(failingOperationsKey, fallback, normalizeAppState).selectedModuleId).toBe('module-two');
      expect(isMemoryFallbackActive()).toBe(true);
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, 'localStorage', descriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });

  it('does not overwrite learner data from an unsupported local storage version', () => {
    const key = 'unsupported-version-state';
    const fallback: AppState = {
      resumeModuleId: null,
      currentQuestionId: null,
      selectedModuleId: null,
      studySectionId: null,
      reviewQueue: {},
      moduleProgress: {},
      answeredQuestions: {},
      examSession: null,
      retryQuestionId: null,
      lastUpdatedAt: null,
    };
    const values = new Map<string, string>();
    const raw = JSON.stringify({ version: 99, data: { selectedModuleId: 'future-module' } });
    values.set(key, raw);
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: (storageKey: string) => values.get(storageKey) ?? null,
          setItem: (storageKey: string, value: string) => values.set(storageKey, value),
          removeItem: (storageKey: string) => values.delete(storageKey),
        },
      });

      expect(loadAppState(key, fallback, normalizeAppState)).toEqual(fallback);
      saveAppState(key, { ...fallback, selectedModuleId: 'module-one' });
      expect(values.get(key)).toBe(raw);
      expect(isMemoryFallbackActive()).toBe(true);
    } finally {
      removeAppState(key);
      if (descriptor) {
        Object.defineProperty(globalThis, 'localStorage', descriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });

  it('normalizes damaged local state without discarding valid progress', () => {
    const fallback: AppState = {
      resumeModuleId: null,
      currentQuestionId: null,
      selectedModuleId: null,
      studySectionId: null,
      reviewQueue: {},
      moduleProgress: {},
      answeredQuestions: {},
      examSession: null,
      retryQuestionId: null,
      lastUpdatedAt: null,
    };
    const normalized = normalizeAppState({
      selectedModuleId: 'module-one',
      reviewQueue: { 'module-one': ['q1', 42] },
      moduleProgress: {
        'module-one': { seen: 2, correct: 99, total: 3, lastPracticedAt: '2026-11-10T12:00:00.000Z', status: 'invalid' },
      },
      answeredQuestions: { 'module-one::q1': 1, q1: 0, multi: [0, 2], text: 'answer', invalid: { value: 1 } },
      examSession: { moduleId: 'module-one', questionIds: ['q1'], answers: {}, currentIndex: 9, startedAt: 1_000, deadlineAt: 61_000, status: 'active', completedAt: null },
      retryQuestionId: 7,
    }, fallback);

    expect(normalized.selectedModuleId).toBe('module-one');
    expect(normalized.reviewQueue).toEqual({ 'module-one': ['q1'] });
    expect(normalized.moduleProgress['module-one']).toEqual({
      moduleId: 'module-one',
      seen: 2,
      correct: 2,
      total: 3,
      lastPracticedAt: '2026-11-10T12:00:00.000Z',
      status: 'in-progress',
    });
    expect(normalized.answeredQuestions).toEqual({
      'module-one::q1': 1,
      q1: 0,
      multi: [0, 2],
      text: 'answer',
    });
    expect(normalized.examSession).toBeNull();
    expect(normalized.retryQuestionId).toBeNull();

    const legacy = normalizeAppState({ answeredQuestions: { q1: 0 } }, fallback);
    expect(legacy.answeredQuestions).toEqual({ q1: 0 });
    expect(legacy.examSession).toBeNull();
    expect(legacy.retryQuestionId).toBeNull();
  });
});
