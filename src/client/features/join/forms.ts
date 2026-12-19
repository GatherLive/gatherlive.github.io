import type {AppContext} from '../../app/context.js';
import {checkHoneypot} from '../../core/forms.js';
import { $ } from '../../core/dom.js';
import { setRoute } from '../../core/route.js';
export function createFeaturesJoinForms(context: AppContext) {
    const S = context.state;
    const savedPlayer = (...args) => context.savedPlayer(...args);
    const connectRoom = (...args) => context.connectRoom(...args);
    return { forms: { "join-form": { submit: async (form) => {
                    checkHoneypot(form);
                    const code = $('#join-code').value, name = $('#join-name').value.trim();
                    if (!/^\d{6}$/.test(code) || !name)
                        throw new Error('Enter a six digit code and your name.');
                    const previous = savedPlayer(code, name);
                    const teamPrompt = S.joinTeamPrompt?.code === code ? S.joinTeamPrompt : null;
                    const team = teamPrompt ? $<HTMLSelectElement>('#join-team')?.value : undefined;
                    const verificationCode = $<HTMLInputElement>('#join-verification-code')?.value.trim() ?? teamPrompt?.verificationCode;
                    S.room = { ...previous, code, role: 'player', name, verificationCode, team };
                    try { localStorage.setItem('gather.name', name); } catch { }
                    S.fatalRoomError = null;
                    setRoute(`/room/${code}`);
                    connectRoom();
                } } } };
}
