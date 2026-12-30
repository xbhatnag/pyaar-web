// The selfie-pose video, on the profile page. The server gives a pose at random and starts a clock; the person records a few
// seconds of themselves holding it, watches it back, and either retakes it (as often as the clock allows: the pose stays the
// same) or sends it. Only a video they've approved is sent, because the server keeps one per account for good. The video is
// recorded in the page, from the camera: there is no way to pick a file, because the point is a recording made now.
import { needMe } from '../ctx.js';
import { h } from '../dom.js';
import { button, errorSlot, notice, section, selfieVideo } from '../ui.js';
import { waitText } from '../wording.js';
// What a browser's recorder can make, best first. Chrome and Firefox make WebM; Safari makes MP4.
const TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
const plural = (seconds) => (seconds === 1 ? 'second' : 'seconds');
function minutes(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
export function selfiePose(ctx) {
    const { api, info } = ctx;
    const rule = info.profile.selfie_pose;
    if (!rule.enabled)
        return null;
    const errors = errorSlot();
    const body = h('div', { class: 'stack' });
    const root = section('Your selfie-pose video', body);
    // What is held while a take is going: the camera, the server's clock (which runs from being given the pose until the video
    // is sent, through every retake), the recorder and its countdown, and the address of the recording being watched.
    let stream = null;
    let ticker = null;
    let countdownTimer = null;
    let recorder = null;
    let reviewURL = null;
    let deadline = 0;
    let left = null; // where the time left is written, on whichever screen has one
    let live = false;
    let sending = false;
    // Let go of the camera and the clock: when this is done, when it fails, and when the person leaves the page.
    const release = () => {
        live = false;
        sending = false;
        if (ticker)
            clearInterval(ticker);
        if (countdownTimer)
            clearInterval(countdownTimer);
        ticker = countdownTimer = null;
        if (recorder && recorder.state !== 'inactive')
            recorder.stop(); // (its 'stop' is ignored once nothing is live)
        recorder = null;
        stream?.getTracks().forEach((track) => track.stop());
        stream = null;
        forgetRecording();
    };
    const forgetRecording = () => {
        if (reviewURL)
            URL.revokeObjectURL(reviewURL);
        reviewURL = null;
    };
    window.addEventListener('hashchange', release, { once: true });
    const supported = () => Boolean(window.navigator.mediaDevices?.getUserMedia) && typeof window.MediaRecorder === 'function';
    const done = () => {
        const mine = needMe(ctx).selfie_pose;
        if (!mine)
            return;
        body.replaceChildren(selfieVideo(api, needMe(ctx).id, mine, 'Your pose'), h('p', { class: 'hint' }, 'It’s saved for good: it can’t be replaced or deleted, and everyone who can see your profile sees it, with the pose you were given.'));
    };
    const intro = () => {
        release();
        if (needMe(ctx).selfie_pose)
            return done();
        body.replaceChildren(notice('This server asks everyone for one: you can’t join a round until you’ve made yours.', 'info'), // (on means required)
        h('p', {}, `You’ll be given a pose at random. Hold it for a ${rule.seconds}-second video of yourself, to show that your profile is really you. `, 'The server doesn’t judge it: everyone who can see your profile sees the video and the pose, and decides for themselves.'), h('p', { class: 'hint' }, `You have ${waitText(rule.timeout_seconds)} from being given the pose to finish. You can watch your recording and retake it as often as the time allows; once you send it, it’s saved for good and can’t be replaced. Your camera is used only for this, and no sound is recorded.`), supported()
            ? button('Get my pose', { class: 'primary', onclick: (event) => void begin(event.target) })
            : notice('This browser can’t record video for this page. Use a current browser, on a secure (https) page, and allow the camera.', 'warn'), errors);
    };
    const begin = async (start) => {
        errors.show(null);
        start.disabled = true;
        // The camera first: the clock starts when the pose is given, and a permission prompt shouldn't spend the time.
        try {
            stream = await window.navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
        }
        catch {
            start.disabled = false;
            return errors.show(new Error('We couldn’t use your camera. Allow it for this page, then try again.'));
        }
        let given;
        try {
            given = await api.selfieChallenge();
        }
        catch (error) {
            release();
            intro();
            return errors.show(error, info);
        }
        live = true;
        deadline = Date.now() + rule.timeout_seconds * 1000;
        ticker = setInterval(tick, 250);
        return ready(given.pose, rule.seconds);
    };
    // The one clock for the whole take. When it runs out the take is over, wherever the person is in it.
    const tick = () => {
        const remaining = deadline - Date.now();
        if (left)
            left.textContent = remaining > 0 ? `Time left to finish: ${minutes(remaining)}` : 'Time ran out.';
        if (!root.isConnected)
            return release();
        if (remaining <= 0 && !sending) {
            release();
            timedOut();
        }
        return undefined;
    };
    const timedOut = () => {
        body.replaceChildren(notice('Time ran out before a video was sent. Start again to be given a new pose.', 'warn'), button('Start again', { class: 'primary', onclick: intro }));
    };
    // The camera, and a button to record. Also where a retake comes back to: the pose and the clock are the same.
    const ready = (pose, seconds, retake = false) => {
        const preview = h('video', { class: 'selfie-video preview', autoplay: true, playsinline: true, 'aria-label': 'Your camera' });
        preview.muted = true; // (autoplay needs it; there is no sound anyway)
        preview.srcObject = stream;
        left = h('p', { class: 'hint', role: 'timer' });
        body.replaceChildren(h('p', { class: 'pose' }, pose), h('p', { class: 'hint' }, `Get in position, then press Record and hold this pose for the whole ${seconds} ${plural(seconds)}.${retake ? ' You can watch it before you send it.' : ''}`), preview, left, button(`Record ${seconds} ${plural(seconds)}`, { class: 'primary', onclick: () => recording(pose, seconds, preview) }), errors);
        tick();
    };
    const recording = (pose, seconds, preview) => {
        if (!stream)
            return;
        errors.show(null);
        const type = TYPES.find((t) => window.MediaRecorder.isTypeSupported?.(t));
        const active = new window.MediaRecorder(stream, type ? { mimeType: type } : undefined);
        recorder = active;
        const chunks = [];
        active.addEventListener('dataavailable', (event) => {
            if (event.data && event.data.size)
                chunks.push(event.data);
        });
        active.addEventListener('stop', () => {
            if (countdownTimer)
                clearInterval(countdownTimer);
            countdownTimer = null;
            recorder = null;
            if (live)
                review(pose, seconds, new Blob(chunks, { type: active.mimeType || type || 'video/webm' }));
        });
        const countdown = h('p', { class: 'countdown', role: 'timer', 'aria-live': 'off' }, String(seconds));
        left = null;
        body.replaceChildren(h('p', { class: 'pose' }, pose), preview, countdown, h('p', { class: 'hint' }, 'Recording: hold the pose.'));
        const stopAt = Date.now() + seconds * 1000;
        countdownTimer = setInterval(() => {
            countdown.textContent = String(Math.max(0, Math.ceil((stopAt - Date.now()) / 1000)));
        }, 200);
        active.start();
        setTimeout(() => {
            if (active.state !== 'inactive')
                active.stop();
        }, seconds * 1000);
    };
    // Watch what was recorded. Nothing has been sent: Retake throws it away and goes back to the camera, with the same pose.
    const review = (pose, seconds, video) => {
        forgetRecording();
        reviewURL = URL.createObjectURL(video);
        const player = h('video', { class: 'selfie-video review', src: reviewURL, controls: true, autoplay: true, loop: true, playsinline: true, 'aria-label': 'Your recording' });
        player.muted = true;
        left = h('p', { class: 'hint', role: 'timer' });
        body.replaceChildren(h('p', { class: 'pose' }, pose), player, h('p', { class: 'hint' }, 'This is what will be sent. Happy with it? Once it’s sent it’s saved for good. If not, retake it: you keep the same pose.'), left, h('div', { class: 'row wrap' }, button('Send this video', { class: 'primary', onclick: () => void send(pose, seconds, video) }), button('Retake', { onclick: () => ready(pose, seconds, true) })), errors);
        tick();
    };
    const send = async (pose, seconds, video) => {
        sending = true; // the clock is the server's to judge now, not ours
        errors.show(null);
        body.replaceChildren(h('p', { class: 'hint', role: 'status' }, 'Sending…'));
        const extension = video.type.includes('mp4') ? 'mp4' : 'webm';
        try {
            await api.uploadSelfiePose(video, `selfie.${extension}`);
        }
        catch (error) {
            sending = false;
            if (error.detail === 'pose_expired') {
                release();
                return timedOut();
            }
            review(pose, seconds, video); // the recording is still here: send it again, or retake
            return errors.show(error, info);
        }
        release();
        await ctx.refresh();
        ctx.toast('Selfie-pose video saved.');
        return done();
    };
    intro();
    return root;
}
