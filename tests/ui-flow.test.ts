import { describe, expect, it } from 'vitest';

import { transitionUiFlow } from '../src/lib/ui-flow';

describe('UI flow transitions', () => {
  it('moves through settings and back to learning', () => {
    expect(transitionUiFlow('learning', 'open-settings')).toBe('settings');
    expect(transitionUiFlow('settings', 'close-settings')).toBe('learning');
    expect(transitionUiFlow('learning', 'close-settings')).toBeNull();
  });

  it('requires an active exam to end before returning to learning', () => {
    expect(transitionUiFlow('learning', 'start-exam')).toBe('exam-active');
    expect(transitionUiFlow('exam-active', 'complete-exam')).toBe('exam-result');
    expect(transitionUiFlow('exam-active', 'expire-exam')).toBe('exam-result');
    expect(transitionUiFlow('exam-result', 'close-exam')).toBe('learning');
    expect(transitionUiFlow('exam-active', 'close-exam')).toBe('learning');
  });

  it('blocks learning, settings, and import actions during an exam', () => {
    for (const state of ['exam-active', 'exam-result'] as const) {
      expect(transitionUiFlow(state, 'select-module')).toBeNull();
      expect(transitionUiFlow(state, 'quick-test')).toBeNull();
      expect(transitionUiFlow(state, 'open-settings')).toBeNull();
      expect(transitionUiFlow(state, 'import-state')).toBeNull();
      expect(transitionUiFlow(state, 'export-state')).toBe(state);
      expect(transitionUiFlow(state, 'toggle-sound')).toBe(state);
      expect(transitionUiFlow(state, 'change-menu')).toBe(state);
    }
  });

  it('allows only settings actions while settings is open', () => {
    expect(transitionUiFlow('settings', 'start-exam')).toBeNull();
    expect(transitionUiFlow('settings', 'answer-practice')).toBeNull();
    expect(transitionUiFlow('settings', 'reset-state')).toBe('learning');
    expect(transitionUiFlow('settings', 'import-state')).toBe('settings');
  });
});
