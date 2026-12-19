import type {AppContext} from '../../app/context.js';
import { $, esc } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import {basicFromReport} from '../../core/basic-results.js';
import {accountViewScope} from '../../core/view-cache.js';
import {hasDetails} from './data.js';
export function createFeaturesResultsPage(context: AppContext) {
    const S = context.state;
    const activeUser = (...args) => context.activeUser(...args);
    const loading = (...args) => context.loading(...args);
    const backend = (...args) => context.backend(...args);
    const db = (...args) => context.db(...args);
    const shell = (...args) => context.shell(...args);
    const toast = (...args) => context.toast(...args);
    async function showResults(parts, version) {
        const cancel=loading('Loading results…','Results'),scope=accountViewScope(S);
        const current=()=>version===context.routeVersion&&scope===accountViewScope(S);
        try {
            const [source, id, view, roomCode] = parts;
            const live = source === 'live' && /^\d{6}$/.test(id || '');
            if (!live && !(source === 'saved' && /^[a-f0-9-]{36}$/i.test(id || '')))
                throw new Error('Choose a result from your dashboard.');
            const owner = activeUser()?.id;
            const record = live ? (await backend(`/api/rooms/${id}/report`,null,'GET',true,{signal:AbortSignal.timeout(12000)})).report : await context.loadSavedReport(id);
            if (!current()) return;
            const detail = hasDetails(record?.results);
            const hasBasic = record?.results?.basic?.version === 1;
            const showBasic = !live && (view === 'basic' && (hasBasic || detail) || !detail && hasBasic);
            if (!record || !detail && !showBasic)
                throw new Error('These saved results are unavailable.');
            if (!document.querySelector<HTMLLinkElement>('link[data-results-style]')) {
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                const release = document.querySelector<HTMLMetaElement>('meta[name="gather-release"]')?.content;
                link.href = release ? '/results.css?v=' + encodeURIComponent(release) : '/results.css';
                link.dataset.resultsStyle = 'true';
                document.head.append(link);
            }
            if (showBasic) {
                const {basicResultsView} = await import('./basic-sheet.js');
                if (!current()) return;
                shell('<div id="host-results"></div>');
                const root = $('#host-results');
                const report = record.results;
                const basic = basicFromReport(report);
                const back = /^\d{6}$/.test(roomCode ?? '') && report.code === roomCode ? `/room/${roomCode}` : '/dashboard';
                S.disposeResults = basicResultsView(root, basic, record.quiz_title || report.title || 'Basic results', back);
                return;
            }
            const [{mountResults},detailState] = await Promise.all([import('./index.js'),live?
                db(`giveaway_reports?id=eq.${record.id}&owner_id=eq.${encodeURIComponent(owner)}&results->>detailVersion=eq.1&select=id`,{signal:AbortSignal.timeout(5000)}).catch(()=>[]):[]]);
            if (!current()) return;
            const detailsSaved = !live || detailState.length > 0;
            shell('<div id="host-results"></div>');
            const root=$('#host-results');
            S.disposeResults = mountResults(root, { report: { ...record.results, title: record.title || record.quiz_title || record.results.title }, saved: detailsSaved, onNotice: toast, backIcon: icon('back', 14), back: live ? `/room/${id}` : '/dashboard', isActive: () => version === context.routeVersion && root.isConnected,
                ...(live ? { onSave: () => backend(`/api/rooms/${id}/report`, { detailed: true, reportId: record.id }) } : {}) });
        }
        catch (error) {
            if (current()&&error.name!=='AbortError')
                shell(`<main class="page"><h1>Results unavailable</h1><p class="muted" style="margin:20px 0">${esc(error.message)}</p><a class="btn" href="/dashboard">My quizzes</a></main>`);
        } finally {cancel();}
    }
    return { showResults };
}
