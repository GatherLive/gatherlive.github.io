import type {BasicResults, DataRecord, PlayerAnswer, Question, TeamId} from '../../shared/types.js';

const opinion = new Set(['poll', 'word_cloud', 'open_ended', 'slide']);
export function makeBasicResults(
    questions: Question[],
    timings: Record<string, unknown> | undefined,
    players: Array<{name: string; answers?: Record<string, PlayerAnswer>; overallScore?: number; score?: number; lives?: number; eliminatedOn?: number; team?: TeamId}>,
    metrics: {startingLives?: number; showPoints?: boolean} = {}
): BasicResults {
    const shown = timings ? questions.filter(question => Object.hasOwn(timings, question.id)) : questions;
    return {
        version: 1,
        questions: shown.map(question => question.prompt),
        ...metrics,
        participants: players.map(player => ({
            name: player.name,
            marks: shown.map(question => {
                if ((!question.competition?.mode || question.competition.mode === 'classic') && opinion.has(question.type)) return '-';
                const answer = player.answers && Object.hasOwn(player.answers, question.id) ? player.answers[question.id] : null;
                return answer?.awarded !== false && typeof answer?.correct === 'boolean' ? (answer.correct ? '+' : 'x') : '-';
            }).join(''),
            ...(metrics.showPoints ? {points: player.overallScore ?? player.score ?? 0} : {}),
            ...(Number.isInteger(player.lives) ? {lives: player.lives} : {}),
            ...(Number.isInteger(player.eliminatedOn) ? {eliminatedOn: player.eliminatedOn} : {}),
            ...(player.team ? {team: player.team} : {})
        }))
    };
}

/** Older detailed reports can supply the metrics absent from their original basic sheet. */
export function basicFromReport(report: DataRecord): BasicResults {
    const existing = report.basic?.version === 1 ? report.basic as BasicResults : null;
    if (existing && (existing.showPoints !== undefined || !Array.isArray(report.players))) return existing;
    const startingLives = report.competition?.lives ?? report.settings?.competition?.lives ?? 0;
    const standings = new Map<string, DataRecord>((report.overallLeaderboard ?? report.leaderboard ?? []).map(player => [player.id, player]));
    const players = (report.players ?? []).map(player => ({
        ...player,
        lives: player.lives ?? standings.get(player.id)?.lives,
        eliminatedOn: standings.get(player.id)?.elimination?.question ?? player.elimination?.question
    }));
    const showPoints = !startingLives || (report.hasPoints ?? players.some(player => (player.overallScore ?? player.score) > 0));
    return makeBasicResults(report.questions ?? [], report.questionTimings, players, {startingLives, showPoints});
}
