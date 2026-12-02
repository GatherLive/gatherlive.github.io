import type {BasicResults} from '../../../shared/types.js';
import {download, esc, slug} from '../../core/dom.js';
import {icon} from '../../core/icons.js';
import {csv} from './data.js';
import {resultLives, livesText} from './lives.js';
import {competitionTeamName} from '../live/competition.js';

const MARKS = {
    '+': {symbol: '✓', label: 'Correct', style: 'is-correct'},
    x: {symbol: '×', label: 'Incorrect', style: 'is-incorrect'},
    '-': {symbol: '—', label: 'No graded answer', style: 'is-ungraded'}
};
const mark = (value: string) => value === '+' || value === 'x' ? MARKS[value] : MARKS['-'];
const QUESTION_PAGE = 25, PARTICIPANT_PAGE = 16;

export function downloadBasicResults(report: BasicResults, title: string) {
    download(`${slug(title)}-basic-results.csv`, csv([
        ['Question', ...report.participants.map(player => player.name)],
        ...report.questions.map((question, index) => [question, ...report.participants.map(player => mark(player.marks[index]).symbol)]),
        ...(report.showPoints ? [['Total points', ...report.participants.map(player => player.points ?? '')]] : []),
        ...(report.startingLives ? [['Lives left', ...report.participants.map(player => livesText(player.lives))],
            ...(report.participants.some(player => player.eliminatedOn) ? [['Eliminated on question', ...report.participants.map(player => player.eliminatedOn ?? '')]] : [])] : []),
        ...(report.participants.some(player => player.team) ? [['Team', ...report.participants.map(player => player.team ? competitionTeamName(player.team) : '')]] : [])
    ]), 'text/csv;charset=utf-8');
}

export function basicResultsView(root: HTMLElement, report: BasicResults, title: string, back: string) {
    let questionPage = 0, participantPage = 0;
    function pager(label: string, id: string, page: number, size: number, count: number) {
        if (count <= size) return '';
        return `<div class="basic-report-pager" aria-label="${label} pages">
            <span class="small muted">${label[0].toUpperCase() + label.slice(1)} ${page * size + 1}–${Math.min((page + 1) * size, count)} of ${count}</span>
            <button class="icon-btn" type="button" data-sheet-step="${id}-prev" aria-label="Previous ${label}" ${page ? '' : 'disabled'}>${icon('back', 16)}</button>
            <button class="icon-btn" type="button" data-sheet-step="${id}-next" aria-label="Next ${label}" ${(page + 1) * size < count ? '' : 'disabled'}>${icon('arrow', 16)}</button>
        </div>`;
    }
    function render() {
        const offset = questionPage * QUESTION_PAGE;
        const questions = report.questions.slice(offset, offset + QUESTION_PAGE);
        const participants = report.participants.slice(participantPage * PARTICIPANT_PAGE, (participantPage + 1) * PARTICIPANT_PAGE);
        const scroll = root.querySelector('.basic-report-grid')?.scrollLeft ?? 0;
        root.innerHTML = `<main class="page analytics basic-report"><header class="page-heading analytics-heading">
            <a href="${esc(back)}" class="quiet-button back-link heading-back" aria-label="Back to results">${icon('back', 14)}</a><h1>${esc(title)}</h1>
            <button class="quiet-button" type="button" data-sheet-step="download">${icon('download', 16)} CSV</button></header>
            <section class="basic-report-section" aria-label="Basic results">
            <div class="basic-report-heading"><p class="basic-report-key small muted">✓ Correct · × Incorrect · — No graded answer</p>
            ${pager('participants', 'participants', participantPage, PARTICIPANT_PAGE, report.participants.length)}</div>
            <div class="table-wrap basic-report-table basic-report-grid" tabindex="0" role="region" aria-label="Questions and participants">
            <table><thead><tr><th scope="col">Question</th>${participants.map(player => `<th scope="col" dir="auto">${esc(player.name)}</th>`).join('')}</tr></thead>
            <tbody>${questions.map((question, index) => `<tr><th scope="row" dir="auto"><span class="basic-question-number">${offset + index + 1}.</span> ${esc(question)}</th>${participants.map(player => {
                const {symbol, label, style} = mark(player.marks[offset + index]);
                return `<td class="${style}"><span aria-hidden="true">${symbol}</span><span class="sr-only">${label}</span></td>`;
            }).join('')}</tr>`).join('') || `<tr><td colspan="${participants.length + 1}" class="muted">No questions were shown.</td></tr>`}</tbody>
            ${participants.length ? `<tfoot>
                ${report.showPoints ? `<tr><th scope="row">Total points</th>${participants.map(player => `<td>${Number.isFinite(player.points) ? player.points.toLocaleString() : '—'}</td>`).join('')}</tr>` : ''}
                ${report.startingLives ? `<tr><th scope="row">Lives left</th>${participants.map(player => `<td>${
                    resultLives(player.lives, report.startingLives, player.eliminatedOn ? {question: player.eliminatedOn} : undefined)
                }</td>`).join('')}</tr>` : ''}
                ${report.participants.some(player => player.team) ? `<tr><th scope="row">Team</th>${participants.map(player => `<td>${player.team ? competitionTeamName(player.team) : '—'}</td>`).join('')}</tr>` : ''}
            </tfoot>` : ''}</table></div>
            ${participants.length ? '' : '<p class="muted basic-report-empty">No participants.</p>'}
            ${pager('questions', 'questions', questionPage, QUESTION_PAGE, report.questions.length)}</section>
        </main>`;
        root.querySelector('.basic-report-grid').scrollLeft = scroll;
    }
    const click = (event: Event) => {
        const action = (event.target as HTMLElement).closest<HTMLElement>('[data-sheet-step]')?.dataset.sheetStep;
        if (action === 'download') return downloadBasicResults(report, title);
        if (!action) return;
        const [section, direction] = action.split('-'), step = direction === 'next' ? 1 : -1;
        if (section === 'questions') questionPage += step;
        else participantPage += step;
        render();
        const focus = root.querySelector<HTMLButtonElement>(`[data-sheet-step="${action}"]:not(:disabled)`) ??
            root.querySelector<HTMLButtonElement>(`[data-sheet-step^="${section}-"]:not(:disabled)`);
        focus?.focus({preventScroll: true});
    };
    root.addEventListener('click', click);
    render();
    return () => root.removeEventListener('click', click);
}
