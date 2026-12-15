export type SourceRef = {
  sourceId: string;
  quote: string;
  section: string;
  type?: string;
};

export type ModuleSection = {
  id: string;
  type: 'theory' | 'summary';
  title: string;
  content: string;
  sourceRefs: SourceRef[];
};

export type Module = {
  moduleId: string;
  exam: string;
  title: string;
  difficulty: 'leicht' | 'mittel' | 'schwer';
  status: string;
  tags: string[];
  learningObjectives: string[];
  dependencies: string[];
  sourceRefs: SourceRef[];
  sections: ModuleSection[];
};

type QuestionBase = {
  id: string;
  question: string;
  explanation: string;
  sourceRefs: SourceRef[];
};

export type Question =
  | (QuestionBase & {
      type?: 'single-choice' | 'true-false';
      options: string[];
      correctIndex: number;
    })
  | (QuestionBase & {
      type: 'multiple-select';
      options: string[];
      correctIndices: number[];
    })
  | (QuestionBase & {
      type: 'short-answer';
      acceptedAnswers: string[];
    })
  | (QuestionBase & {
      type: 'ordering';
      items: string[];
      correctOrder: number[];
    });

export type QuestionAnswer = number | number[] | string;

export type QuizSet = {
  quizId: string;
  title: string;
  questions: Question[];
};

export type ModuleSummary = {
  moduleId: string;
  title: string;
  exam: string;
  difficulty: string;
  estimatedMinutes: number;
  sourceRefs: SourceRef[];
  examRelevance: 'hoch' | 'mittel' | 'niedrig';
};

export type ModuleProgress = {
  moduleId: string;
  seen: number;
  correct: number;
  total: number;
  lastPracticedAt: string;
  status: 'not-started' | 'in-progress' | 'completed';
};

export type ModuleOverview = {
  moduleId: string;
  title: string;
  exam: string;
  difficulty: string;
  percent: number;
  mastery: 'starter' | 'learning' | 'ready' | 'mastered';
  status: 'not-started' | 'in-progress' | 'completed';
};

export type StudyAgendaItem = {
  moduleId: string;
  title: string;
  kind: 'review' | 'continue';
  questionId: string;
  pendingCount: number;
};

export type ExamSession = {
  moduleId: string;
  questionIds: string[];
  answers: Record<string, QuestionAnswer>;
  currentIndex: number;
  startedAt: number;
  deadlineAt: number;
  status: 'active' | 'completed' | 'expired';
  completedAt: number | null;
};

export type AppState = {
  resumeModuleId: string | null;
  currentQuestionId: string | null;
  selectedModuleId: string | null;
  studySectionId: string | null;
  reviewQueue: Record<string, string[]>;
  moduleProgress: Record<string, ModuleProgress>;
  answeredQuestions: Record<string, QuestionAnswer>;
  examSession?: ExamSession | null;
  retryQuestionId?: string | null;
  xp?: number;
  coins?: number;
  ownedStoreItems?: string[];
  equippedTheme?: string;
  equippedCelebration?: string;
  lastUpdatedAt: string | null;
};
