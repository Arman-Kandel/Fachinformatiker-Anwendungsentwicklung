import type { Module, ModuleSummary, QuizSet } from '../../types';
import ap1IndexData from '../../../content/ap1/index.json';
import ap2IndexData from '../../../content/ap2/index.json';
import sourceCatalogData from '../../../sources/catalog.json';

const moduleFiles = import.meta.glob<Module>('../../../content/{ap1,ap2}/*/module.json', {
  eager: true,
  import: 'default',
});
const quizFiles = import.meta.glob<QuizSet>('../../../content/{ap1,ap2}/*/quiz.json', {
  eager: true,
  import: 'default',
});
const moduleEntries = Object.entries(moduleFiles).sort(([left], [right]) => left.localeCompare(right));
const moduleCatalog = moduleEntries.map(([, module]) => module);
const quizCatalog: Record<string, QuizSet> = Object.fromEntries(moduleEntries.map(([path, module]) => {
  const quiz = quizFiles[path.replace('module.json', 'quiz.json')];
  if (!quiz) {
    throw new Error(`Quiz fehlt für Modul ${module.moduleId}`);
  }
  return [module.moduleId, quiz];
}));

type ModuleIndexEntry = typeof ap1IndexData.modules[number];
type ExamRelevance = ModuleSummary['examRelevance'];
const examIndexData = [ap1IndexData, ap2IndexData];

function isExamRelevance(value: string): value is ExamRelevance {
  return value === 'hoch' || value === 'mittel' || value === 'niedrig';
}

const moduleIndex: ModuleSummary[] = examIndexData.flatMap((examData) =>
  examData.modules.map((entry: ModuleIndexEntry) => {
    if (!isExamRelevance(entry.examRelevance)) {
      throw new Error(`Ungültige Prüfungsrelevanz für Modul ${entry.moduleId}`);
    }

    return {
      ...entry,
      exam: examData.exam,
      examRelevance: entry.examRelevance,
    };
  })
);

export function getModuleCatalog(): Module[] {
  return moduleCatalog;
}

export function getModuleById(moduleId: string): Module | undefined {
  return moduleCatalog.find((module) => module.moduleId === moduleId);
}

export function getModuleSummaryList(): ModuleSummary[] {
  return moduleIndex;
}

export function getQuizByModuleId(moduleId: string): QuizSet | undefined {
  return quizCatalog[moduleId];
}

export function getApprovedSourceUrl(sourceId: string): string | null {
  const source = sourceCatalogData.sources.find((entry) => entry.sourceId === sourceId && entry.status === 'approved');
  return source?.url ?? null;
}

export function getModuleIndex(): ModuleSummary[] {
  return moduleIndex;
}
