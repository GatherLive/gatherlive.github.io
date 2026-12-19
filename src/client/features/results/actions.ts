import {lifeStandings, resultHasPoints, startingLives} from './lives.js';
import type {AppContext} from '../../app/context.js';
import { download, slug, dateLabel, esc, $ } from '../../core/dom.js';
import { accountScope, saveReportsSnapshot } from '../../core/view-cache.js';
import { isDashboardRoute, navigate, rememberResults } from '../../core/route.js';
export function createFeaturesResultsActions(context: AppContext) {
    const S = context.state;
    const csvFor = (...args) => context.csvFor(...args);
    const modal = (...args) => context.modal(...args);
    const roundHistory = (...args) => context.roundHistory(...args);
    const leaderboard = (...args) => context.leaderboard(...args);
    const activeUser = (...args) => context.activeUser(...args);
    const db = (...args) => context.db(...args);
    const closeModal = (...args) => context.closeModal(...args);
    const renderDashboard = (...args) => context.renderDashboard(...args);
    const toast = (...args) => context.toast(...args);
    return { actions: {
            'report-csv': async el => {
                const report = await context.loadSavedReport(el.dataset.id), results = report.results ?? {};
                if (results.basic?.version === 1 && !Array.isArray(results.questions)) {
                    const {downloadBasicResults} = await import('./basic-sheet.js');
                    downloadBasicResults(results.basic, report.quiz_title || 'Quiz');
                    return;
                }
                const ranked = results.competition?.rankedByElimination === true;
                const standings = (ranked ? results.overallLeaderboard : results.leaderboard) ?? results.players ?? (Array.isArray(results) ? results : []);
                download(`${slug(report.quiz_title || 'quiz')}-results.csv`, csvFor(standings, results.roundResults || [], startingLives(results), results.competition?.winners ?? results.winners ?? [], resultHasPoints(results), ranked), 'text/csv;charset=utf-8');
            },
            'open-results': el => {
                const source = el.dataset.source, id = el.dataset.id, view = el.dataset.view, room = el.dataset.room;
                if (!source || !id) return;
                const parts = view ? [source, id, view, ...(room ? [room] : [])] : [source, id];
                rememberResults(parts);
                void navigate('/results', { state: { results: parts } });
            },
            'report-view': async el => { const item = S.reports.find(r => r.id === el.dataset.id); if (item?.isDetailed || item?.isBasic) {
                const parts = ['saved', item.id];
                rememberResults(parts);
                void navigate('/results', { state: { results: parts } });
                return;
            } const report=await context.loadSavedReport(el.dataset.id); if(!isDashboardRoute())return; const players = report.results?.leaderboard || report.results?.players || (Array.isArray(report.results) ? report.results : []); modal(report.quiz_title || 'Quiz results', `<p>${dateLabel(report.created_at)} · Code ${esc(report.room_code)}</p><div class="report-detail">${report.results?.roundResults?.length ? roundHistory(report.results.roundResults, true, startingLives(report.results)) : startingLives(report.results ?? {}) ? lifeStandings(report.results.overallLeaderboard ?? players, startingLives(report.results), {points: resultHasPoints(report.results)}) : leaderboard(players)}</div>`, `<button class="btn primary" data-action="report-csv" data-id="${esc(report.id)}">Download CSV</button>`); },
            'delete-report': el => {
                const report = S.reports.find(item => item.id === el.dataset.id);
                if (!report)
                    return;
                modal('Delete saved results?', `<p>Are you sure you want to delete the saved results for “${esc(report.quiz_title || 'this quiz')}”? This can’t be undone.</p><div id="delete-report-error" role="alert"></div>`, `<button class="btn danger" data-action="confirm-delete-report" data-id="${esc(report.id)}">Delete results</button>`);
            },
            'confirm-delete-report': async (el) => {
                const id = el.dataset.id, owner = activeUser()?.id;
                if (!owner || !S.reports.some(item => item.id === id))
                    throw new Error('Refresh your saved results and try again.');
                await db(`giveaway_reports?id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(owner)}`, { method: 'DELETE' });
                if (activeUser()?.id !== owner)
                    return;
                S.reports = S.reports.filter(item => item.id !== id); S.reportTotal=Math.max(0,(S.reportTotal||1)-1);
                saveReportsSnapshot(accountScope(S), { reports: S.reports, total: S.reportTotal ?? S.reports.length, page: S.reportPage || 0 });
                if ($('[data-action="confirm-delete-report"]')?.dataset.id === id)
                    closeModal();
                if (isDashboardRoute()) {
                    renderDashboard();
                    await context.loadSavedReports(S.reportPage || 0, true, true);
                    $('[data-action="dashboard-tab"][data-tab="reports"]')?.focus({ preventScroll: true });
                }
                toast('Saved results deleted.');
            }
        } };
}
