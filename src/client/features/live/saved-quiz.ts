import type {AppContext} from '../../app/context.js';
import {esc, $} from '../../core/dom.js';
import type {Quiz} from '../../../shared/types.js';

const validId = (id: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);

export function addQuestionsControl(available: boolean) {
    return available ? '<details class="room-advanced" data-room-advanced="continue"><summary>Advanced features</summary><button type="button" class="quiet-button" data-action="saved-quiz-open" data-mode="continue" data-needs-connection>Add questions</button></details>' : '';
}

export function createSavedQuizActions(context: AppContext) {
    const S = context.state;
    async function open(button: HTMLButtonElement) {
        const room = S.room, info = S.roomState?.quizChange, mode = button.dataset.mode;
        if (!S.connected || room?.role !== 'host' || !info?.reportId || !['continue', 'restart'].includes(mode)) return;
        const append = mode === 'continue';
        if (append ? !info.capacity : S.roomState.phase !== 'finished') return;
        const owner = context.activeUser()?.id;
        if (!owner) return;
        const query = 'giveaway_quizzes?owner_id=eq.' + encodeURIComponent(owner);
        context.modal(append ? 'Add questions' : 'Host another quiz', '<div id="room-saved-quiz-picker" role="region" aria-label="Saved quizzes"><p class="muted" role="status">Loading quizzes…</p></div>');
        const picker = $<HTMLElement>('#room-saved-quiz-picker');
        const active = () => picker?.isConnected && S.room === room && context.activeUser()?.id === owner;
        const eligible = () => active() && S.roomState?.quizChange?.reportId === info.reportId &&
            (append ? S.roomState.quizChange.atQuestion === info.atQuestion && S.roomState.quizChange.capacity > 0 : S.roomState?.phase === 'finished');
        let quizzes: Pick<Quiz, 'id' | 'title'>[];
        try { quizzes = await context.db(query + '&select=id,title&order=updated_at.desc'); }
        catch (error) { if (active()) picker.innerHTML = `<p class="error-note" role="alert">${esc(error.message)}</p>`; return; }
        if (!active()) return;
        if (!quizzes.length) { picker.innerHTML = '<p class="muted">No saved quizzes yet.</p>'; return; }
        picker.innerHTML = `<form class="room-quiz-picker"><div class="field"><label for="saved-live-quiz">Saved quiz</label><select id="saved-live-quiz" required><option value="">Choose a quiz</option>${
            quizzes.map(quiz => `<option value="${esc(quiz.id)}">${esc(quiz.title)}</option>`).join('')
        }</select></div><div data-quiz-questions></div><div class="field room-quiz-settings-source"><label for="saved-live-settings">Game settings</label><select id="saved-live-settings"><option value="room" ${append?'selected':''}>Use current room settings</option><option value="saved" ${append?'':'selected'}>Use saved quiz settings</option></select>${append?'<span class="hint">Applies to the added questions. Current scores, lives and teams stay.</span>':''}</div><p class="small muted room-quiz-picker-status" role="status"></p>
        <button type="submit" class="btn primary full" disabled>${append ? 'Add questions' : 'Open lobby'}</button></form>`;
        const form = picker.querySelector('form'), select = picker.querySelector('select'), submit = picker.querySelector<HTMLButtonElement>('[type=submit]');
        const list = picker.querySelector<HTMLElement>('[data-quiz-questions]'), status = picker.querySelector<HTMLElement>('[role=status]');
        const settings = picker.querySelector<HTMLSelectElement>('#saved-live-settings');
        let revision = 0, saving = false, waiting = false;
        let questions: Quiz['questions'] = [];
        const marks = () => [...list.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
        const selectedIds = () => marks().flatMap((input, index) => input.checked ? [questions[index].id] : []);
        function updateSelection() {
            const selected = append ? selectedIds().length : 0;
            const count = list.querySelector('[data-question-selection]');
            if (count) count.textContent = selected + ' selected';
            submit.disabled = saving || waiting || !validId(select.value) || append && (!selected || selected > info.capacity);
        }
        select.onchange = async () => {
            const version = ++revision, id = select.value;
            waiting = append && validId(id);
            questions = [];
            list.replaceChildren();
            status.textContent = '';
            updateSelection();
            if (!waiting) return;
            list.innerHTML = '<p class="muted" role="status">Loading questions…</p>';
            try {
                const [quiz] = await context.db(query + '&id=eq.' + id + '&select=questions');
                if (!active() || version !== revision) return;
                questions = quiz?.questions ?? [];
                list.innerHTML = questions.length ? `<div class="room-quiz-picker-bar"><span class="small muted" data-question-selection>0 selected</span><button class="quiet-button" type="button" data-select-questions>Select ${questions.length > info.capacity ? 'first ' + info.capacity : 'all'}</button><button class="quiet-button" type="button" data-clear-questions>Clear</button></div>
                <div class="room-quiz-picker-list" role="group" aria-label="Questions">${questions.map((q, index) =>
                    `<label class="checkbox-row"><input type="checkbox"><span>${index + 1}. ${esc(q.prompt)}</span></label>`).join('')}</div>`
                    : '<p class="muted">No questions in this quiz.</p>';
                list.querySelector<HTMLButtonElement>('[data-select-questions]')?.addEventListener('click', () => { marks().forEach((input, index) => { input.checked = index < info.capacity; }); updateSelection(); });
                list.querySelector<HTMLButtonElement>('[data-clear-questions]')?.addEventListener('click', () => { marks().forEach(input => { input.checked = false; }); updateSelection(); });
            } catch (error) {
                if (active() && version === revision) list.innerHTML = `<p class="error-note" role="alert">${esc(error.message)}</p>`;
            } finally {
                if (active() && version === revision) { waiting = false; updateSelection(); }
            }
        };
        list.onchange = event => {
            const input = event.target as HTMLInputElement;
            if (input.checked && selectedIds().length > info.capacity) {
                input.checked = false;
                status.textContent = 'Choose up to ' + info.capacity + ' questions.';
            } else status.textContent = '';
            updateSelection();
        };
        form.onsubmit = async event => {
            event.preventDefault();
            if (submit.disabled) return;
            if (!eligible()) { status.textContent = 'The quiz has moved on. Close this and check the room.'; return; }
            const quizId = select.value, questionIds = selectedIds();
            saving = true;
            select.disabled = true;
            settings.disabled = true;
            list.inert = true;
            status.textContent = append ? 'Adding questions…' : 'Saving basic results…';
            updateSelection();
            try {
                const result = await context.backend(`/api/rooms/${room.code}/quiz`, {
                    quizId, mode, reportId: info.reportId, settingsSource:settings.value, ...(append ? {atQuestion: info.atQuestion, questionIds} : {})
                });
                if (active()) context.closeModal();
                if (!append && result.hostedAt && context.activeUser()?.id === owner) {
                    S.hostedQuizzes ||= {};
                    S.hostedQuizzes[quizId] = {lastHostedAt:result.hostedAt};
                }
                if (S.room === room) context.toast(append ? `${questionIds.length} question${questionIds.length === 1 ? '' : 's'} added.` : 'The next quiz is ready in the same room.');
            } catch (error) {
                if (active()) status.textContent = error.message;
            } finally { saving = false; select.disabled = false; settings.disabled = false; list.inert = false; updateSelection(); }
        };
    }
    return {'saved-quiz-open': open};
}
