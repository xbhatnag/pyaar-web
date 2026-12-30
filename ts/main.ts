import { Api } from './api.js';
import { createApp } from './app.js';

const need = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html has no #${id}`);
  return el;
};

const app = createApp({
  api: new Api({ base: '' }), // the same server that served this page
  root: need('app'),
  nav: need('nav'),
  toasts: need('toasts'),
});
void app.start();
