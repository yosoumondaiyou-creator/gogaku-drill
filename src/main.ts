import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { clear, h } from './ui';
import { requestPersistence } from './storage';
import * as home from './views/home';
import * as quiz from './views/quiz';
import * as list from './views/list';

export interface View {
  render(root: HTMLElement, path: string[]): void | Promise<void>;
  /** 画面から離れてよいか（false なら移動を取り消す） */
  beforeLeave?(): Promise<boolean>;
  /** 画面から離れるときの後始末 */
  leave?(): void;
}

// Claude API の SDK を使う画面は、必要になったときに読み込む（起動を軽くするため）
const routes: Record<string, View | (() => Promise<View>)> = {
  '': home,
  scan: () => import('./views/scan'),
  quiz,
  list,
  settings: () => import('./views/settings'),
};

async function resolveView(name: string): Promise<View> {
  const r = routes[name] ?? home;
  return typeof r === 'function' ? r() : r;
}

const root = document.getElementById('app')!;
let current: { view: View; hash: string } | null = null;
let ignoreNextHashChange = false;
let renderToken = 0;

function parseHash(hash: string): string[] {
  return hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
}

async function route(): Promise<void> {
  if (ignoreNextHashChange) {
    ignoreNextHashChange = false;
    return;
  }
  const hash = location.hash || '#/';
  if (current && current.hash !== hash && current.view.beforeLeave) {
    const prevHash = current.hash;
    const ok = await current.view.beforeLeave();
    if (!ok) {
      if (location.hash !== prevHash) {
        ignoreNextHashChange = true;
        location.hash = prevHash;
      }
      return;
    }
    // 確認中に別の移動が起きていたら、そちらに任せる
    if ((location.hash || '#/') !== hash) return;
  }
  const path = parseHash(hash);
  const view = await resolveView(path[0] ?? '');
  if (current && current.view !== view) current.view.leave?.();
  current = { view, hash };
  const token = ++renderToken;
  clear(root);
  window.scrollTo(0, 0);
  try {
    await view.render(root, path.slice(1));
  } catch (e) {
    if (token !== renderToken) return;
    console.error(e);
    clear(root);
    root.appendChild(
      h('div', { class: 'page' }, h('p', { class: 'error-box' }, '画面の表示中にエラーが発生しました: ', String(e)), h('a', { class: 'btn', href: '#/' }, 'ホームへ')),
    );
  }
}

window.addEventListener('hashchange', () => void route());
void route();
void requestPersistence();

// Service Worker（オフライン対応）。新しい版があれば知らせる
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const updateSW = registerSW({
    onNeedRefresh() {
      const bar = h(
        'div',
        { class: 'update-bar' },
        h('span', null, '新しいバージョンがあります。'),
        h('button', { class: 'btn small primary', onclick: () => void updateSW(true) }, '更新する'),
        h('button', { class: 'btn small plain', onclick: () => bar.remove() }, 'あとで'),
      );
      document.body.appendChild(bar);
    },
  });
}
