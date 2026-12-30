// The app: routing, what you may see when, the navigation bar, and the toasts.
import { compatible } from './api.js';
import { h, mount } from './dom.js';
import { loadLegal, markSeen, pendingNotices } from './legal.js';
import { notice } from './ui.js';
import * as accountViews from './views/account.js';
import * as feedbackView from './views/feedback.js';
import * as profileView from './views/profile.js';
import * as roundView from './views/round.js';
import * as settings from './views/settings.js';
import { explain, NAME } from './wording.js';
const LOGGED_OUT_PATHS = ['/', '/stats'];
const UNFINISHED_PATHS = ['/profile', '/account', '/stats', '/feedback'];
export function createApp({ api, root, nav, toasts, win = globalThis.window, storage = globalThis.localStorage ?? null }) {
    const state = { info: null, legal: null, me: null, round: null };
    const banner = h('div', { class: 'banners' }); // what changed in the terms or policy, for someone signed in
    const announced = h('div', { class: 'announcement' }); // what the moderator is telling everyone, over every page
    let ctx = null;
    let renderToken = 0;
    const toast = (message, { seconds = 4 } = {}) => {
        const el = h('p', { class: 'toast', role: 'status' }, message);
        toasts.append(el);
        setTimeout(() => el.remove(), seconds * 1000);
        return el;
    };
    // ---- state ----
    // Who is signed in. (Where the round is, a phone number and a place in the round change with time, so the page reads them
    // when it is drawn.)
    const refresh = async () => {
        let next = null; // replaced in one step, never left empty while the request is out
        if (api.token) {
            try {
                next = await api.me();
            }
            catch (error) {
                const status = error.status;
                if (status !== 401 && status !== 403)
                    throw error;
                next = null;
            }
        }
        state.me = next;
        if (next)
            await readRound();
        drawNav();
        drawBanner();
    };
    // The number the bar gives the round: the one that is on, or the next. (If it can't be read, the bar just says "Round".)
    const readRound = async () => {
        const number = await api.round().then((r) => r.number, () => state.round);
        const changed = number !== state.round;
        state.round = number;
        return changed;
    };
    // Read on every page, so it appears and goes without a reload. (If it can't be read, what is showing stays.)
    const readAnnouncement = async () => {
        const said = await api.announcement().then((a) => a.text, () => undefined);
        if (said === undefined || said === (announced.textContent || null))
            return; // (unchanged is left alone: not read out again)
        mount(announced, said ? h('p', { class: 'notice info', role: 'status' }, said) : null);
    };
    // Nobody is asked to agree again when the terms or the policy change. They are told once, and can read the new text (or
    // the announced one) and, if they would rather not continue under it, delete their account.
    function drawBanner() {
        const notices = state.me && state.legal ? pendingNotices(state.legal, storage) : [];
        mount(banner, notices.map((n) => h('p', { class: 'notice info', role: 'status' }, `${n.text} `, h('a', { href: n.href }, 'Read it'), ' If you would rather not continue under it, you can delete your account. ', h('button', { type: 'button', class: 'link', onclick: () => { markSeen(storage, [n.key]); drawBanner(); } }, 'Dismiss'))));
    }
    const show = (node) => {
        win.document.body.classList.remove('modal-open'); // a page that was showing a card doesn't leave the next one locked
        mount(root, node);
    };
    const go = (path) => {
        if (win.location.hash === `#${path}`) {
            void route();
            return;
        }
        win.location.hash = `#${path}`;
    };
    api.onSessionEnded = () => {
        state.me = null;
        drawNav();
        toast('Your session ended. Please log in again.');
        go('/');
    };
    // ---- navigation ----
    // The link to the page you are on is marked (and underlined, by the stylesheet).
    function markCurrent() {
        const here = win.location.hash || '#/';
        for (const a of nav.querySelectorAll('.links a')) {
            if (a.getAttribute('href') === here && here !== '#/')
                a.setAttribute('aria-current', 'page');
            else
                a.removeAttribute('aria-current');
        }
    }
    function drawNav() {
        const link = (href, label) => h('a', { href: `#${href}` }, label);
        // The front door is also where a step of signing up or logging in is shown, so going there has to redraw it even when the
        // address is already its own.
        const front = (attrs, label) => h('a', { ...attrs, href: '#/', onclick: (event) => { event.preventDefault(); go('/'); } }, label);
        const me = state.me;
        const ready = !!me && me.name !== null; // (a profile exists; whether you have joined is the round's page)
        // Your own profile is its own link, called by your name ("Profile" until you have one). The name is text, never markup.
        const mine = () => h('a', { href: '#/profile', class: 'me' }, me?.name || 'Profile');
        mount(nav, front({ class: 'brand' }, h('img', { src: 'heart.svg', alt: NAME, width: 56, height: 56 })), h('span', { class: 'links' }, ready
            ? [
                link('/round', state.round ? `Round ${state.round}` : 'Round'),
                link('/stats', 'Stats'),
                link('/feedback', 'Feedback'),
                mine(),
                link('/account', 'Account'),
            ]
            : null, 
        // Someone still finishing their profile can get to it.
        me && !ready ? [link('/feedback', 'Feedback'), mine(), link('/account', 'Account')] : null, !me ? [front({}, 'Log in'), front({}, 'Sign up')] : null));
        markCurrent();
    }
    // What you may see right now: logged-out people see the front door, and people whose profile isn't finished are taken to it.
    function gate(path) {
        const legal = path.startsWith('/legal/');
        const me = state.me;
        if (!me)
            return LOGGED_OUT_PATHS.includes(path) || legal ? path : '/';
        if (me.name === null)
            return UNFINISHED_PATHS.includes(path) || legal ? path : '/profile';
        if (path === '/')
            return '/round';
        return path;
    }
    function routes(c) {
        return {
            '/': () => accountViews.home(c),
            '/profile': () => profileView.profile(c),
            '/round': () => roundView.round(c),
            '/account': () => settings.account(c),
            '/stats': () => settings.stats(c),
            '/feedback': () => feedbackView.feedback(c),
        };
    }
    async function route() {
        if (!ctx)
            return;
        const c = ctx;
        const wanted = (win.location.hash || '#/').slice(1) || '/';
        const path = gate(wanted);
        if (path !== wanted) {
            win.location.hash = `#${path}`;
            return;
        }
        markCurrent();
        void readAnnouncement();
        if (state.me)
            void readRound().then((changed) => changed && drawNav()); // (a new round may have begun since)
        const token = ++renderToken;
        const make = path.startsWith('/legal/') ? () => settings.legalDocument(c, path.slice('/legal/'.length)) : routes(c)[path];
        if (!make)
            return show(notice('Nothing here.', 'info'));
        show(h('p', { class: 'hint', role: 'status' }, 'Loading…'));
        try {
            const node = await make();
            if (token === renderToken)
                show(node);
        }
        catch (error) {
            if (token === renderToken)
                show(notice(explain(error, state.info), 'error'));
        }
        return undefined;
    }
    async function start() {
        let info;
        try {
            info = await api.info();
        }
        catch (error) {
            show(notice(explain(error), 'error'));
            return;
        }
        state.info = info;
        let legal;
        try {
            legal = await loadLegal(api);
        }
        catch (error) {
            show(notice(explain(error), 'error'));
            return;
        }
        state.legal = legal;
        nav.after(announced, banner);
        ctx = {
            api,
            info,
            legal,
            get me() {
                return state.me;
            },
            set me(value) {
                state.me = value;
            },
            toast,
            refresh,
            show,
            go,
        };
        win.document.title = NAME;
        if (!compatible(info)) {
            nav.after(notice(`This server implements version ${info.api_version} of the Pyaar API, and this client is written for another. Some things may not work.`));
        }
        await refresh();
        win.addEventListener('hashchange', () => void route());
        await route();
    }
    return {
        get ctx() {
            if (!ctx)
                throw new Error('the app has not started');
            return ctx;
        },
        start,
        route,
    };
}
