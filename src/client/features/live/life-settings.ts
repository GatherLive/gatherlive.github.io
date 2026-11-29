import type {AppContext} from '../../app/context.js';
import type {DataRecord} from '../../../shared/types.js';
import {$, esc, uid} from '../../core/dom.js';
import {icon} from '../../core/icons.js';

export function createGameLifeSettings(context: AppContext, back: () => void) {
    const S = context.state;
    let pending: {id: string; timer: ReturnType<typeof setTimeout>} | null = null;
    const controls = () => S.room?.role === 'host' && S.roomState?.phase !== 'finished' ? S.roomState?.lifeControls : null;
    function clear() {
        if (pending) clearTimeout(pending.timer);
        pending = null;
    }
    function update() {
        const panel = $<HTMLElement>('#room-lives-panel');
        if (!panel) return;
        const state = controls();
        if (!state) {
            clear();
            context.closeModal();
            return;
        }
        if (!S.connected) clear();
        const lobby = S.roomState.phase === 'lobby';
        const locked = !!pending || !S.connected;
        const view = lobby ? 'lobby' : 'game';
        if (panel.dataset.view !== view) {
            panel.dataset.view = view;
            panel.innerHTML = (lobby ? `<form class="room-lives-start" id="room-starting-lives-form">
                <label for="room-starting-lives">Starting lives <small id="room-lives-range"></small></label>
                <div class="room-lives-input">
                    <input id="room-starting-lives" type="number" inputmode="numeric" step="1" aria-describedby="room-lives-range" required>
                    <button type="submit" class="btn">Save</button>
                </div>
            </form>` : '<div class="room-lives-list" id="room-lives-list"></div>') + `<div class="room-lives-history">
                <button id="room-lives-undo" type="button" class="quiet-button" data-action="room-lives-undo">${icon('undo',15)} Undo</button>
                <button id="room-lives-redo" type="button" class="quiet-button" data-action="room-lives-redo">${icon('redo',15)} Redo</button>
                <small role="status"></small>
            </div>`;
        }
        if (lobby) {
            const field = $<HTMLInputElement>('#room-starting-lives');
            const value = String(state.starting);
            field.min = state.required ? '1' : '0';
            field.max = String(state.max);
            if (field.defaultValue !== value) field.defaultValue = field.value = value;
            field.readOnly = locked;
            const range = $<HTMLElement>('#room-lives-range');
            range.textContent = (state.required ? '1' : '0') + '–' + state.max;
            $<HTMLButtonElement>('#room-starting-lives-form button').disabled = locked;
        } else {
            updateList(state,locked);
        }
        $<HTMLButtonElement>('#room-lives-undo').disabled = locked || !state.undo;
        $<HTMLButtonElement>('#room-lives-redo').disabled = locked || !state.redo;
        const status = panel.querySelector<HTMLElement>('[role="status"]');
        const message = pending ? 'Saving…' : S.connected ? '' : 'Reconnect to make changes.';
        if (status.textContent !== message) status.textContent = message;
    }
    function updateList(state: DataRecord, locked: boolean) {
        const roster = new Map((S.roomState.resultPlayers || []).map(player => [player.id, player.name]));
        const players = state.targets.map(target => ({
            ...target, name: state.shared ? 'Team ' + target.id.toUpperCase() : roster.get(target.id) ?? S.roomState.me?.name ?? 'Player'
        })).sort((a,b) => a.name.localeCompare(b.name));
        const list = $<HTMLElement>('#room-lives-list');
        const key = JSON.stringify([locked,state.starting,players]);
        if (list.dataset.rows === key) return;
        const scroll = list.scrollTop;
        const focused = list.contains(document.activeElement) ? document.activeElement.id : '';
        list.dataset.rows = key;
        list.innerHTML = players.length ? players.map(item => {
            const id = esc(item.id), name = esc(item.name);
            return `<div class="room-lives-player"><strong dir="auto">${name}</strong>
                <div class="room-lives-stepper">
                    <button class="btn room-lives-adjust" type="button" id="room-remove-life-${id}" data-action="room-remove-life"
                        data-target="${id}" aria-label="Remove one life from ${name}" ${locked || !item.lives ? 'disabled' : ''}>−1</button>
                    <span class="room-lives-count">${icon('heart',15)}${item.lives}</span>
                    <button class="btn room-lives-adjust" type="button" id="room-add-life-${id}" data-action="room-add-life"
                        data-target="${id}" aria-label="Add one life to ${name}" ${locked || item.lives >= state.starting ? 'disabled' : ''}>+1</button>
                </div>
            </div>`;
        }).join('') : `<p class="small muted">${state.starting ? 'No players in this game.' : 'Lives are off for this game.'}</p>`;
        list.scrollTop = scroll;
        if (focused) document.getElementById(focused)?.focus({preventScroll:true});
    }
    function open() {
        if (!controls() || !S.connected) return;
        context.modal('Lives','<div id="room-lives-panel"></div>');
        back();
        update();
    }
    function send(action: string, values: DataRecord = {}) {
        if (pending || !controls() || !S.connected) return;
        const id = uid();
        pending = {id,timer:setTimeout(() => {
            clear();
            update();
            context.toast('The room did not confirm the life change. Try again.',true);
        },8000)};
        if (!context.send({type:'room_game_lives',action,requestId:id,...values})) clear();
        update();
    }
    function receive(data: DataRecord) {
        if (data.type !== 'room_game_lives_updated' && data.scope !== 'room-game-lives') return false;
        if (pending?.id === data.requestId) {
            clear();
            if (data.type === 'error') {
                context.toast(data.message || 'Could not change lives.',true);
                update();
            }
        }
        return true;
    }
    return {
        update, receive, clear,
        actions: {
            'room-lives': open,
            'room-add-life': (button: HTMLElement) => send('add',{target:button.dataset.target}),
            'room-remove-life': (button: HTMLElement) => send('remove',{target:button.dataset.target}),
            'room-lives-undo': () => send('undo'),
            'room-lives-redo': () => send('redo')
        },
        forms: {
            'room-starting-lives-form': {ownFeedback:true,submit(form: HTMLFormElement) {
                const input = form.querySelector<HTMLInputElement>('#room-starting-lives');
                if (input.reportValidity()) send('starting',{lives:input.valueAsNumber});
            }}
        }
    };
}
