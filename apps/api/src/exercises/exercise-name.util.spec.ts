import { normalizeExerciseName, titleCaseExerciseName } from './exercise-name.util';

describe('exercise-name.util (BUG-07)', () => {
  it('normalizes case, accents and whitespace', () => {
    expect(normalizeExerciseName('Agachamento Livre')).toBe('agachamento livre');
    expect(normalizeExerciseName('  Agachamento   livre ')).toBe('agachamento livre');
    expect(normalizeExerciseName('Flexão de Braços')).toBe('flexao de bracos');
  });

  it('title-cases pt-BR names keeping small words lower', () => {
    expect(titleCaseExerciseName('agachamento livre')).toBe('Agachamento Livre');
    expect(titleCaseExerciseName('supino reto com barra')).toBe('Supino Reto com Barra');
    expect(titleCaseExerciseName('flexão de braços')).toBe('Flexão de Braços');
  });
});
