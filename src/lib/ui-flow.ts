export type UiFlowState = 'learning' | 'settings' | 'exam-active' | 'exam-result';

export type UiFlowEvent =
  | 'open-settings'
  | 'close-settings'
  | 'select-module'
  | 'open-agenda'
  | 'quick-test'
  | 'answer-practice'
  | 'edit-answer'
  | 'navigate-practice'
  | 'change-stage'
  | 'change-menu'
  | 'start-exam'
  | 'answer-exam'
  | 'complete-exam'
  | 'expire-exam'
  | 'close-exam'
  | 'import-state'
  | 'reset-state'
  | 'export-state'
  | 'toggle-sound';

const allowedEvents: Record<UiFlowState, readonly UiFlowEvent[]> = {
  learning: [
    'open-settings',
    'select-module',
    'open-agenda',
    'quick-test',
    'answer-practice',
    'edit-answer',
    'navigate-practice',
    'change-stage',
    'change-menu',
    'start-exam',
    'import-state',
    'export-state',
    'toggle-sound',
  ],
  settings: ['close-settings', 'import-state', 'reset-state', 'export-state', 'toggle-sound'],
  'exam-active': ['edit-answer', 'answer-exam', 'complete-exam', 'expire-exam', 'close-exam', 'change-menu', 'export-state', 'toggle-sound'],
  'exam-result': ['close-exam', 'change-menu', 'export-state', 'toggle-sound'],
};

export function transitionUiFlow(current: UiFlowState, event: UiFlowEvent): UiFlowState | null {
  if (!allowedEvents[current].includes(event)) return null;

  switch (event) {
    case 'open-settings':
      return 'settings';
    case 'close-settings':
    case 'reset-state':
    case 'close-exam':
      return 'learning';
    case 'start-exam':
      return 'exam-active';
    case 'complete-exam':
    case 'expire-exam':
      return 'exam-result';
    default:
      return current;
  }
}
