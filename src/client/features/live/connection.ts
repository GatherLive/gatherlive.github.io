import type {AppContext} from '../../app/context.js';
import type {GameSettings} from '../../../shared/types.js';
import { uid, $, $$, esc } from '../../core/dom.js';
import { icon } from '../../core/icons.js';
import { qrSvg } from '../../core/qr.js';
import { RoomClock } from './clock.js';
import {readAvatarProfile} from '../avatars/picker.js';
import { RoomChat } from '../chat/room-chat.js';
import {saveBasicResults} from '../results/autosave.js';
import {accountViews} from '../../core/view-cache.js';
import {navigate, setRoute} from '../../core/route.js';
import { RoomImages } from '../media/images.js';
export function createFeaturesLiveConnection(context: AppContext) {
    const S = context.state;
    let knownRoute: {room: typeof S.room; origin: string} | null = null;
    const toast = (...args) => context.toast(...args);
    const backend = (...args) => context.backend(...args);
    const activeUser = (...args) => context.activeUser(...args);
    const updateChatApplication = (...args) => context.updateChatApplication(...args);
    const modal = (...args) => context.modal(...args);
    const closeModal = (...args) => context.closeModal(...args);
    const renderRoom = (...args) => context.renderRoom(...args);
    const getToken = (...args) => context.getToken(...args);
    const apiURL = (...args) => context.apiURL(...args);
    const playerRoomKey = (...args) => context.playerRoomKey(...args);
    const playerNameKey = (...args) => context.playerNameKey(...args);
    const updateTimer = (...args) => context.updateTimer(...args);
    const refreshAnswerUI = (...args) => context.refreshAnswerUI(...args);
    const forgetPlayer = (...args) => context.forgetPlayer(...args);
    const roomLink = (...args) => context.roomLink(...args);
    async function hostQuiz(quizId, settings?: Partial<GameSettings>) {
        toast('Opening room…');
        const result = await backend('/api/rooms', {quizId, ...(settings?{settings}:{})});
        S.hostedQuizzes||={};S.hostedQuizzes[quizId]={lastHostedAt:result.hostedAt||Date.now()};
        S.room = {code: result.code, role: 'host'};
        try { sessionStorage.setItem(`gather.host.${result.code}`, '1'); } catch { }
        setRoute(`/room/${result.code}`);
        connectRoom();
    }
    function disconnectRoom() {
        knownRoute = null;
        context.disposeAutoplay();
        context.disposeRoomSettings();
        S.syncTimers?.forEach(clearTimeout);
        S.syncTimers = [];
        S.chat?.destroy();
        S.chat = null;
        S.wsGeneration++;
        clearTimeout(S.reconnectTimer);
        clearInterval(S.heartbeat);
        clearTimeout(S.connectTimeout);
        if (S.ws) {
            S.ws.onclose = null;
            S.ws.close();
        }
        S.ws = null;
        S.connected = false;
        S.connectionStatus = 'disconnected';
        S.images?.close();
        S.images = null;
    }
    function connectRoom() {
        const room = S.room;
        if (!room)
            return;
        disconnectRoom();
        S.fatalRoomError = null;
        S.roomUnavailable = false;
        S.clock = new RoomClock();
        S.chat = new RoomChat({ state: () => S, accessStatus: async () => { const owner = activeUser()?.id; const result = await backend('/api/account/chat', null, 'GET'); if (activeUser()?.id === owner)
                updateChatApplication(result.application); return result; }, send, notify: toast, modal, closeModal, id: uid, icon });
        S.images = new RoomImages(S.config.apiUrl || '', room.code);
        S.connectionStatus = 'connecting';
        S.roomState = null;
        S.selection = null;
        S.answerSent = false;
        S.answerPending = false;
        S.retries = 0;
        renderRoom();
        openSocket();
    }
    function failJoin(ws, generation, unavailable = false) {
        if (generation !== S.wsGeneration) return;
        clearTimeout(S.connectTimeout);clearTimeout(S.reconnectTimer);clearInterval(S.heartbeat);
        S.roomUnavailable = unavailable;
        S.fatalRoomError = unavailable ? 'Check the code or ask the host for a new one.' : 'Could not connect. Check your connection and try again.';
        S.connected = false;S.connectionStatus = 'disconnected';S.wsGeneration++;
        if(ws){ws.onclose = null;ws.close();}renderRoom();
    }
    async function openSocket() {
        const room = S.room, generation = ++S.wsGeneration;
        if (!room)
            return;
        S.syncTimers?.forEach(clearTimeout);
        S.syncTimers = [];
        clearTimeout(S.reconnectTimer);
        clearInterval(S.heartbeat);
        clearTimeout(S.connectTimeout);
        S.connected = false;
        S.connectionStatus = (navigator.onLine as boolean) === false ? 'offline' : S.retries ? 'reconnecting' : 'connecting';
        updateConnection();
        if ((navigator.onLine as boolean) === false)
            return;
        const previous = S.ws;
        if (previous) {
            previous.onclose = null;
            previous.close();
        }
        S.ws = null;
        const known = knownRoute?.room===room ? knownRoute : null;
        let roomOrigin = known?.origin ?? (S.config.apiUrl || '');
        const auth = room.role==='host'
            ? Promise.resolve().then(()=>getToken()).then(token=>({token}),error=>({error}))
            : Promise.resolve({token:undefined});
        try {
            if (!known) {
                const response = await fetch(apiURL(`/api/rooms/${room.code}`), {cache:'no-store',signal:AbortSignal.timeout(6000)});
                if (generation !== S.wsGeneration || S.room !== room) return;
                if (response.status === 404) {failJoin(null,generation,true);return;}
                const discovery = await response.json();
                if (!response.ok) throw Object.assign(new Error(discovery.error || 'Could not connect. Please retry.'), {status:response.status});
                if (discovery.apiUrl) {
                    const resolved = new URL(discovery.apiUrl);
                    if (resolved.origin !== discovery.apiUrl || resolved.username || resolved.password || resolved.protocol !== 'https:' && !(resolved.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(resolved.hostname))) throw new Error('The room address could not be verified.');
                    roomOrigin = resolved.origin;
                }
            }
            if (S.images?.base !== roomOrigin) {S.images?.close();S.images = new RoomImages(roomOrigin, room.code);}
        } catch(error) {
            if(generation !== S.wsGeneration || S.room !== room)return;
            if(error.status===429){failJoin(null,generation);S.fatalRoomError=error.message;renderRoom();return;}
            if(!S.roomState&&S.retries>=2){failJoin(null,generation);return;}
            S.connectionStatus='reconnecting';updateConnection();
            S.reconnectTimer=setTimeout(openSocket, Math.min(700*2**S.retries++,5000)+Math.random()*250);return;
        }
        let token;
        try {
            const result=await auth;
            if('error' in result)throw result.error;
            token=result.token;
        }
        catch (error) {
            if (generation !== S.wsGeneration || S.room !== room) return;
            if ((navigator.onLine as boolean) === false || error instanceof TypeError || [408, 429].includes(error.status) || error.status >= 500) {
                S.connectionStatus = (navigator.onLine as boolean) === false ? 'offline' : 'reconnecting';
                updateConnection();
                if ((navigator.onLine as boolean) !== false) {
                    const delay = Math.min(700 * 2 ** S.retries++, 5000) + Math.random() * 250;
                    S.reconnectTimer = setTimeout(openSocket, delay);
                }
                return;
            }
            toast(error.message, true);
            void navigate('/host');
            return;
        }
        if (generation !== S.wsGeneration)
            return;
        let url;
        try {
            url = new URL(`${roomOrigin}/api/rooms/${room.code}/ws`, location.href);
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
        }
        catch {
            toast('Check your backend URL in config.js.', true);
            return;
        }
        const ws = new WebSocket(url);
        let firstState = true;
        S.ws = ws;
        const syncClock = () => { if (generation === S.wsGeneration && S.connected && ws.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify(S.clock.request())); };
        S.connectTimeout = setTimeout(() => { if (generation === S.wsGeneration && !S.connected && ws.readyState < 2) {
            if (!S.roomState) { failJoin(ws,generation);return; }
            knownRoute=null;
            S.retries++;
            void openSocket();
        } }, 12000);
        ws.onopen = () => {
            if (generation !== S.wsGeneration)
                return;
            S.lastSocketMessage = Date.now();
            ws.send(JSON.stringify(room.role === 'host' ? { type: 'auth', role: 'host', token, mediaVersion: globalThis.crypto?.subtle ? 2 : 1, conversationVersion: 1, chatSubscribed: !S.chat.hidden } : { type: 'auth', role: 'player', name: room.name, contact_url_confirm:room.contact_url_confirm||'',verificationCode:room.verificationCode,team:room.team,avatar:room.playerId ? undefined : readAvatarProfile(),playerId: room.playerId, resumeToken: room.resumeToken, mediaVersion: globalThis.crypto?.subtle ? 2 : 1, conversationVersion: 1, chatSubscribed: !S.chat.hidden }));
            let heartbeatTicks = 0;
            let previousTick = Date.now();
            S.heartbeat = setInterval(() => { if (generation !== S.wsGeneration)
                return;
                const now=Date.now(),suspended=now-previousTick>=30000;
                previousTick=now;
                if(suspended||document.hidden)S.lastSocketMessage=now;
                if ((navigator.onLine as boolean) === false || now - S.lastSocketMessage >= 45000) {
                S.connected = false;
                S.connectionStatus = (navigator.onLine as boolean) === false ? 'offline' : 'reconnecting';
                updateConnection();
                if ((navigator.onLine as boolean) !== false) {
                    S.retries++;
                    void openSocket();
                }
                else
                    ws.close();
                return;
            } if (ws.readyState === WebSocket.OPEN) {
                ws.send('ping');
                if (++heartbeatTicks % 3 === 0 || suspended)
                    syncClock();
            } }, 10000);
        };
        ws.onmessage = event => {
            if (generation !== S.wsGeneration)
                return;
            S.lastSocketMessage = Date.now();
            if (event.data === 'pong')
                return;
            let data;
            try {
                data = JSON.parse(event.data);
            }
            catch {
                return;
            }
            if (context.receiveRoomSettings(data) || context.receiveAutoplay(data)) return;
            if (room.role === 'player' && data.type === 'error' && ['TEAM_REQUIRED', 'TEAM_FULL'].includes(data.code)) {
                S.joinVerificationPrompt = undefined;
                S.joinTeamPrompt = {code: room.code, name: room.name, message: data.message, verificationCode: room.verificationCode};
                disconnectRoom();S.room = null;S.roomState = null;S.fatalRoomError = null;
                void navigate('/join/' + room.code, { replace: true });
                return;
            }
            if (data.type === 'welcome') {
                delete room.verificationCode;delete room.team;
                S.joinVerificationPrompt = undefined;S.joinTeamPrompt = undefined;
                room.playerId = data.playerId;
                room.resumeToken = data.resumeToken;
                if (room.role === 'player') {
                    const saved = JSON.stringify(room);
                    try {
                        localStorage.setItem(playerRoomKey(room.code), saved);
                        localStorage.setItem(playerNameKey(room.code, room.name), saved);
                    }
                    catch { }
                    try {
                        sessionStorage.setItem(playerRoomKey(room.code), saved);
                    }
                    catch { }
                }
                S.images?.prepare(data.imageManifest);
            }
            else if (S.chat?.receive(data)) {
                return;
            }
            else if (data.type === 'state') {
                clearTimeout(S.connectTimeout);
                const initialState = firstState;
                if (firstState) {
                    S.answerPending = false;
                    firstState = false;
                    knownRoute={room,origin:roomOrigin};
                }
                const previousId = S.roomState?.question?.id, newId = data.state?.question?.id, previousPhase = S.roomState?.phase;
                const newGame = S.roomState && (S.roomState.gameNumber ?? 1) !== (data.state.gameNumber ?? 1);
                if (newGame) {
                    if ($('.modal')) closeModal();
                    S.joinChallenge = null;
                    S.images?.close();
                    S.images = new RoomImages(roomOrigin, room.code);
                }
                if ($('.image-modal') && (previousId !== newId || previousPhase !== data.state.phase))
                    closeModal();
                if (previousPhase === 'lobby' && data.state.phase !== 'lobby' && document.querySelector('.avatar-picker, .avatar-credit-list')) closeModal();
                S.connected = true;
                S.connectionStatus = 'connected';
                S.retries = 0;
                S.roomState = data.state;
                if(room.role==='host'){
                    if(data.state.phase==='finished'&&(previousPhase!=='finished'||initialState)){
                        accountViews.invalidate('rooms:');
                        void saveBasicResults(context);
                    }
                    room.study=data.state.study===true;
                    room.playerId=data.state.me?.id;
                }
                if(room.role==='host'&&!room.study&&data.state.chat)context.rememberChatAccess?.({unlocked:data.state.chat.unlocked===true,application:S.chatApplication});
                S.chat?.setState(data.state);
                if (initialState) S.clock.reset();
                S.clock.observe(data.state.serverNow);
                S.images?.release(data.state.imageKeys);
                S.images?.pause(data.state.phase === 'question' || data.state.phase === 'finished');
                if (data.state.mediaPreparation)
                    S.images?.prepareCurrent(data.state.mediaPreparation, token => { if (S.roomState?.phase === 'countdown' && S.roomState.mediaPreparation?.token === token)
                        send({ type: 'media_ready', token }); });
                if (data.state.imageManifest)
                    S.images?.prepare(data.state.imageManifest);
                else if (data.state.phase === 'finished')
                    S.images?.prepare([]);
                if (initialState) {
                    syncClock();
                    S.syncTimers = [setTimeout(syncClock, 350), setTimeout(syncClock, 1000)];
                }
                if (newGame || previousId !== newId) {
                    S.selection = null;
                    S.pin = null;
                    S.order = data.state.question?.options?.map(o => o.id) || [];
                    S.answerSent = false;
                    S.answerPending = false;
                }
                // The server restores this participant's answer; browser caches
                // can belong to another name or an earlier room using this code.
                if (data.state.me) {
                    S.answerSent = data.state.me.answered === true;
                    if (S.answerSent) {
                        S.answerPending = false;
                        S.selection = data.state.me.answer ?? S.selection;
                    }
                }
                if (data.state.question?.type === 'order' && Array.isArray(S.selection))
                    S.order = [...S.selection];
                if (data.state.question?.type === 'pin' && S.selection && typeof S.selection === 'object')
                    S.pin = S.selection as import('../../../shared/types.js').Point;
                renderRoom();
                if (previousId !== newId || previousPhase !== data.state.phase) {
                    window.scrollTo(0, 0);
                    if ((S.room.role === 'player' || data.state.hostPlaying) && data.state.phase === 'question')
                        $('#live-question-title')?.focus({ preventScroll: true });
                }
            }
            else if (data.type === 'media_progress') {
                if (S.roomState?.phase === 'countdown') {
                    S.roomState.mediaProgress = { ready: data.ready, total: data.total, waiting: data.waiting };
                    updateTimer();
                }
            }
            else if (data.type === 'progress') {
                if (data.questionId && data.questionId !== S.roomState?.question?.id)
                    return;
                if (S.roomState)
                    S.roomState.answerCount = data.answerCount;
                $$('[data-answer-count]').forEach(el => el.textContent = data.answerCount);
                if (data.me?.answered) {
                    S.answerSent = true;
                    S.answerPending = false;
                    refreshAnswerUI();
                }
            }
            else if (data.type === 'answer_ack') {
                if (data.questionId !== S.roomState?.question?.id)
                    return;
                S.answerPending = false;
                if (data.accepted || data.answered) {
                    S.answerSent = true;
                    refreshAnswerUI();
                }
                else {
                    toast(data.message || 'Your answer could not be accepted.', true);
                    refreshAnswerUI();
                }
            }
            else if (data.type === 'draw') {
                if (S.roomState)
                    S.roomState.winners = data.winners;
                renderRoom();
            }
            else if (data.type === 'error') {
                S.answerPending = false;
                const invalidSession = /session could not be restored/i.test(data.message || '');
                if (invalidSession || /removed from this quiz/i.test(data.message || ''))
                    forgetPlayer(room, true);
                if (invalidSession && room.role === 'player') {
                    delete room.playerId;
                    delete room.resumeToken;
                    S.roomState = null;
                    S.selection = null;
                    S.pin = null;
                    S.order = [];
                    S.answerSent = false;
                    S.answerPending = false;
                    S.fatalRoomError = null;
                    renderRoom();
                    void openSocket();
                    return;
                }
                toast(data.message || 'Something went wrong. Please try again.', true);
                if ((!S.connected && !S.roomState && !/temporar|retry|try again|slow down/i.test(data.message || '')) || /kick|removed|not found|not exist|expired|unauthorized|invalid.*token|session.*restored/i.test(data.message || '')) {
                    S.fatalRoomError = data.message;
                    clearTimeout(S.reconnectTimer);
                    clearInterval(S.heartbeat);
                    clearTimeout(S.connectTimeout);
                    S.wsGeneration++;
                    ws.close();
                    S.connected = false;
                    S.connectionStatus = 'disconnected';
                    renderRoom();
                }
                else
                    renderRoom();
            }
            else if (data.type === 'pong') {
                if (S.clock.accept(data))
                    updateTimer();
            }
        };
        ws.onclose = event => {
            if (generation !== S.wsGeneration)
                return;
            clearInterval(S.heartbeat);
            clearTimeout(S.connectTimeout);
            S.connected = false;
            S.connectionStatus = (navigator.onLine as boolean) === false ? 'offline' : 'reconnecting';
            updateConnection();
            if ([4001, 4003].includes(event.code) || (event.code === 1000 && /closed|expired|deleted/i.test(event.reason || ''))) {
                S.connectionStatus = 'disconnected';
                S.fatalRoomError = event.code === 4001 ? 'This player is connected in another tab. Return to that tab to continue.' : event.reason || 'This quiz has closed.';
                renderRoom();
                return;
            }
            if ((navigator.onLine as boolean) !== false) {
                if (firstState) {
                    knownRoute=null;
                    if (!S.roomState && S.retries >= 2) {failJoin(ws,generation);return;}
                }
                const delay = Math.min(700 * 2 ** S.retries++, 5000) + Math.random() * 250;
                S.reconnectTimer = setTimeout(openSocket, delay);
            }
        };
        ws.onerror = () => { };
    }
    function updateConnection() {
        $$('.connection').forEach(el => { el.classList.toggle('offline', !S.connected); el.dataset.state = S.connectionStatus || 'connecting'; el.innerHTML = connectionLabel(); });
        $$('[data-needs-connection]').forEach(el => el.disabled = !S.connected || (el.dataset.action === 'room-start' && (S.roomState?.competition?.ready === false || !(S.roomState?.participantCount ?? S.roomState?.players?.length))));
        if (!S.connected)
            $$('.live-question button,.live-question input,.live-question textarea').forEach(el => el.disabled = true);
        S.chat?.refresh();
        context.updateRoomSettings();
    }
    function connectionLabel() { const text = S.connected ? 'Connected' : ({ connecting: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline', disconnected: 'Disconnected' }[S.connectionStatus] || 'Connecting'); return `<span class="connection-dot" aria-hidden="true"></span><span>${text}</span>${!S.connected && S.room && !S.fatalRoomError ? '<button class="connection-retry" data-action="reconnect" aria-label="Reconnect now" title="Reconnect now">↻</button>' : ''}`; }
    function send(command, {quiet = false} = {}) {
        if (!S.connected || S.ws?.readyState !== WebSocket.OPEN) {
            if (!quiet) toast('Waiting for your connection to return.', true);
            return false;
        }
        S.ws.send(JSON.stringify({...command, gameNumber:S.roomState?.gameNumber}));
        return true;
    }
    async function copyRoomText(value: string, label: string, confirmation: string) {
        try {
            await navigator.clipboard.writeText(value);
            toast(confirmation);
        }
        catch {
            modal(label, `<input class="input" value="${esc(value)}" readonly aria-label="${esc(label)}">`, '', () => { $('.modal input').select(); });
        }
    }
    function copyLink() { return copyRoomText(roomLink(S.room.code), 'Invitation link', 'Link copied.'); }
    function copyRoomCode() {
        const code = S.room?.code;
        if (code && /^\d{6}$/.test(code)) return copyRoomText(code, 'Room code', 'Room code copied.');
    }
    function showRoomQR() {
        const code = S.room?.code;
        if (!code || !/^\d{6}$/.test(code)) return;
        const link = roomLink(code);
        try {
            modal(
                'Join quiz',
                `<div class="room-qr-view">
                    <div class="room-qr-frame">${qrSvg(link, `QR code to join room ${code}`)}</div>
                    <div class="room-qr-code">${esc(code)}</div>
                    <p class="room-qr-link">${esc(link)}</p>
                </div>`,
                `<button class="btn" type="button" data-action="copy-room-code">${icon('copy', 15)} Copy code</button>
                 <button class="btn primary" type="button" data-action="copy-link">${icon('copy', 15)} Copy link</button>`,
                () => {
                    const dialog = $('.modal');
                    dialog?.classList.add('qr-modal');
                    const cancel = dialog?.querySelector<HTMLButtonElement>('[data-action="close-modal"]');
                    if (cancel) cancel.textContent = 'Close';
                }
            );
        } catch {
            return copyRoomCode();
        }
    }
    return { hostQuiz, disconnectRoom, connectRoom, openSocket, updateConnection, connectionLabel, send, copyLink, copyRoomCode, showRoomQR };
}
