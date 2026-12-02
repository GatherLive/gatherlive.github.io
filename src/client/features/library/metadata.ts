import {quizTags} from '../../core/tags.js';
import type {Quiz} from '../../../shared/types.js';

export type QuizSummary = Omit<Quiz,'questions'> & {questionCount?: number; firstQuestion?: string};

export function quizMetadata(rows: unknown): QuizSummary[] {
    if (!Array.isArray(rows)) throw new Error('Could not load quizzes.');
    const text = (value: unknown, length: number) => typeof value === 'string' ? value.slice(0,length) : undefined;
    return rows.flatMap(quiz => {
        if (!quiz || typeof quiz.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(quiz.id)) return [];
        const count = Array.isArray(quiz.questions) ? quiz.questions.length : quiz.questionCount;
        return [{
            id:quiz.id, title:text(quiz.title,120)||'Untitled quiz', tags:quizTags(quiz),
            created_at:text(quiz.created_at,64), updated_at:text(quiz.updated_at,64), last_hosted_at:text(quiz.last_hosted_at,64),
            firstQuestion:text(quiz.firstQuestion ?? quiz.questions?.[0]?.type,24),
            questionCount:Number.isSafeInteger(count)&&count>=0&&count<=500?count:undefined
        }];
    });
}
