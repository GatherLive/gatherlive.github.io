import type {AppContext} from '../../app/context.js';
import {esc} from '../../core/dom.js';

type Schedule = {available: boolean; roomId: string; createdAt: number; expiresAt: number; latestExpiry: number};
const day = 86_400_000;
const date = (value: number) => new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(value);

export function createScheduleSettings(context: AppContext) {
    const S = context.state;
    let current: {code: string; schedule: Schedule} | null = null;
    const isLobby = () => S.room?.role === 'host' && S.roomState?.phase === 'lobby' && !S.roomState.study;
    const endpoint = (code: string) => '/api/rooms/' + code + '/schedule';

    function update() {
        const row = document.querySelector<HTMLButtonElement>('[data-action="room-schedule"]');
        if (row) {
            row.hidden = !isLobby() || !current || current.code !== S.room?.code;
            row.disabled = !S.connected;
        }
    }

    async function load() {
        const row = document.querySelector<HTMLButtonElement>('[data-action="room-schedule"]');
        if (!row || !isLobby() || !S.connected) return;
        const code = S.room.code;
        current = null;
        row.hidden = true;
        try {
            const schedule: Schedule = await context.backend(endpoint(code), null, 'GET');
            if (!row.isConnected || code !== S.room?.code || !isLobby() || !schedule.available) return;
            current = {code,schedule};
            update();
        } catch { /* The rest of Room settings is available during a failed lookup. */ }
    }

    function show() {
        if (!current || current.code !== S.room?.code || !isLobby() || !S.connected) return;
        const {createdAt,expiresAt,latestExpiry} = current.schedule;
        const max = Math.floor((latestExpiry-createdAt)/day);
        const days = Array.from({length:Math.max(0,max-1)},(_,index)=>index+2).filter(value=>createdAt+value*day>expiresAt);
        context.modal('Schedule hosting', `<form id="room-schedule-form">
            <p class="room-schedule-expiry">${days.length?'Current expiry':'Room expires'} <strong>${esc(date(expiresAt))}</strong></p>
            ${days.length?`<label class="field"><span>Keep the room open for</span><select name="days">${days.map(value=>`<option value="${value}"${value===max?' selected':''}>${value} days</option>`).join('')}</select><small class="hint">Same invite link until <time id="room-schedule-preview">${esc(date(latestExpiry))}</time>.</small></label>`:''}
            <div id="room-schedule-error" role="alert"></div>
            <div class="autoplay-footer">${days.length?'<button class="btn primary" type="submit">Extend room</button>':''}<button class="btn ghost" type="button" data-action="room-settings">Back to settings</button></div>
        </form>`);
        document.querySelector('.modal-actions [data-action="close-modal"]')?.remove();
        const daysField=document.querySelector<HTMLSelectElement>('#room-schedule-form select');
        if(daysField)daysField.onchange=()=>{
            document.querySelector('#room-schedule-preview').textContent=date(createdAt+Number(daysField.value)*day);
        };
    }

    async function save(form: HTMLFormElement) {
        if (!current || current.code !== S.room?.code || !isLobby() || !S.connected) throw new Error('Reconnect to extend this room.');
        const pending = current;
        const days = Number(new FormData(form).get('days'));
        const schedule = await context.backend(endpoint(pending.code), {roomId:pending.schedule.roomId, days});
        if (form.isConnected && pending.code === S.room?.code && isLobby()) {
            current = {code:pending.code,schedule};
            show();
            context.toast('Room extended.');
        }
    }

    return {load,update,show,save};
}
