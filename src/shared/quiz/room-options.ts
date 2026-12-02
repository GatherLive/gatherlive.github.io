import type {GameSettings, Question, QuestionPlaySettings, RoomPlayer, TeamId, TeamSettings} from '../types.js';

export const roomSettingKeys = [
    'scoring', 'shuffleQuestions', 'shuffleOptions', 'shuffleTrueFalse', 'allowLateJoin',
    'showLeaderboard', 'showQuestionType', 'showAnswerOptions', 'participantLimit',
    'questionDelay', 'roundsEnabled', 'competition', 'game'
] as const;

export function questionPlaySettings(settings: GameSettings): QuestionPlaySettings {
    const {scoring, questionDelay, showLeaderboard, showQuestionType, showAnswerOptions, game} = settings;
    return {scoring, questionDelay, showLeaderboard, showQuestionType, showAnswerOptions, game: game ?? null};
}

export function orderRoomQuestions(questions: Question[], order: string[], settings: GameSettings, shuffle: (ids: string[]) => string[]) {
    const groups = settings.roundsEnabled ? settings.rounds.map(round => round.questionIds) : [order];
    const byId = new Map(questions.map(question => [question.id, question]));
    return groups.flatMap(ids => (settings.shuffleQuestions ? shuffle(ids) : ids).map(id => byId.get(id)));
}

// Keep a player's team whenever it fits. Only unassigned players are balanced.
export function allocateRoomTeams(players: RoomPlayer[], teams?: TeamSettings) {
    const assignments = new Map<string, TeamId>();
    if (!teams) return assignments;
    const seats = {a: 0, b: 0}, unassigned: RoomPlayer[] = [];
    if (players.length > teams.a + teams.b) return null;
    for (const player of players) {
        const team = player.team;
        if (team && seats[team] < teams[team]) {
            seats[team]++;
            assignments.set(player.id, team);
        } else unassigned.push(player);
    }
    for (const player of unassigned) {
        const team = seats.a >= teams.a ? 'b' : seats.b >= teams.b ? 'a' :
            !seats.a || !seats.b ? (!seats.a ? 'a' : 'b') : seats.a * teams.b <= seats.b * teams.a ? 'a' : 'b';
        seats[team]++;
        assignments.set(player.id, team);
    }
    return assignments;
}
