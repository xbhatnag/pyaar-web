# pyaar-web

The web client for Pyaar. **`pyaar-server` serves it at `/app`**, so installing the server gives a client that works in a
browser, with nothing else to set up.

It is written in **TypeScript with no framework**: the page is built with a small `h()` helper (`ts/dom.ts`) that only ever
makes text nodes and attributes, so other people's profile text can't become markup. It compiles to plain ES modules, which
the Python package ships, so running it needs a browser and nothing more.

```
ts/                  the source (TypeScript)
  api-types.d.ts     the API's types, generated from the server's OpenAPI document
  api.ts             a typed client for the API
  app.ts             routing, what you may see when, and toasts
  views/             account (sign-up, login), profile, phone (on the account page), round (the one page for a round: joining, and the parts below), discover (its dating pool and likes you), results (its numbers taken), settings
src/pyaar_web/       the Python package pyaar-server depends on
  static/            index.html, css/, and js/ (the COMPILED output of ts/, committed)
test/                node:test tests, jsdom, and an end-to-end test against a real server
```

## Working on it

```
npm install
npm run types        # regenerate ts/api-types.d.ts from the server in ../pyaar-server (needs uv)
npm run build        # compile ts/ into src/pyaar_web/static/js
npm run typecheck    # type-check the source and the tests
npm test             # compile the tests and run them
npm run test:e2e     # the real client against a real server (see below)
```

**The compiled files are committed** (so installing the package needs no Node), and **the tests fail if they're stale**:
`npm test` rebuilds the client into a temporary folder and compares it with what's in the package, and regenerates the types
and compares them with `ts/api-types.d.ts`. After changing `ts/`, run `npm run build`; after the API changes, run `npm run
types` and fix the compile errors it shows you: that is what the generated types are for.

TypeScript is pinned to 5.9: `openapi-typescript` needs the JavaScript compiler API that TypeScript 7 removed.

## What the client does

Sign up with a phone number and a birth date (reading the server's terms and policy and agreeing once), confirm the code texted to it,
log in (a code texted to the number, each time: there are no passwords and no email), build a profile (a name, a gender, photos, and a selfie-pose video where the server asks for one), say whom you would like to meet (which genders, and an age range), and then take part in the weekly round. Nobody sees anyone else's age or gender: they only decide whom you are dealt.

- **There is one page for a round**, the **Round** page, titled with the round's number ("Round 54"; the server numbers its rounds). It is the only page for the round's phases, so the bar has nothing else for them. Whatever the phase has for you is on it, with no timeline or caption: join (you join or leave, and says if the round did not take place because nobody could be given anyone, or if you are **left out** of a round that did take place because no pool could be made for you: nothing to look at), then the dating pool, then the likes you were sent with the results under them. Once the round is over, it says when to join again, in relative time (the exact date is in its tooltip), with the last round's results under it until joining next opens.
- **Like**: the dating pool is one grid of photos with no names (nobody's name is known until a number is taken). Opening a photo shows their profile, and a few words to send as a like (up to the server's limit, and the number you have left), or a reject. A like and a reject can both be taken back until the like phase ends (a like is yours to send again), and are final after that. Nobody sees a like yet.
- **Results**: everyone who liked you, with what they said, in the same kind of grid, all at once. Opening a photo has one button, **Take their number**: it is final, uses one of your takes (the server says how many, and the page how many are left), shows their name and number at once, and tells them, with your name. Not taking one tells nobody anything.
- **The results** (under the likes, from the results phase until joining next opens) list the numbers you took, and the names of those who took yours (their names only: they hold your number).

It also shows the phone number (which can't be changed), logs out everywhere, deletes the account (confirmed with a texted code), tells you once when the terms or the policy change (or are announced ahead) with a link to read them, and shows the server's public statistics. Nobody is asked to agree again when they change.

- **Photos** need the `Authorization` header, which an `<img src>` can't send, so each photo is fetched with the token and
  shown from a blob.
- **The selfie-pose video is recorded in the page**, never picked from a file: where a server uses it, the profile page offers
  "Get my pose", opens the camera (video only, no microphone), then asks the server for a pose, which starts the server's
  clock. It shows the pose and a countdown, records the server's number of seconds with `MediaRecorder` (WebM in Chrome and
  Firefox, MP4 in Safari). Then the person **watches it back and either retakes it or sends it**: the server keeps one video
  per account, for good, so only a video they approved is sent, and a retake keeps the same pose. The server's clock (ten
  minutes by default) runs through all of it, and the camera stays open until the video is sent, the time runs out or the person
  leaves the page, when it is released. Other people's videos are the last item in a profile's viewer, with the pose
  under them. The server's content policy allows `media-src 'self' blob:` for this.
- **Nothing needs an undo timer**: a like or a reject in the dating pool can be taken back until the like phase ends, so the
  client sends them at once and offers "Take back". Taking a number has no undo: it asks nothing twice, because it is final and the person is told.
- **There is no page of the likes you sent**: while liking they are marked in the dating pool, and once the results are in, the
  results on the round page name those who took your number. The ones that were not taken look the same, whether ignored or said no to.
- **A profile opens split in two**: the photos on the left, straight on the dimmed page and as tall as the window less a
  margin (one at a time, with arrows and the arrow keys), and on the right a card with everything else, with what you can do
  under it, outside the card: the like and Reject in a dating pool; Take their number for someone who liked you, with what
  they said above the card. On a narrow screen the card sits below the photos.
- **Numbers stay readable until joining next opens**: `GET /contacts` gives the numbers you took and `GET /likes` says which of
  your likes were taken, with the taker's name ("Bee, Cy and Dee took your number!"). Both are there through the results phase
  and the days after it, and gone when joining next opens, so the page says so.
- **The phone number is the login, and is on the account page.** It can't be changed: someone who loses their number loses
  the account, because logging in and deleting both need a code texted to it. It is the number someone who takes your number is given.
- **The wording lives here**, in `ts/wording.ts`: the API carries facts, never sentences. What to warn about before signup, and
  how an error code is put into words, are worked out from the API's data.
- **It is served by the same server as the API**, so there is no cross-origin setup. A strict content policy (its own scripts
  and styles only, no framing) is set by the server for `/app`, which is why there are no inline styles or scripts anywhere.

## Tests

- **Unit tests** for the API client, the wording and the profile form's logic.
- **View tests** in jsdom against a fake server (`test/views.test.ts`, `test/rounds.test.ts`): what's shown and what's sent
  in each phase of a round, including that hostile profile text stays text.
- **End-to-end** (`test/e2e.test.ts`): the real client code, in jsdom, against a real server over HTTP: it logs in, finishes a
  profile, uploads photos, joins a round, likes, is liked, takes a number, reads the results, and sees a suspension notice. A round takes
  days, so the server has to run on a fast clock, and it needs five accounts: it skips by itself without them. `pyaar-server`'s own
  tests (`tests/test_web_e2e.py`) start one that way and run it.

The test config (`tsconfig.test.json`) is looser than the client's: tests poke at the client with partial fixtures, but the
fixtures that stand in for the API's responses are still checked against the generated types.

## Not done yet

It works only when served by `pyaar-server` (same origin): there is no CORS setting yet. There is no translation: the wording
is English. Markdown in the legal documents is shown as written, not rendered.
