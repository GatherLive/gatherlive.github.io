import type {AppContext} from '../../app/context.js';
import {startGoogleAuth} from './oauth.js';
export function createFeaturesAuthActions(context: AppContext) {
    const S = context.state;
    const authView = (...args) => context.authView(...args);
    return { actions: {
            'auth-mode': el => { S.authMode = el.dataset.mode; S.authMessage = ''; S.authError = ''; authView(); },
            'auth-google': async (el) => {
                S.authError = '';
                S.authMessage = '';
                const label = el.innerHTML;
                el.innerHTML = '<span class="spinner" aria-hidden="true"></span> Loading…';
                try {
                    const url = await startGoogleAuth(S.config.googleClientId, S.authReturnTo, S.authMode);
                    location.assign(url);
                } catch (error: any) {
                    if (el.isConnected) el.innerHTML = label;
                    S.authError = error?.message || 'Could not start Google sign-in.';
                    authView();
                }
            }
        } };
}
