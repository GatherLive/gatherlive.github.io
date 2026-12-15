import type {AppContext} from '../../app/context.js';
import { $, esc, patchPanel } from '../../core/dom.js';
import {accountScope, accountViews, accountViewScope, saveRoomsSnapshot} from '../../core/view-cache.js';
import {mergeHostedQuizzes} from './filters.js';
import type {DataRecord} from '../../../shared/types.js';
import { icon } from '../../core/icons.js';
export function createFeaturesLibraryRooms(context: AppContext) {
    const S = context.state;
    const backend = (...args) => context.backend(...args);
    const modal = (...args) => context.modal(...args);
    const disconnectRoom = (...args) => context.disconnectRoom(...args);
    const closeModal = (...args) => context.closeModal(...args);
    const toast = (...args) => context.toast(...args);
    async function loadOpenRooms(update = true, force = update) {
        const scope=accountViewScope(S),key='rooms:'+scope;
        if(!context.activeUser()?.id)return false;
        const entry=accountViews.read(key);
        try {
            const data = await accountViews.load<DataRecord>(key,()=>backend('/api/rooms',null,'GET',true,{signal:AbortSignal.timeout(12000)}),force?0:undefined);
            if(scope!==accountViewScope(S))return false;
            mergeHostedQuizzes(S,data?.hosted);
            S.openRooms = (Array.isArray(data?.rooms) ? data.rooms : []).filter(isOpenRoom);
            S.roomsError = '';
            if(entry?.value!==data)saveRoomsSnapshot(accountScope(S),{rooms:S.openRooms,hosted:S.hostedQuizzes});
        }
        catch (error) {
            if(scope!==accountViewScope(S)||error.name==='AbortError')return false;
            if(!accountViews.read(key)){S.openRooms=[];S.roomsError=error.message;}
            else if(update && (force || navigator.onLine !== false))toast(error.message,true);
        }
        if (update && $('#open-rooms'))
            patchPanel($('#open-rooms'), openRoomCards());
        const count = $('#open-room-count');
        if (count) count.textContent = String(S.openRooms.length);
        return !S.roomsError;
    }
    function isOpenRoom(room) { return room && room.phase !== 'finished' && room.phase !== 'closed' && (!Number.isFinite(room.expires) || room.expires > Date.now()); }
    function openRoomCards() {
        if (S.roomsError)
            return `<div class="room-list-notice"><span>Rooms unavailable</span><button class="quiet-button" data-action="refresh-rooms">Try again</button></div>`;
        const rooms = S.openRooms.filter(isOpenRoom), phases = { lobby: 'Waiting', countdown: 'Starting', question: 'In progress', reveal: 'Between questions', round_results: 'Round results' };
        const cards = rooms.map(room => {
            const code = esc(room.code);
            const count = Number(room.participants) || 0;
            const status = room.paused ? 'Paused' : phases[room.phase] || 'Open';
            const details = room.study ? '<span>Solo play</span>' :
                `<b class="open-room-code">${code}</b>${room.mode === 'group-study' ? '<span>Group play</span>' : ''}<span>·</span><span>${count} player${count === 1 ? '' : 's'}</span>`;
            return `<article class="quiz-card card open-room-card">
                <div class="row between"><div class="quiz-illustration">${icon('users', 21)}</div><span class="pill">${esc(status)}</span></div>
                <h3>${esc(room.title)}</h3><div class="quiz-meta">${details}</div>
                <div class="quiz-card-footer">
                    <button class="quiet-button room-close-button" data-action="close-room" data-code="${code}">Close</button>
                    <button class="btn small primary" data-action="rejoin-room" data-code="${code}"${room.study ? ' aria-label="Resume practice"' : ''}>${icon('play', 13)} ${room.study ? '<span class="open-room-resume-label">Resume<span> practice</span></span>' : 'Rejoin'}</button>
                </div>
            </article>`;
        }).join('');
        return `<section class="open-rooms" aria-label="Open rooms">
            <div class="room-list-tools"><button class="quiet-button" data-action="refresh-rooms">Refresh</button>${rooms.length ? '<button class="quiet-button room-close-button" data-action="close-all-rooms">Close all rooms</button>' : ''}</div>
            ${cards ? `<div class="quiz-grid">${cards}</div>` : `<div class="empty"><div class="empty-icon">${icon('users', 27)}</div><h2>No open rooms</h2></div>`}
        </section>`;
    }
    function confirmCloseRoom(code) {
        const room = S.openRooms.find(r => r.code === code && isOpenRoom(r));
        if (!room)
            return;
        modal('Close room?', `<p>Disconnects all players and deletes this room’s live data, including unsaved results and chat. Your saved quizzes and saved results stay available.</p>`, `<button class="btn danger" data-action="confirm-close-room" data-code="${esc(code)}" data-room-id="${esc(room.roomId)}">Close room</button>`);
    }
    function confirmCloseAllRooms() {
        S.roomsToClose = S.openRooms.filter(isOpenRoom).map(({ code, roomId }) => ({ code, roomId }));
        if (!S.roomsToClose.length)
            return;
        modal('Close all rooms?', `<p>Disconnects all players in these ${S.roomsToClose.length} room${S.roomsToClose.length === 1 ? '' : 's'} and deletes their live data, including unsaved results and chat. Your saved quizzes and saved results stay available.</p>`, '<button class="btn danger" data-action="confirm-close-all-rooms">Close all rooms</button>');
    }
    function forgetClosedRoom(code) {
        sessionStorage.removeItem(`gather.host.${code}`);
        if (S.room?.code === code) {
            disconnectRoom();
            S.room = null;
            S.roomState = null;
        }
    }
    async function closeAllRooms() {
        const rooms = S.roomsToClose?.map(room => ({ ...room })) || [];
        if (!rooms.length)
            return;
        let closed = 0, failed = 0;
        for (let start = 0; start < rooms.length; start += 100) {
            const batch = rooms.slice(start, start + 100);
            try {
                const result = await backend('/api/rooms', { rooms: batch }, 'DELETE');
                if (!Number.isInteger(result?.closed) || !Number.isInteger(result?.failed) || result.closed < 0 || result.failed < 0 || result.closed + result.failed !== batch.length)
                    throw new Error('Incomplete room response.');
                closed += result.closed;
                failed += result.failed;
            }
            catch {
                failed += batch.length;
            }
        }
        closeModal();
        S.roomsToClose = [];
        await loadOpenRooms();
        if (!S.roomsError)
            for (const room of rooms)
                if (!S.openRooms.some(open => open.code === room.code && open.roomId === room.roomId))
                    forgetClosedRoom(room.code);
        toast(`${closed} room${closed === 1 ? '' : 's'} closed.${failed ? ` ${failed} could not be confirmed closed. Refresh and try again.` : ''}`, failed > 0);
    }
    return { loadOpenRooms, isOpenRoom, openRoomCards, confirmCloseRoom, confirmCloseAllRooms, forgetClosedRoom, closeAllRooms };
}
