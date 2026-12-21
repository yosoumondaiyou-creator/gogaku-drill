import { countByLanguage } from '../db';
import { LANGUAGES } from '../languages';
import { isIOS, isPersisted, isStandalone } from '../storage';
import { h } from '../ui';

export async function render(root: HTMLElement): Promise<void> {
  const counts = await countByLanguage();
  const page = h('div', { class: 'page home' });

  page.appendChild(h('header', { class: 'home-head' }, h('h1', null, '語学ランダム出題'), h('p', { class: 'muted' }, '日本語を見て、原文を紙に書く練習')));

  if (isIOS() && !isStandalone()) {
    page.appendChild(
      h(
        'div',
        { class: 'notice' },
        h('strong', null, 'ホーム画面に追加してから使ってください'),
        h(
          'p',
          null,
          'iPhone・iPad では、Safari で開いた場合とホーム画面から開いた場合でデータが別々に保存されることがあります。',
          '下の共有ボタン（□↑）→「ホーム画面に追加」を選び、追加したアイコンから起動してください。',
        ),
      ),
    );
  }

  const persisted = await isPersisted();
  if (persisted === false && isStandalone()) {
    page.appendChild(
      h('p', { class: 'notice subtle' }, 'データの永続保存が許可されていません。端末の空き容量が少ないと消える可能性があるため、設定画面から定期的に書き出しておくと安心です。'),
    );
  }

  page.appendChild(
    h(
      'section',
      { class: 'counts card' },
      h('h2', null, '登録件数'),
      h(
        'div',
        { class: 'count-row' },
        LANGUAGES.map((l) => h('div', { class: 'count' }, h('span', { class: 'count-num' }, String(counts[l.code] ?? 0)), h('span', { class: 'count-label' }, l.name))),
      ),
    ),
  );

  const nav = (href: string, icon: string, label: string, sub: string, primary = false) =>
    h('a', { class: `nav-btn ${primary ? 'primary' : ''}`, href }, h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, icon), h('span', { class: 'nav-text' }, h('span', { class: 'nav-label' }, label), h('span', { class: 'nav-sub' }, sub)));

  page.appendChild(
    h(
      'nav',
      { class: 'home-nav' },
      nav('#/quiz', '✎', 'ランダム出題', '日本語を見て書く練習', true),
      nav('#/scan', '📷', '画像読み取り', 'テキストの写真から文を登録'),
      nav('#/list', '☰', '文章一覧', '検索・編集・理解度の推移'),
      nav('#/settings', '⚙', '設定', 'APIキー・書き出し・復元'),
    ),
  );

  root.appendChild(page);
}
