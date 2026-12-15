import {esc} from '../../core/dom.js';
import {icon} from '../../core/icons.js';
import {authProviders} from '../auth/oauth.js';
export function accountSettings(context){
 const user = context.activeUser();
 const providers = authProviders(user);
 const googleOnly = providers.google && !providers.email;
 const providerNote = providers.google ? `<p class="account-provider">${providers.email ? 'Signed in with email and Google' : 'Signed in with Google'}</p>` : '';
 const passwordHint = googleOnly ? '<p class="settings-hint">Add a password if you also want to sign in with your email address.</p>' : '';
 return `<section class="settings-group"><div class="account-identity"><span class="account-initial" aria-hidden="true">${esc(user?.email?.[0]?.toUpperCase()||'G')}</span><div><h2>Your account</h2><p>${esc(user?.email||'')}</p>${providerNote}</div></div><details class="settings-disclosure"><summary>${googleOnly ? 'Set password' : 'Change password'} ${icon('down',18)}</summary><form id="password-form" class="settings-form">${passwordHint}<div class="field"><label for="new-password">New password</label><input id="new-password" type="password" minlength="8" maxlength="128" autocomplete="new-password" required></div><button class="btn" type="submit">${googleOnly ? 'Save password' : 'Update password'}</button></form></details></section><section class="settings-group"><div class="settings-section-head"><h2>Room chat access</h2></div><div id="account-chat-content">${context.cachedAccountChatView()}</div></section><section class="settings-group settings-account-actions"><button class="settings-link" data-action="sign-out">${icon('logout',19)}<span><strong>Sign out</strong></span>${icon('chevron',18)}</button><button class="settings-link settings-danger" data-action="delete-account">${icon('trash',19)}<span><strong>Delete your account</strong><small>Permanently remove your account and saved data.</small></span>${icon('chevron',18)}</button></section>`;
}
