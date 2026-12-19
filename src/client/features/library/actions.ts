import type {AppContext} from '../../app/context.js';
import { uid, esc } from '../../core/dom.js';
import { accountScope, accountViews, accountViewScope, saveDashboardTab, saveQuizSnapshot } from '../../core/view-cache.js';
import { quizMetadata } from './metadata.js';
import { navigate, rememberEditId } from '../../core/route.js';
export function createFeaturesLibraryActions(context: AppContext) {
    const S = context.state;
    const dashboard = (...args) => context.dashboard(...args);
    const renderDashboard = (...args) => context.renderDashboard(...args);
    const loadOpenRooms = (...args) => context.loadOpenRooms(...args);
    const isOpenRoom = (...args) => context.isOpenRoom(...args);
    const confirmCloseRoom = (...args) => context.confirmCloseRoom(...args);
    const backend = (...args) => context.backend(...args);
    const forgetClosedRoom = (...args) => context.forgetClosedRoom(...args);
    const closeModal = (...args) => context.closeModal(...args);
    const toast = (...args) => context.toast(...args);
    const confirmCloseAllRooms = (...args) => context.confirmCloseAllRooms(...args);
    const closeAllRooms = (...args) => context.closeAllRooms(...args);
    const cloneQuizQuestions = (...args) => context.cloneQuizQuestions(...args);
    const db = (...args) => context.db(...args);
    const modal = (...args) => context.modal(...args);
    return { actions: {
            'reload-dashboard': () => dashboard(true),
            'edit-quiz': el => {
                const id = el.dataset.id;
                if (!id) return;
                rememberEditId(id);
                void navigate('/edit', { state: { editId: id } });
            },
            'saved-reports-page': button=>context.loadSavedReports(Number(button.dataset.page)),
            'dashboard-tab': async (el) => {
                S.dashboardTab = el.dataset.tab;
                const scope = accountViewScope(S);
                saveDashboardTab(accountScope(S), S.dashboardTab, S.reportPage || 0);
                accountViews.markStale((S.dashboardTab === 'reports' ? 'reports:' : S.dashboardTab === 'rooms' ? 'rooms:' : 'quizzes:') + scope);
                await dashboard();
            },
            'refresh-rooms': () => loadOpenRooms(),
            'rejoin-room': el => {
                const room = S.openRooms.find(room => room.code === el.dataset.code && isOpenRoom(room));
                if (!room) return;
                S.room = {code: room.code, role: 'host', study: room.study === true};
                S.fatalRoomError = null;
                sessionStorage.setItem(`gather.host.${room.code}`, '1');
                void navigate(`/room/${room.code}`);
            },
            'close-room': el => confirmCloseRoom(el.dataset.code),
            'confirm-close-room': async (el) => { await backend(`/api/rooms/${el.dataset.code}`, { roomId: el.dataset.roomId }, 'DELETE'); forgetClosedRoom(el.dataset.code); closeModal(); await loadOpenRooms(); toast('Room closed.'); },
            'close-all-rooms': confirmCloseAllRooms,
            'confirm-close-all-rooms': closeAllRooms,
            'duplicate-quiz': async (el) => {
                const owner=context.activeUser()?.id;
                let quiz=S.quizzes.find(q=>q.id===el.dataset.id);
                if(!Array.isArray(quiz?.questions))quiz=(await db(`giveaway_quizzes?id=eq.${encodeURIComponent(el.dataset.id)}&select=*`))[0];
                if(!quiz||owner!==context.activeUser()?.id)throw new Error('This quiz is unavailable. Refresh your list.');
                const copy=cloneQuizQuestions(structuredClone(quiz));
                delete copy.created_at;
                copy.id=uid();
                copy.title=`${quiz.title.slice(0,110)} (copy)`;
                copy.updated_at=new Date().toISOString();
                const result=await db('giveaway_quizzes',{method:'POST',body:copy});
                if(owner!==context.activeUser()?.id)return;
                const [summary] = quizMetadata([result[0]]);
                if (summary) S.quizzes.unshift(summary);
                const list = quizMetadata(S.quizzes);
                S.quizzes = list.slice();
                accountViews.seed('quizzes:' + accountViewScope(S), { value: list.slice(), at: Date.now() });
                saveQuizSnapshot(accountScope(S), list);
                renderDashboard();
                toast('Quiz duplicated.');
            },
            'delete-quiz': el => { const quiz = S.quizzes.find(q => q.id === el.dataset.id); if (!quiz) return; modal('Delete this quiz?', `<p>“${esc(quiz.title)}” will be permanently deleted. Saved results will stay.</p>`, `<button class="btn danger" data-action="confirm-delete-quiz" data-id="${esc(quiz.id)}">Delete quiz</button>`); },
            'confirm-delete-quiz': async (el) => { const owner = context.activeUser()?.id; await db(`giveaway_quizzes?id=eq.${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' }); if (!owner || owner !== context.activeUser()?.id) return; const list = quizMetadata(S.quizzes.filter(q => q.id !== el.dataset.id)); S.quizzes = list.slice(); accountViews.seed('quizzes:' + accountViewScope(S), { value: list.slice(), at: Date.now() }); saveQuizSnapshot(accountScope(S), list); closeModal(); renderDashboard(); toast('Quiz deleted.'); }
        } };
}
