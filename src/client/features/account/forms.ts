import type {AppContext} from '../../app/context.js';
import { $ } from '../../core/dom.js';
export function createFeaturesAccountForms(context: AppContext) {
    const S = context.state;
    const backend = (...args) => context.backend(...args);
    const accountChatView = (...args) => context.accountChatView(...args);
    const toast = (...args) => context.toast(...args);
    const authRequest = (...args) => context.authRequest(...args);
    const getToken = (...args) => context.getToken(...args);
    return { forms: { "account-chat-form": { submit: async (form) => {
                    await backend('/api/account/chat', { code: $('#account-chat-code').value });context.rememberChatAccess({unlocked:true,application:S.chatApplication});
                    if ($('#account-chat-content'))
                        $('#account-chat-content').innerHTML = accountChatView(true);
                    toast('Chat unlocked.');
                }, errorTarget: '#account-chat-error' },
                "password-form": {
                    submit: async (form: HTMLFormElement) => {
                        const data = await authRequest('user', { password: $('#new-password').value }, 'PUT', await getToken());
                        form.reset();
                        if (data?.id && data.id === context.activeUser()?.id && S.session) {
                            const merged = { ...data, app_metadata: { ...data.app_metadata, providers: [...new Set([...(data.app_metadata?.providers || []), 'email'])] } };
                            context.saveSession({ ...S.session, user: merged });
                            const note = $<HTMLElement>('.account-provider');
                            if (note) note.textContent = 'Signed in with email and Google';
                            const summary = form.closest('details')?.querySelector('summary');
                            if (summary?.firstChild && summary.textContent?.includes('Set password')) {
                                summary.firstChild.textContent = 'Change password ';
                            }
                            form.querySelector('.settings-hint')?.remove();
                            const button = $<HTMLButtonElement>('button[type="submit"]', form);
                            if (button) button.textContent = 'Update password';
                        }
                        toast('Your password has been updated.');
                    }
                }
            } };
}
