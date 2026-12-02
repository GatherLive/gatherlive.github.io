import type {AppContext} from '../../app/context.js';
import type {DataRecord, RoomResultPlayer, TeamId} from '../../../shared/types.js';
import {$, esc, uid} from '../../core/dom.js';
import {DEFAULT_REVEAL_DELAY, MAX_REVEAL_DELAY} from '../../core/live-game.js';

const switches = [
    ['shuffleQuestions', 'Shuffle questions'], ['shuffleOptions', 'Shuffle answers'],
    ['shuffleTrueFalse', 'Shuffle True/False answers'], ['allowLateJoin', 'Allow late joins'],
    ['showLeaderboard', 'Show leaderboard'], ['showQuestionType', 'Question type hint'],
    ['showAnswerOptions', 'Show answer choices'], ['roundsEnabled', 'Multiple rounds']
] as const;
const selected = (current: unknown, value: string) => current === value ? ' selected' : '';
const checked = (value: boolean) => value ? ' checked' : '';
const field = (id: string, label: string, input: string) => `<div class="field"><label for="${id}">${label}</label>${input}</div>`;
const number = (id: string, label: string, value: number, min: number, max: number) =>
    field(id, label, `<input id="${id}" type="number" min="${min}" max="${max}" value="${Number(value)}" step="1" inputmode="numeric" required>`);
const select = (id: string, label: string, value: unknown, choices: readonly (readonly [string, string])[]) =>
    field(id, label, `<select id="${id}">${choices.map(([key, title]) => `<option value="${key}"${selected(value,key)}>${title}</option>`).join('')}</select>`);
const toggle = (id: string, label: string, value: boolean) =>
    `<label class="checkbox-row"><input type="checkbox" id="${id}"${checked(value)}>${label}</label>`;
const reveals = [['all','All at once'],['turns','One at a time'],['auto','One at a time · automatic']] as const;
const revealFields = game => `<div data-room-reveal-fields>
    ${select('room-game-reveal','Answer reveal',game?.reveal??'all',reveals)}
    <div data-room-reveal-delay>${number('room-game-reveal-delay','Reveal interval (seconds)',game?.revealDelay??DEFAULT_REVEAL_DELAY,1,MAX_REVEAL_DELAY)}</div>
</div>`;

type RoundPlan = {title: string; reward: string; count: number};

export function createAdvancedGameSettings(context: AppContext, back: () => void) {
    const S = context.state;
    const host = () => S.room?.role === 'host';
    const lobby = () => host() && S.roomState?.phase === 'lobby';
    let pending: {requestId: string; timer: ReturnType<typeof setTimeout>; finish: (error?: string) => void} | null = null;
    let roundsAtOpen: RoundPlan[] = [];
    let teamDraft = new Map<string, TeamId>();

    function request(command: DataRecord) {
        if (!S.connected || !host() || pending) throw new Error('Reconnect to update the room.');
        const requestId = uid(), message = {...command, requestId};
        if (new TextEncoder().encode(JSON.stringify(message)).byteLength > 15_900)
            throw new Error('Save a smaller batch of changes at once.');
        return new Promise<void>((resolve, reject) => {
            const finish = (error?: string) => {
                clearTimeout(pending?.timer);
                pending = null;
                if (error) reject(new Error(error));
                else resolve();
            };
            pending = {requestId, finish, timer: setTimeout(() => finish('The room did not confirm the change. Try again.'), 8000)};
            update();
            try { if (!context.send(message, {quiet:true})) finish('Reconnect to update the room.'); }
            catch { finish('Reconnect to update the room.'); }
        });
    }
    function receive(data: DataRecord) {
        if (!['room_game_settings_updated','room_teams_updated','game_reveal_updated'].includes(data.type) &&
            !['room-game-settings','room-teams'].includes(data.scope)) return false;
        if (pending && pending.requestId === data.requestId) pending.finish(data.type === 'error' ? data.message || 'Could not update the room.' : undefined);
        return true;
    }
    function updateGameFields(form: HTMLFormElement) {
        const editable = S.connected && (form.dataset.lobby ? lobby() : host() && S.roomState?.phase !== 'finished' && !!S.roomState?.settings?.game);
        const body = form.querySelector<HTMLFieldSetElement>('fieldset');
        body.disabled = !editable || !!pending;
        const save = form.querySelector<HTMLButtonElement>('button[type=submit]');
        save.disabled = body.disabled;
        const status = form.querySelector('[data-room-config-status]');
        status.textContent = !editable ? S.connected ? 'These settings are locked for this quiz.' : 'Reconnect to change the room.' : '';
        const show = (selector: string, enabled: boolean) => {
            const node = form.querySelector<HTMLElement>(selector);
            if (!node) return;
            node.hidden = !enabled;
            node.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach(input => { input.disabled = !enabled; });
        };
        const isGame = !form.dataset.lobby || form.querySelector<HTMLSelectElement>('#room-game-type').value === 'game';
        const reveal = form.querySelector<HTMLSelectElement>('#room-game-reveal').value;
        show('[data-room-reveal-fields]',isGame);
        show('[data-room-reveal-delay]',isGame && reveal === 'auto');
        if (!form.dataset.lobby) return;
        const enabled = (key: string) => form.querySelector<HTMLInputElement>('#'+key)?.checked;
        const teams = enabled('room-competition-teams'), multi = enabled('room-opt-roundsEnabled');
        const elimination = teams && form.querySelector<HTMLSelectElement>('#room-team-scoring').value === 'elimination';
        show('[data-room-team-config]',teams);
        show('[data-room-team-shared]',elimination);
        show('[data-room-round-config]',multi);
        const lives = form.querySelector<HTMLInputElement>('#room-starting-lives');
        const requireLives = form.dataset.requireLives === 'true' || elimination;
        lives.min = requireLives ? '1' : '0';
        if (requireLives && lives.value === '0') lives.value = '3';
        show('[data-room-lives-reset]',multi && Number(lives.value) > 0);
        const late = form.querySelector<HTMLInputElement>('#room-opt-allowLateJoin');
        const closed = !!teams || Number(lives.value) > 0;
        if (closed && !late.disabled) { late.dataset.preference = String(late.checked); late.checked = false; }
        else if (!closed && late.disabled) { late.checked = late.dataset.preference === 'true'; delete late.dataset.preference; }
        late.disabled = closed;
    }
    function roundPlans(form: HTMLFormElement): RoundPlan[] {
        return [...form.querySelectorAll<HTMLDivElement>('[data-room-round]')].map(row => ({
            title: row.querySelector<HTMLInputElement>('[data-title]').value,
            reward: row.querySelector<HTMLInputElement>('[data-reward]').value,
            count: row.querySelector<HTMLInputElement>('[data-count]').valueAsNumber
        }));
    }
    function renderRounds(form: HTMLFormElement, plans: RoundPlan[]) {
        const total = Number(form.dataset.questions), list = form.querySelector('[data-room-round-list]');
        list.innerHTML = plans.map((plan,index) => `<div class="room-round-config" data-room-round>
            <input class="input" type="text" data-title aria-label="Round ${index + 1} title" maxlength="120" placeholder="Round ${index + 1}" value="${esc(plan.title)}">
            <input class="input" type="number" data-count aria-label="Round ${index + 1} question count" inputmode="numeric" min="1" max="${total}" step="1" value="${esc(plan.count)}" required>
            <button class="quiet-button" type="button" data-remove-room-round="${index}" aria-label="Remove round ${index + 1}"${plans.length === 1 ? ' disabled' : ''}>Remove</button>
            <input class="input" type="text" data-reward aria-label="Round ${index + 1} reward" maxlength="240" placeholder="Reward (optional)" value="${esc(plan.reward)}">
        </div>`).join('');
        form.querySelector<HTMLButtonElement>('[data-add-room-round]').disabled = plans.length >= Math.min(total,100);
    }
    function editRound(form: HTMLFormElement, event: MouseEvent) {
        const button = (event.target as Element).closest<HTMLButtonElement>('button');
        if (!button || !(button.hasAttribute('data-add-room-round') || button.hasAttribute('data-remove-room-round'))) return;
        const plans = roundPlans(form);
        if (button.hasAttribute('data-add-room-round')) {
            const split = plans.findLastIndex(plan => plan.count > 1);
            if (split < 0) return;
            plans[split].count--;
            plans.push({title:'',reward:'',count:1});
        } else {
            const index = Number(button.dataset.removeRoomRound);
            const [removed] = plans.splice(index,1);
            if (!plans.length) return;
            plans[Math.max(0,index-1)].count += removed.count || 0;
        }
        renderRounds(form,plans);
        updateGameFields(form);
        if (button.hasAttribute('data-add-room-round')) {
            [...form.querySelectorAll<HTMLInputElement>('[data-title]')].at(-1)?.focus({preventScroll:true});
        } else form.querySelector<HTMLButtonElement>('[data-add-room-round]').focus({preventScroll:true});
    }
    function openGameSettings() {
        const st = S.roomState;
        if (!host() || !S.connected || !st?.settings || st.phase === 'finished') return;
        const settings = st.settings, game = settings.game;
        if (!lobby() && !game) {
            context.modal('Game settings', '<p class="muted">Change game settings in the lobby.</p>'); back(); return;
        }
        const teams = settings.competition?.teams;
        const limits = st.roomGameSettings ?? {};
        const total = Number(st.totalQuestions)||1;
        context.modal('Game settings', `<form id="room-game-form" ${lobby() ? 'data-lobby="true"' : ''} data-questions="${total}" data-require-lives="${limits.livesRequired === true}">
            <fieldset class="room-game-fields">
            ${lobby() ? select('room-game-type','Game type',game?'game':'quiz',[['quiz','Quiz'],['game','Live game']]) : ''}
            ${revealFields(game)}
            ${lobby() ? `
                ${select('room-scoring','Scoring',settings.scoring,[['speed','Speed + accuracy'],['accuracy','Accuracy only']])}
                <div class="two-col room-game-numbers">
                ${number('room-max-people','Participant limit',limits.participantLimit ?? 0,0,limits.accountLimit ?? 500)}
                ${number('room-question-delay','Countdown (seconds)',settings.questionDelay??0,0,30)}
                </div>
                <p class="hint">0 uses your account limit for participants and turns off the countdown.</p>
                <div class="room-game-options">${switches.map(([key,label])=>toggle('room-opt-'+key,label,settings[key])).join('')}</div>
                <details class="room-game-section" data-room-round-config>
                    <summary>Round plan</summary>
                    <p class="hint">Split your ${total} questions in order.</p>
                    <div data-room-round-list></div>
                    <button class="quiet-button" type="button" data-add-room-round>Add round</button>
                </details>
                <details class="room-game-section">
                    <summary>Competition</summary>
                    <div class="two-col room-game-numbers">
                    ${number('room-starting-lives','Starting lives',settings.competition?.lives??0,0,12)}
                    <div data-room-lives-reset>${select('room-lives-reset','Restore lives',settings.competition?.livesReset??'game',[['game','Next game'],['round','Each round']])}</div>
                    </div>
                    <p class="hint">${limits.livesRequired ? 'These questions need lives.' : '0 turns lives off.'} Late joins are off with lives or teams.</p>
                    ${S.roomState?.study ? '' : toggle('room-competition-teams','Enable teams',!!teams)}
                    <div data-room-team-config><div class="two-col room-game-numbers">
                    ${number('room-team-a','Team A capacity',teams?.a??1,1,499)}
                    ${number('room-team-b','Team B capacity',teams?.b??7,1,499)}
                    </div>
                    ${select('room-team-join','New players',teams?.assignment??'auto',[['auto','Assign automatically'],['pick','Players choose']])}
                    ${select('room-team-scoring','Winning team',teams?.scoring??'points',[['points','Most points'],['elimination','Last team standing']])}
                    <div data-room-team-shared>${toggle('room-team-shared','Shared team lives',teams?.sharedLives===true)}</div>
                    </div>
                </details>` : ''}
            </fieldset>
            <p class="small muted" data-room-config-status role="status"></p>
            <div id="room-game-error" role="alert"></div>
            <button type="submit" class="btn primary full">Save settings</button>
        </form>`);
        back();
        const form = $<HTMLFormElement>('#room-game-form');
        form.addEventListener('input', () => updateGameFields(form));
        form.addEventListener('change', () => updateGameFields(form));
        if (form.dataset.lobby) {
            roundsAtOpen = settings.roundsEnabled ? settings.rounds.map(({title,reward,questionIds})=>({title,reward,count:questionIds.length})) :
                [{title:'',reward:'',count:total}];
            renderRounds(form,roundsAtOpen);
            form.addEventListener('click',event=>editRound(form,event));
        }
        updateGameFields(form);
    }
    async function saveGame(form: HTMLFormElement) {
        if (form.dataset.lobby && !lobby()) throw new Error('Change game settings before starting.');
        const value = <T extends HTMLInputElement | HTMLSelectElement>(id: string) => form.querySelector<T>('#'+id);
        const count = (id: string) => value<HTMLInputElement>(id).valueAsNumber;
        const isOn = (id: string) => value<HTMLInputElement>(id)?.checked === true;
        const reveal = value('room-game-reveal').value;
        const revealDelay = count('room-game-reveal-delay');
        if (!form.dataset.lobby) {
            await request({type:'game_reveal',reveal,revealDelay});
        } else {
            const settings: DataRecord = {
                scoring:value('room-scoring').value, participantLimit:count('room-max-people'),
                questionDelay:count('room-question-delay'),
                game:value('room-game-type').value==='game'?{reveal,revealDelay}:null,
                ...Object.fromEntries(switches.map(([key])=>[key,isOn('room-opt-'+key)])),
                competition:{
                    lives:count('room-starting-lives'), livesReset:value('room-lives-reset').value,
                    ...(isOn('room-competition-teams')?{teams:{
                        a:count('room-team-a'), b:count('room-team-b'),
                        scoring:value('room-team-scoring').value, assignment:value('room-team-join').value,
                        sharedLives:isOn('room-team-shared') && value('room-team-scoring').value==='elimination'
                    }}:{})
                }
            };
            const plans = settings.roundsEnabled ? roundPlans(form) : null;
            if (plans && plans.reduce((total, plan) => total + plan.count, 0) !== Number(form.dataset.questions))
                throw new Error('The round counts must add up to ' + form.dataset.questions + ' questions.');
            const changed = plans && JSON.stringify(plans) !== JSON.stringify(roundsAtOpen);
            const rounds = changed ? plans.map((plan,index) => ({
                count:plan.count, ...(plan.title !== roundsAtOpen[index]?.title ? {title:plan.title} : {}),
                ...(plan.reward !== roundsAtOpen[index]?.reward ? {reward:plan.reward} : {})
            })) : undefined;
            await request({type:'room_game_settings',settings,...(rounds?{rounds}:{})});
        }
        if (form.isConnected) context.closeModal();
    }

    function teamRoster() {
        return lobby() && S.roomState.settings?.competition?.teams ? (S.roomState.resultPlayers ?? []) as RoomResultPlayer[] : null;
    }
    function updateTeams(form: HTMLFormElement) {
        const roster = teamRoster(), selectList = form.querySelector<HTMLElement>('[data-team-list]');
        const key = JSON.stringify(roster?.map(({id,name,connected,team})=>[id,name,connected,team]) ?? []);
        if (selectList.dataset.roster !== key) {
            const scroll = selectList.scrollTop, focused = document.activeElement?.id;
            selectList.dataset.roster = key;
            selectList.innerHTML = roster?.length ? roster.map(player => `<div class="room-team-entry">
                <label for="team-${esc(player.id)}" dir="auto">${esc(player.name)}${player.connected?'':' <small class="muted">Disconnected</small>'}</label>
                <select class="input" id="team-${esc(player.id)}" data-team-player="${esc(player.id)}" aria-label="${esc(player.name)}’s team">
                    <option value="a"${selected(teamDraft.get(player.id)??player.team,'a')}>Team A</option>
                    <option value="b"${selected(teamDraft.get(player.id)??player.team,'b')}>Team B</option>
                </select></div>`).join('') : '<p class="small muted">Waiting for players.</p>';
            selectList.scrollTop = scroll;
            if (focused?.startsWith('team-')) document.getElementById(focused)?.focus({preventScroll:true});
        }
        const max = S.roomState?.settings?.competition?.teams;
        const seats = {a:0,b:0};
        if (roster) for (const player of roster) {
            const team = teamDraft.get(player.id) ?? player.team;
            if (team) seats[team]++;
        }
        form.querySelector('[data-team-count]').textContent = roster ? `Team A ${seats.a}/${max.a} · Team B ${seats.b}/${max.b}` : '';
        const full = roster && (seats.a>max.a || seats.b>max.b);
        const status = form.querySelector('[data-team-status]');
        status.textContent = !roster ? 'Teams can be changed in the lobby.' : !S.connected ? 'Reconnect to change teams.' : full ? 'One team is over capacity. Move another player to swap.' : '';
        const disabled = !roster || !S.connected || !!pending;
        selectList.querySelectorAll<HTMLSelectElement>('select').forEach(input=>{input.disabled=disabled;});
        form.querySelector<HTMLButtonElement>('button[type=submit]').disabled = disabled || full || !roster?.some(player=>teamDraft.has(player.id)&&teamDraft.get(player.id)!==player.team);
    }
    function openTeams() {
        if (!teamRoster() || !S.connected) return;
        teamDraft = new Map();
        context.modal('Assign teams', `<form id="room-teams-form">
            <p class="small muted" data-team-count></p><div class="room-team-list" data-team-list></div>
            <p class="small muted" data-team-status role="status"></p><div id="room-teams-error" role="alert"></div>
            <button type="submit" class="btn primary full">Save teams</button></form>`);
        back();
        const form = $<HTMLFormElement>('#room-teams-form');
        form.addEventListener('change',event=>{
            const input = event.target as HTMLSelectElement;
            if (input.dataset.teamPlayer) teamDraft.set(input.dataset.teamPlayer,input.value as TeamId);
            updateTeams(form);
        });
        updateTeams(form);
    }
    async function saveTeams(form: HTMLFormElement) {
        const players = teamRoster()?.flatMap(player => {
            const team = teamDraft.get(player.id);
            return team && team !== player.team ? [{playerId:player.id, team}] : [];
        });
        if (!players?.length) return;
        await request({type:'room_teams',players});
        if (form.isConnected) context.closeModal();
    }
    function update() {
        const game = $<HTMLFormElement>('#room-game-form'), teams = $<HTMLFormElement>('#room-teams-form');
        if (game) updateGameFields(game);
        if (teams) updateTeams(teams);
    }
    return {
        update, receive, clear: () => pending?.finish('Reconnect to update the room.'),
        actions: {'room-game-settings':openGameSettings,'room-teams':openTeams},
        forms: {'room-game-form':{submit:saveGame,errorTarget:'#room-game-error',afterSubmit:update},
            'room-teams-form':{submit:saveTeams,errorTarget:'#room-teams-error',afterSubmit:update}}
    };
}
