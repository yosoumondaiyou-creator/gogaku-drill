type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, unknown> & { class?: string; style?: string };

/** 小さなDOM生成ヘルパー。文字列は textContent として入るのでHTMLとして解釈されない */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'class') {
        el.className = String(v);
      } else if (k === 'value' && ('value' in el)) {
        (el as HTMLInputElement).value = String(v);
      } else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'multiple' || k === 'required') {
        (el as unknown as Record<string, boolean>)[k] = Boolean(v);
      } else if (v === true) {
        el.setAttribute(k, '');
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** 画面上部のヘッダー（戻るリンク付き） */
export function header(title: string, back: { href: string; label: string } | null = { href: '#/', label: 'ホーム' }): HTMLElement {
  return h(
    'header',
    { class: 'topbar' },
    back ? h('a', { class: 'back', href: back.href }, '‹ ', back.label) : h('span', { class: 'back' }),
    h('h1', null, title),
    h('span', { class: 'back' }),
  );
}

// ---- トースト ----

let toastTimer: number | undefined;
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), 3200);
}

// ---- モーダル ----

export interface ModalButton<T> {
  label: string;
  value: T;
  kind?: 'primary' | 'danger' | 'plain' | 'good' | 'partial' | 'bad';
}

/**
 * ボタンを選ぶモーダル。背景や × で閉じた場合は dismissValue を返す。
 */
export function choose<T>(opts: {
  title: string;
  body?: Child;
  buttons: ModalButton<T>[];
  dismissValue: T;
  vertical?: boolean;
}): Promise<T> {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement as HTMLElement | null;
    const close = (v: T) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(opts.dismissValue);
    };
    const dialog = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title },
      h('div', { class: 'modal-head' },
        h('h2', null, opts.title),
        h('button', { class: 'icon-btn', 'aria-label': '閉じる', onclick: () => close(opts.dismissValue) }, '×'),
      ),
      opts.body ? h('div', { class: 'modal-body' }, opts.body) : null,
      h(
        'div',
        { class: `modal-actions ${opts.vertical ? 'vertical' : ''}` },
        opts.buttons.map((b) => h('button', { class: `btn ${b.kind ?? 'plain'}`, onclick: () => close(b.value) }, b.label)),
      ),
    );
    const overlay = h('div', { class: 'overlay', onclick: (e: Event) => e.target === overlay && close(opts.dismissValue) }, dialog);
    document.body.appendChild(overlay);
    document.addEventListener('keydown', onKey);
    (dialog.querySelector('.modal-actions .btn') as HTMLElement | null)?.focus();
  });
}

export function confirmDialog(title: string, body: Child, okLabel = 'OK', danger = false): Promise<boolean> {
  return choose<boolean>({
    title,
    body,
    dismissValue: false,
    buttons: [
      { label: 'キャンセル', value: false, kind: 'plain' },
      { label: okLabel, value: true, kind: danger ? 'danger' : 'primary' },
    ],
  });
}

export function alertDialog(title: string, body: Child): Promise<void> {
  return choose<void>({ title, body, dismissValue: undefined, buttons: [{ label: 'OK', value: undefined, kind: 'primary' }] });
}

/** 任意の内容を表示するシート。返り値の close() で閉じる */
export function sheet(title: string, content: Node, onClose?: () => void): { close: () => void; root: HTMLElement } {
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  const dialog = h(
    'div',
    { class: 'modal sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'modal-head' }, h('h2', null, title), h('button', { class: 'icon-btn', 'aria-label': '閉じる', onclick: close }, '×')),
    h('div', { class: 'modal-body' }, content),
  );
  const overlay = h('div', { class: 'overlay', onclick: (e: Event) => e.target === overlay && close() }, dialog);
  document.body.appendChild(overlay);
  document.addEventListener('keydown', onKey);
  return { close, root: dialog };
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** 改行区切りのテキストを配列にする（空行は除く） */
export function linesToList(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

/** テキストエリアを内容に合わせて伸ばす */
export function autoGrow(el: HTMLTextAreaElement): HTMLTextAreaElement {
  const fit = () => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  };
  el.addEventListener('input', fit);
  requestAnimationFrame(fit);
  return el;
}

/** プログラムから画面を移動する（同じ画面なら再描画する） */
export function navigate(hash: string): void {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}
