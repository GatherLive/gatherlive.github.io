import type {AppContext} from '../../app/context.js';
import {esc} from '../../core/dom.js';

export function basicResultStatus(context: AppContext, reportId: string) {
    if (!reportId) return '';
    const state = context.state.basicSave;
    if (state?.id !== reportId || state.status === 'saving') return '<span class="muted">Saving basic results…</span>';
    if (state.status === 'failed') return '<span class="muted">Basic results could not be saved.</span> <button type="button" class="quiet-button" data-action="retry-basic-results">Retry</button>';
    return `<button type="button" class="quiet-button" data-action="open-results" data-source="saved" data-id="${esc(reportId)}" data-view="basic" data-room="${esc(context.state.room?.code || '')}">Basic results</button>`;
}

// Use the host's normal account session. No report contents or credentials are stored on the device.
export async function saveBasicResults(context: AppContext) {
    const S = context.state, room = S.room, reportId = S.roomState?.reportId;
    if (room?.role !== 'host' || S.roomState?.phase !== 'finished' || !reportId) return;
    if (S.basicSave?.id === reportId && S.basicSave.status !== 'failed') return;
    const current = () => S.room === room && S.roomState?.reportId === reportId;
    const set = (status: 'saving' | 'saved' | 'failed') => {
        if (S.basicSave?.id !== reportId) return;
        S.basicSave = {id: reportId, status};
        const node = document.querySelector<HTMLElement>('[data-basic-result-status]');
        if (current() && node) node.innerHTML = basicResultStatus(context, reportId);
    };
    S.basicSave = {id: reportId, status: 'saving'};
    set('saving');
    try {
        for (let attempt = 0; ; attempt++) {
            try {
                await context.backend(`/api/rooms/${room.code}/report`, {reportId, automatic: true});
                break;
            } catch (error) {
                if (attempt === 2 || !current() || !(error instanceof TypeError || error.status === 429 || error.status >= 500)) throw error;
                await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)));
                if (!current()) throw error;
            }
        }
        set('saved');
    } catch {
        set('failed');
    }
}
