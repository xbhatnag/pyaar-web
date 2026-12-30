// What every view is handed: the API, the server's declaration, who is logged in, and the few things a view may ask the
// app to do.
// The signed-in person. The router only renders these views for someone who is, so a null here is a bug.
export function needMe(ctx) {
    if (!ctx.me)
        throw new Error('this page needs a signed-in person');
    return ctx.me;
}
