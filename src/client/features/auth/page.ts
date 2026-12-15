import type {AppContext} from '../../app/context.js';
import {pageHeading} from '../../core/navigation.js';
import {honeypotField} from '../../core/forms.js';
import { icon } from '../../core/icons.js';
import { esc } from '../../core/dom.js';
import { policyNotice } from '../legal/page.js';
export function createFeaturesAuthPage(context: AppContext) {
    const S = context.state;
    const discardTurnstile = (...args) => context.discardTurnstile(...args);
    const shell = (...args) => context.shell(...args);
    const mountTurnstile = (...args) => context.mountTurnstile(...args);
    function authView() {
        discardTurnstile();
        const signup = S.authMode === 'signup', recover = S.authMode === 'recover', reset = S.authMode === 'reset';
        const showGoogle = !recover && !reset;
        const notice = signup ? policyNotice('creating an account', '#host/signup') : '';
        const googleBlock = showGoogle ? `<div class="auth-divider" aria-hidden="true"><span>or</span></div>${S.authError ? `<div class="error-note" role="alert">${esc(S.authError)}</div>` : ''}<button class="btn full auth-google" type="button" data-action="auth-google">${icon('google', 18)}<span>Continue with Google</span></button>` : '';
        const footClass = signup || recover ? 'auth-foot auth-foot-single' : 'auth-foot';
        shell(`<main class="auth-layout"><section class="auth-card">${pageHeading(reset ? 'Reset password' : recover ? 'Forgot password?' : signup ? 'Create account' : 'Sign in')}<form id="auth-form">${reset ? '' : `<div class="field"><label for="auth-email">Email</label><input id="auth-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required maxlength="254"></div>`}${recover ? '' : `<div class="field"><label for="auth-password">${reset ? 'New password' : 'Password'}</label><input id="auth-password" name="password" type="password" autocomplete="${signup || reset ? 'new-password' : 'current-password'}" placeholder="${signup || reset ? 'At least 8 characters' : 'Your password'}" minlength="${signup || reset ? 8 : 1}" required maxlength="128"></div>`}${S.authMessage ? `<div class="info-note">${esc(S.authMessage)}</div>` : ''}${reset ? '' : '<div id="turnstile-slot" class="turnstile-slot"></div><p id="turnstile-status" class="small muted" role="status" hidden></p><div id="turnstile-retry" hidden><button class="quiet-button" type="button" data-action="retry-turnstile">Retry verification</button></div>'}<div id="form-error" role="alert"></div>${signup ? honeypotField() : ''}<button class="btn primary full" type="submit" ${reset ? '' : 'disabled'}>${reset ? 'Save password' : recover ? 'Send reset link' : signup ? 'Create account' : 'Sign in'} ${icon('arrow', 16)}</button></form>${googleBlock}${notice}${!reset ? `<div class="${footClass}"><button class="quiet-button" data-action="auth-mode" data-mode="${signup || recover ? 'login' : 'signup'}">${signup || recover ? 'Sign in' : 'Create account'}</button>${!signup && !recover ? '<button class="quiet-button" data-action="auth-mode" data-mode="recover">Forgot password?</button>' : ''}</div>` : ''}</section></main>`);
        if (!reset)
            void mountTurnstile();
    }
    return { authView };
}
