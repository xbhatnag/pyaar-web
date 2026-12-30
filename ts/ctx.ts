// What every view is handed: the API, the server's declaration, who is logged in, and the few things a view may ask the
// app to do.

import type { Api } from './api.js';
import type { Child } from './dom.js';
import type { Legal } from './legal.js';
import type { Info, Me } from './types.js';

export interface Ctx {
  readonly api: Api;
  readonly info: Info;
  // The terms of service and privacy policy in effect now (null where the server has none). They are not in `info`: they
  // have their own endpoints.
  readonly legal: Legal;
  me: Me | null;
  toast(message: string, options?: { seconds?: number }): HTMLElement;
  refresh(): Promise<void>;
  show(node: Child): void;
  go(path: string): void;
}

// The signed-in person. The router only renders these views for someone who is, so a null here is a bug.
export function needMe(ctx: Ctx): Me {
  if (!ctx.me) throw new Error('this page needs a signed-in person');
  return ctx.me;
}
