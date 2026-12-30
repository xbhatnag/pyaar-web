// Telling whoever runs the server something.
import { h } from '../dom.js';
import { errorSlot, run } from '../ui.js';
export function feedback(ctx) {
    const { api, info } = ctx;
    const errors = errorSlot();
    const text = h('textarea', { rows: 8, maxlength: 500, 'aria-label': 'Feedback' });
    const send = h('button', { type: 'submit', class: 'primary' }, 'Send feedback');
    const form = h('form', { class: 'feedback', novalidate: true }, text, send, errors);
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!text.value.trim())
            return text.focus();
        const sent = await run(send, errors, info, () => api.sendFeedback(text.value.trim()));
        if (sent === undefined)
            return; // (what was written stays, to try again)
        text.value = '';
        ctx.toast('Feedback sent.');
    });
    return form;
}
