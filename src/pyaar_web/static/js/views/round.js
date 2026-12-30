// The round, on one page, numbered: whatever its phase has for you, in this order. Join: joining. Like: your dating pool. Results:
// the likes you were sent. The days after: when the next round opens, and the numbers you took, until joining next opens.
import { needMe } from '../ctx.js';
import { h } from '../dom.js';
import { button, errorSlot, run, section, textLink, when } from '../ui.js';
import { dayText, LEFT_OUT_TEXT, roundStatusText } from '../wording.js';
import { datingPool, likesYou } from './discover.js';
// Laid out like the front door: a line or two about the round, and under it the one thing to do. No boxes.
function joining(ctx, round, mine, then) {
    const { api, info } = ctx;
    const errors = errorSlot();
    const act = (label, action) => {
        const pressed = button(label, {
            class: 'primary',
            onclick: async () => {
                const done = await run(pressed, errors, info, action);
                if (done !== undefined)
                    then();
            },
        });
        return pressed;
    };
    // Joined or not: the statistics, and your profile, which can still be changed until the round starts.
    const links = [
        h('a', { href: '#/stats', class: 'button aside stats' }, 'Check the stats'),
        h('a', { href: '#/profile', class: 'button aside' }, 'Update your profile'),
    ];
    // How many more the moderator's minimum needs, by the statistics' count of who has joined. Nothing once it is met.
    const minimum = round.minimum_to_start;
    const needs = h('p', { class: 'round-status needs', hidden: true });
    if (minimum) {
        // (if the count can't be read, nothing is said)
        void api.transparency().then(({ current_round: current }) => {
            const more = current?.number === round.number ? minimum - current.joined : 0;
            if (more <= 0)
                return;
            needs.textContent = `${more} more ${more === 1 ? 'person needs' : 'people need'} to join for Round ${round.number} to start`;
            needs.hidden = false;
        }, () => { });
    }
    return h('div', { class: 'join' }, mine.attending
        ? [
            h('p', { class: 'joined', role: 'status' }, `You’ve joined Round ${round.number}!`),
            h('p', { class: 'round-status' }, `See you ${dayText(round.like_opens_at)}`),
            needs,
            ...links,
            act('I changed my mind', () => api.leaveRound()),
        ]
        : [h('p', { class: 'round-status' }, roundStatusText(round, info.rounds.period_days)), needs, ...links, act('Join this round', () => api.joinRound())], errors);
}
// The days after a round, laid out like joining: when the next one opens, when the last one ended, and, behind a button, the
// numbers you took in it (until joining next opens).
function waiting(ctx, round) {
    const { api, info } = ctx;
    const errors = errorSlot();
    const root = h('div', { class: 'join' }, h('p', { class: 'round-status' }, `Round ${round.number} opens ${dayText(round.join_opens_at)}`));
    const stats = h('a', { href: '#/stats', class: 'button aside stats' }, 'Check the stats');
    if (round.number === 1) {
        root.append(stats);
        return root; // (there is no round before the first)
    }
    const ended = Date.parse(round.closes_at) - info.rounds.period_days * 24 * 3_600_000; // a period before the next one closes
    root.append(h('p', { class: 'round-status' }, `Round ${round.number - 1} ended ${dayText(new Date(ended))}`));
    const tell = h('a', { href: '#/feedback', class: 'button aside tell' }, 'Send Feedback');
    void run(null, errors, info, () => api.contacts()).then((taken) => {
        if (!taken)
            return root.append(errors, stats, tell);
        if (!taken.length)
            return root.append(stats, tell); // nothing to have forgotten
        const list = h('ul', { class: 'contact-list', hidden: true }, taken.map((c) => h('li', { 'data-id': c.profile_id }, h('strong', {}, c.name), ': ', textLink(c, needMe(ctx).name))));
        const ask = button('Forgot a phone number?', {
            class: 'primary',
            'aria-expanded': 'false',
            onclick: () => {
                list.hidden = !list.hidden;
                ask.setAttribute('aria-expanded', String(!list.hidden));
            },
        });
        root.append(ask, list, stats, tell);
    });
    return root;
}
// Joined a round that took place, but no pool could be made: nothing to look at or send.
function leftOut(round) {
    return section('You are left out of this round', h('p', {}, LEFT_OUT_TEXT), h('p', {}, 'Joining the next round opens ', when(round.join_opens_at), '.'));
}
// What is happening in the round, and what to do about it.
function phaseContent(ctx, round, mine, redraw) {
    switch (round.phase) {
        case 'join':
            return [joining(ctx, round, mine, redraw)];
        case 'like':
            if (!mine.attending)
                return [section('You are not in this round', h('p', {}, 'Joining has ended. Joining the next round opens ', when(round.join_opens_at), '.'))];
            if (mine.left_out)
                return [leftOut(round)];
            return [datingPool(ctx, mine, round.results_opens_at)];
        case 'results': {
            if (!mine.attending)
                return [section('You are not in this round', h('p', {}, 'Joining the next round opens ', when(round.join_opens_at), '.'))];
            if (mine.left_out)
                return [leftOut(round)];
            const { takes } = ctx.info.rounds;
            // One line: how many numbers you can still take (up to the limit, of those still on offer) and by when. With none to
            // take, when the round ends. Someone who asked and has nothing left to decide is also told to wait.
            const line = ({ open, taken, asked }) => {
                const n = Math.min(takes - taken, open);
                const by = dayText(round.closes_at);
                const ends = `Round ${round.number} ends ${by}`;
                if (n <= 0 && asked) {
                    return [h('p', { class: 'pool-line' }, 'People are deciding if they want to take your phone number'), h('p', { class: 'pool-line' }, ends)];
                }
                const text = n > 0 ? `Take ${n}${taken ? ' more' : ''} phone number${n === 1 ? '' : 's'} before ${by}` : ends;
                return h('p', { class: 'pool-line' }, text);
            };
            return [likesYou(ctx, mine, line)];
        }
        default:
            return [waiting(ctx, round)];
    }
}
export function round(ctx) {
    const { api, info } = ctx;
    const root = h('div', { class: 'stack' }, h('p', { class: 'hint', role: 'status' }, 'Loading…'));
    const load = async () => {
        const errors = errorSlot();
        const got = await run(null, errors, info, async () => {
            const [r, mine] = await Promise.all([api.round(), api.attendance()]);
            return { r, mine };
        });
        if (!got) {
            root.replaceChildren(errors);
            return;
        }
        const { r, mine } = got;
        // (joining, waiting, the dating pool and the results say the number themselves)
        const said = r.phase === 'join' || r.phase === 'waiting' || ((r.phase === 'like' || r.phase === 'results') && mine.attending && !mine.left_out);
        const heading = said ? [] : [h('h2', { class: 'round-number' }, `Round ${r.number}`)];
        root.replaceChildren(...heading, ...phaseContent(ctx, r, mine, () => void load()));
    };
    void load();
    return root;
}
