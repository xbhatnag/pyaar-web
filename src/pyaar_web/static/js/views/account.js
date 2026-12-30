// The front door, where logging in and signing up both happen. All of it is by texted codes: there are no passwords.
import { h } from '../dom.js';
import { DOCUMENT_NAMES, LABELS } from '../legal.js';
import { button, errorSlot, field, run } from '../ui.js';
import { cleanPhone, NAME, PHONE_HELP, roundStatusText, typedPhone } from '../wording.js';
// The front door (only someone logged out sees it): a phone number, and under it whatever the next step asks for.
export function home(ctx) {
    const { api, info } = ctx;
    const errors = errorSlot();
    const status = h('p', { class: 'round-status', role: 'status' });
    // (if the round can't be read, the page still lets people in)
    api.round().then((round) => (status.textContent = roundStatusText(round, info.rounds.period_days)), () => undefined);
    const phone = h('input', { type: 'tel', autocomplete: 'tel', placeholder: '111-222-3333', 'aria-label': 'Phone number' });
    // The dashes go in as you type. (Not while the caret is back in the middle: rewriting then would throw it to the end.)
    phone.addEventListener('input', () => {
        if (phone.selectionEnd === phone.value.length)
            phone.value = typedPhone(phone.value);
    });
    const login = h('button', { type: 'submit', class: 'primary' }, 'Login');
    const signUp = button('Signup', { class: 'primary', onclick: () => askDetails() });
    const choices = h('div', { class: 'row' }, login, signUp);
    const step = h('div', { class: 'step' });
    let texted = false; // a code is on its way to the number as typed
    const back = () => button('Back', { class: 'link', onclick: () => reset() });
    function reset() {
        texted = false;
        step.replaceChildren();
        errors.show(null);
        choices.hidden = false;
    }
    // Put the next step's fields under the number, in place of the two buttons.
    function next(submit, label, ...fields) {
        const go = h('button', { type: 'submit', class: 'primary' }, label);
        const form = h('form', { class: 'stack', novalidate: true }, ...fields, h('div', { class: 'row' }, go, back()));
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            void submit(go);
        });
        errors.show(null);
        choices.hidden = true;
        step.replaceChildren(form);
        form.querySelector('input')?.focus();
    }
    const codeInput = () => h('input', { inputmode: 'numeric', pattern: '[0-9]{6}', maxlength: 6, required: true, autocomplete: 'one-time-code', placeholder: 'Code', 'aria-label': 'Code' });
    const lasts = `It works for ${info.accounts.phone.code_valid_minutes} minutes.`;
    // The answer to asking for a login code is the same for every number, so this step is shown whether or not the number has
    // an account: a wrong number simply never gets a code.
    function askLoginCode(number, said = 'If that number is registered, we’ll send a code.') {
        const code = codeInput();
        next(async (enter) => {
            const session = await run(enter, errors, info, () => api.login(number, code.value.trim()));
            if (session) {
                await ctx.refresh();
                ctx.go('/round');
            }
        }, 'Log in', h('p', { class: 'hint', role: 'status' }, said), code);
        texted = true;
    }
    // The code texted at sign-up. Once it is right the account exists, and a login code is texted straight away.
    function askConfirmCode(number) {
        const code = codeInput();
        const resent = h('p', { class: 'hint', role: 'status' });
        next(async (submit) => {
            const confirmed = await run(submit, errors, info, () => api.confirm(number, code.value.trim()));
            if (!confirmed)
                return;
            const sent = await run(submit, errors, info, () => api.askLoginCode(number));
            if (sent !== undefined)
                return askLoginCode(number, `Your number is confirmed. We texted you a new code to log in with. ${lasts}`);
            step.replaceChildren(); // (no code went: the error stays, and Login asks again)
            choices.hidden = false;
            texted = false;
        }, 'Confirm', h('p', { class: 'hint', role: 'status' }, `We texted you a six-digit code. ${lasts}`), code, button('Send a new code', {
            class: 'link',
            onclick: async (event) => {
                const sent = await run(event.target, errors, info, () => api.resend(number));
                if (sent !== undefined)
                    resent.textContent = 'A new code is on its way (at most one a minute).';
            },
        }), resent);
        texted = true;
    }
    // Signing up needs more than a number: a birth date, and one yes to whatever the server has (its terms and its policy, as
    // they stand). Nobody is asked again later.
    function askDetails() {
        if (!cleanPhone(phone.value))
            return errors.show([PHONE_HELP]);
        const birth = h('input', { type: 'date', required: true, autocomplete: 'bday' });
        // (they open in a new tab, so that reading them doesn't lose what was typed)
        const links = legalLinks(ctx, '_blank');
        const agree = links ? h('input', { type: 'checkbox', required: true }) : null;
        next(async (submit) => {
            const number = cleanPhone(phone.value);
            if (!number)
                return errors.show([PHONE_HELP]);
            if (!birth.value)
                return errors.show(['Please give your birth date.']);
            const done = await run(submit, errors, info, () => api.signup({ phone: number, birthDate: birth.value, agreed: agree ? agree.checked : false }));
            if (done)
                askConfirmCode(number);
        }, 'Create account', field('Birth date', birth, `You must be ${info.age.minimum} or over. The server keeps it to deal you people in your age range, and never shows it to anyone.`), agree
            ? h('div', { class: 'agree' }, h('label', { class: 'check' }, agree, ' I agree to the terms and the privacy policy of this server, as they are now.'), h('p', { class: 'hint' }, 'Read them first: ', links), h('p', { class: 'hint' }, 'If they change, you are told and nobody asks you to agree again. If you would rather not continue under the new ones, you can delete your account.'))
            : null);
    }
    const form = h('form', { class: 'stack', novalidate: true }, phone, choices);
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (choices.hidden)
            return undefined; // (the step below has its own button)
        const number = cleanPhone(phone.value);
        if (!number)
            return errors.show([PHONE_HELP]);
        const sent = await run(login, errors, info, () => api.askLoginCode(number));
        if (sent !== undefined)
            askLoginCode(number);
        return undefined;
    });
    // A code belongs to the number it was texted to: change the number and you start again.
    phone.addEventListener('input', () => {
        if (texted)
            reset();
    });
    return h('div', { class: 'front' }, h('img', { class: 'logo', src: 'heart.svg', alt: '', width: 144, height: 144 }), h('h1', {}, NAME), status, form, step, errors);
}
// Links to what this server has: its terms and its policy.
export function legalLinks(ctx, target) {
    const links = DOCUMENT_NAMES.filter((name) => ctx.legal[name]).map((name) => h('a', { href: `#/legal/${name}`, target: target ?? null }, LABELS[name]));
    return links.length ? h('p', { class: 'legal-links' }, links) : null;
}
