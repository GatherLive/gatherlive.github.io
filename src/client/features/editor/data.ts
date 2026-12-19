import type {AppContext} from '../../app/context.js';
import { navigate, rememberEditId } from '../../core/route.js';
import { quizTags } from '../../core/tags.js';
import { $, uid } from '../../core/dom.js';
import {optimizeQuizImage} from '../media/optimize.js';
import {QuizHistory} from './history.js';
import {VIEW_FRESH_MS, accountViews, accountViewScope} from '../../core/view-cache.js';
import {quizMetadata} from '../library/metadata.js';
import type {DataRecord, Quiz} from '../../../shared/types.js';
export function createFeaturesEditorData(context: AppContext) {
    const S = context.state;
    const history = new QuizHistory();
    const renderEditor = (...args) => context.renderEditor(...args);
    const loading = (...args) => context.loading(...args);
    const db = (...args) => context.db(...args);
    const toast = (...args) => context.toast(...args);
    const defaultSettings = (...args) => context.defaultSettings(...args);
    const validateDraft = (...args) => context.validateDraft(...args);
    const activeUser = (...args) => context.activeUser(...args);
    const getToken = (...args) => context.getToken(...args);
    const request = (...args) => context.request(...args);
    async function openEditor(id) {
        const owner=activeUser()?.id,scope=accountViewScope(S),version=context.routeVersion;
        const current=()=>scope===accountViewScope(S)&&version===context.routeVersion;
        S.studyQuestionsShownFor = null;
        if (!id) {
            rememberEditId(null);
            void navigate('/dashboard', { replace: true });
            return;
        }
        if (S.draft?.id === id) {
            renderEditor();
            return;
        }
        if(!S.accountUsage||S.usageOwner!==owner){
            void accountViews.load<DataRecord>('usage:'+scope,
                ()=>context.backend('/api/account/usage',null,'GET',true,{signal:AbortSignal.timeout(12000)})).then(usage=>{
                if(scope!==accountViewScope(S)||!usage?.limits)return;
                S.accountUsage=usage;S.usageOwner=owner;
                if(!current())return;
                const input=$<HTMLInputElement>('#participant-limit'), hint=$('#participant-limit-hint');
                if(input)input.max=String(usage.limits.participants);
                if(hint)hint.textContent='0 = account limit · '+Number(usage.limits.participants).toLocaleString()+' maximum';
            }).catch(()=>{});
        }
        let quiz = S.quizzes.find(q => q.id === id);
        if (!Array.isArray(quiz?.questions)) {
            const key='quiz:'+scope+':'+id;
            const cached=accountViews.read<Quiz>(key,VIEW_FRESH_MS);
            const cancel=cached?()=>{}:loading('Opening your quiz…','Edit quiz');
            try {
                quiz = await accountViews.load<Quiz>(key,async()=>
                    (await db(`giveaway_quizzes?id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(owner)}&select=*`,
                        {signal:AbortSignal.timeout(12000)}))?.[0],undefined,
                    item=>Array.isArray(item?.questions)&&item.questions.length<=150&&!item.questions.some(q=>
                        q.image?.startsWith('data:')||q.options?.some(o=>o.image?.startsWith('data:'))));
            } catch (error) {
                if(current()&&error.name!=='AbortError')toast(error.message,true);
            } finally {cancel();}
        }
        if (!current()) return;
        if (!quiz || !Array.isArray(quiz.questions)) {
            rememberEditId(null);
            void navigate('/dashboard', { replace: true });
            return;
        }
        S.draft = structuredClone({...quiz,questions:quiz.questions});
        S.draft.settings = { ...defaultSettings(), ...S.draft.settings };
        S.draft.tags = quizTags(quiz);
        S.questionIndex = 0;
        S.dirty = false;
        renderEditor();
    }
    const editorPosition = () => ({questionId: S.draft?.questions[S.questionIndex]?.id, roundId: S.currentRoundId});
    function bindEditorHistory() { history.bind(S.draft, editorPosition(), S.dirty); }
    function updateEditorHistory() {
        const state = $('#save-state');
        if (state) state.textContent = S.saving ? 'Saving…' : S.dirty ? 'Unsaved' : 'Saved';
        const undo = $<HTMLButtonElement>('[data-action="undo-quiz"]'), redo = $<HTMLButtonElement>('[data-action="redo-quiz"]');
        if (undo) undo.disabled = S.saving || !history.canUndo;
        if (redo) redo.disabled = S.saving || !history.canRedo;
    }
    function markDirty(source?: HTMLElement) {
        history.record(S.draft, editorPosition(), source);
        S.dirty = history.dirty;
        updateEditorHistory();
    }
    function moveHistory(undo: boolean) {
        if (S.saving || !S.draft || !$('.editor-page')) return;
        const position = history.move(S.draft, undo);
        if (!position) return;
        S.questionIndex = Math.max(0, S.draft.questions.findIndex(question => question.id === position.questionId));
        S.currentRoundId = position.roundId;
        S.dirty = history.dirty;
        renderEditor();
        $<HTMLButtonElement>(`[data-action="${undo ? 'undo-quiz' : 'redo-quiz'}"]:not(:disabled)`)?.focus({preventScroll: true});
    }
    async function saveQuiz(silent = false) {
        if (S.saving)
            throw new Error('Your quiz is still saving. Try again in a moment.');
        context.commitQuizTag?.();
        validateDraft(S.draft);
        history.record(S.draft, editorPosition());
        const submitted = history.content;
        const id = S.draft.id, owner = activeUser().id;
        S.saving = true;
        updateEditorHistory();
        try {
            const {title, description, questions, settings} = submitted;
            const tags = quizTags(submitted);
            const payload = {id, owner_id: owner, title: title.trim(), description, collection: '', tags, questions, settings: {...settings, tags}, updated_at: new Date().toISOString()};
            const result = await db('giveaway_quizzes?on_conflict=id', { method: 'POST', body: payload, headers: { Prefer: 'resolution=merge-duplicates,return=representation' } });
            const saved = result[0];
            if (activeUser()?.id !== owner) return saved;
            if (!id) {
            rememberEditId(null);
            void navigate('/dashboard', { replace: true });
            return;
        }
        if (S.draft?.id === id) {
                const same = submitted === history.content;
                const savedDraft = {...structuredClone(saved), tags: quizTags(saved)};
                S.draft = same ? savedDraft : {...savedDraft, ...structuredClone(history.content)};
                history.markSaved(savedDraft, submitted);
                S.dirty = history.dirty;
            }
            const [summary] = quizMetadata([saved]);
            const entryValue = summary || saved;
            const idx = S.quizzes.findIndex(q => q.id === saved.id);
            if (idx >= 0)
                S.quizzes[idx] = entryValue;
            else
                S.quizzes.unshift(entryValue);
            if (!silent)
                toast('Quiz saved.');
            return saved;
        }
        finally {
            S.saving = false;
            updateEditorHistory();
        }
    }
    async function uploadImage(file, target) {
        if (!file)
            return;
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
            throw new Error('Choose a JPG, PNG or WebP image.');
        if (file.size > 3 * 1024 * 1024)
            throw new Error('Keep your image under 3 MB.');
        const questionId = S.draft.questions[S.questionIndex].id, draftId = S.draft.id;
        const upload = await optimizeQuizImage(file);
        const result=await request(context.apiURL('/api/account/images'),{method:'POST',headers:{Authorization:'Bearer '+await getToken(),'Content-Type':upload.type},body:upload});
        const url=result.url; S.accountUsage=null;
        const q = S.draft?.id === draftId && S.draft.questions.find(question => question.id === questionId);
        if (!q) return;
        if (target === 'question')
            q.image = url;
        else {
            const o = q.options.find(o => o.id === target);
            if (o)
                o.image = url;
        }
        markDirty();
        renderEditor();
        toast('Image uploaded.');
    }
    return {openEditor, bindEditorHistory, updateEditorHistory, markDirty, saveQuiz, uploadImage,
        actions: {'undo-quiz': () => moveHistory(true), 'redo-quiz': () => moveHistory(false)},
        keys: [(event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || !$('.editor-page') ||
                event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], .modal')) return false;
            const key = event.key.toLowerCase();
            if (key !== 'z' && key !== 'y') return false;
            event.preventDefault();
            moveHistory(key === 'z' && !event.shiftKey);
            return true;
        }]
    };
}
