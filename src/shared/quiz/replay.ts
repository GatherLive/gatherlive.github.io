import type {GameReplayMode, GameReplayQuestions, GameSettings, Question} from '../types.js';

export function unaskedQuestions(questions: Question[], timings: Record<string, unknown>) {
  return questions.filter(question => !Object.hasOwn(timings, question.id));
}

/** Keep each question once in the room checkpoint, including images. */
export function replayQuestions(
  mode: GameReplayMode,
  current: Question[],
  settings: GameSettings,
  timings: Record<string, unknown>,
  source?: GameReplayQuestions
) {
  const order = source?.order ?? current.map(question => question.id);
  const rounds = source?.rounds ?? settings.rounds;
  const all = new Map([...current, ...(source?.inactive ?? [])].map(question => [question.id, question]));
  const questions = mode === 'all' ? order.map(id => all.get(id)) : unaskedQuestions(current, timings);
  const included = new Set(questions.map(question => question.id));
  const nextRounds = rounds.map(round => ({
    ...round, questionIds: round.questionIds.filter(id => included.has(id))
  })).filter(round => round.questionIds.length);
  return {
    questions,
    rounds: nextRounds,
    source: included.size < order.length ? {
      order, rounds, inactive: order.filter(id => !included.has(id)).map(id => all.get(id))
    } : undefined
  };
}
