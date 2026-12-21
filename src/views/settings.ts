import { BackupFormatError, backupFileName, exportJson, importBackup, parseBackup, type ImportMode } from '../backup';
import { describeError, testConnection } from '../claude';
import { DEFAULT_MODEL, deleteSetting, getAllSentences, getApiKey, getModel, setSetting } from '../db';
import { isPersisted, requestPersistence } from '../storage';
import { alertDialog, confirmDialog, h, header, toast } from '../ui';

export async function render(root: HTMLElement): Promise<void> {
  const page = h('div', { class: 'page' });
  page.appendChild(header('設定'));

  // ---- APIキー ----
  const apiKey = await getApiKey();
  const keyInput = h('input', {
    type: 'password',
    id: 'api-key',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'sk-ant-...',
    value: apiKey,
  });
  const showKey = h('button', {
    class: 'btn small plain',
    type: 'button',
    onclick: () => {
      keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
      showKey.textContent = keyInput.type === 'password' ? '表示' : '隠す';
    },
  }, '表示');
  const testResult = h('p', { class: 'test-result', 'aria-live': 'polite' });
  const testBtn = h('button', {
    class: 'btn',
    type: 'button',
    onclick: async () => {
      const key = keyInput.value.trim();
      if (!key) {
        testResult.className = 'test-result error';
        testResult.textContent = 'APIキーを入力してください。';
        return;
      }
      testBtn.disabled = true;
      testResult.className = 'test-result';
      testResult.textContent = '接続を確認しています…';
      try {
        const model = modelInput.value.trim() || DEFAULT_MODEL;
        const served = await testConnection(key, model);
        testResult.className = 'test-result ok';
        testResult.textContent = `接続できました（モデル: ${served}）。`;
      } catch (e) {
        testResult.className = 'test-result error';
        testResult.textContent = `接続できませんでした: ${describeError(e)}`;
      } finally {
        testBtn.disabled = false;
      }
    },
  }, '接続テスト');

  // ---- モデル ----
  const modelInput = h('input', {
    type: 'text',
    id: 'model',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    value: await getModel(),
    placeholder: DEFAULT_MODEL,
  });

  const saveBtn = h('button', {
    class: 'btn primary',
    type: 'button',
    onclick: async () => {
      const key = keyInput.value.trim();
      if (key) await setSetting('apiKey', key);
      else await deleteSetting('apiKey');
      const model = modelInput.value.trim();
      await setSetting('model', model || DEFAULT_MODEL);
      modelInput.value = model || DEFAULT_MODEL;
      toast('保存しました');
    },
  }, '保存');

  page.appendChild(
    h(
      'section',
      { class: 'card' },
      h('h2', null, 'Claude API'),
      h('label', { for: 'api-key' }, 'APIキー'),
      h('div', { class: 'input-row' }, keyInput, showKey),
      h('p', { class: 'help' }, 'APIキーはこの端末の中だけに保存され、画像読み取りのときに Claude API（api.anthropic.com）へ直接送られます。書き出しファイルには含まれません。'),
      h('label', { for: 'model' }, 'モデル名'),
      h('div', { class: 'input-row' }, modelInput, h('button', { class: 'btn small plain', type: 'button', onclick: () => (modelInput.value = DEFAULT_MODEL) }, '初期値')),
      h('p', { class: 'help' }, `初期値は ${DEFAULT_MODEL} です。任意のモデル名に変更できます。`),
      h('div', { class: 'actions' }, saveBtn, testBtn),
      testResult,
      h('button', {
        class: 'btn danger small',
        type: 'button',
        onclick: async () => {
          if (!(await confirmDialog('APIキーを削除', 'この端末に保存したAPIキーを削除します。よろしいですか？', '削除する', true))) return;
          await deleteSetting('apiKey');
          keyInput.value = '';
          toast('APIキーを削除しました');
        },
      }, 'APIキーを削除'),
    ),
  );

  // ---- 書き出し ----
  const exportBtn = h('button', {
    class: 'btn primary',
    type: 'button',
    onclick: async () => {
      const json = await exportJson();
      const count = (JSON.parse(json).sentences as unknown[]).length;
      const name = backupFileName();
      const file = new File([json], name, { type: 'application/json' });
      // iPhone のホーム画面版などでは共有シートから「ファイルに保存」できるようにする
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && /iPhone|iPad|Android/.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title: name });
          return;
        } catch (e) {
          if ((e as DOMException).name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(file);
      const a = h('a', { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast(`${count}件を書き出しました`);
    },
  }, 'JSONに書き出す');

  // ---- 復元 ----
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', id: 'import-file' });
  const modeMerge = h('input', { type: 'radio', name: 'import-mode', value: 'merge', checked: true, id: 'mode-merge' });
  const modeReplace = h('input', { type: 'radio', name: 'import-mode', value: 'replace', id: 'mode-replace' });
  const importBtn = h('button', {
    class: 'btn',
    type: 'button',
    onclick: async () => {
      const file = fileInput.files?.[0];
      if (!file) {
        await alertDialog('ファイルを選択してください', '復元するJSONファイルを選んでください。');
        return;
      }
      const mode: ImportMode = modeReplace.checked ? 'replace' : 'merge';
      const text = await file.text();
      let fileCount: number;
      try {
        fileCount = parseBackup(text).sentences.length;
      } catch (e) {
        await alertDialog('読み込めません', `${e instanceof BackupFormatError ? e.message : describeError(e)}\n既存のデータは変更していません。`);
        return;
      }
      if (mode === 'replace') {
        const existing = (await getAllSentences()).length;
        const ok = await confirmDialog(
          '置き換えて復元',
          h('div', null,
            h('p', null, `この端末の学習データ ${existing}件（理解度の履歴を含む）を全て削除し、ファイルの ${fileCount}件 に置き換えます。`),
            h('p', null, h('strong', null, '削除したデータは元に戻せません。'), '必要なら先に書き出してください。'),
          ),
          '削除して置き換える',
          true,
        );
        if (!ok) return;
      }
      try {
        const r = await importBackup(text, mode);
        await alertDialog(
          '復元しました',
          mode === 'replace'
            ? `${r.removed}件を削除し、${r.added}件を復元しました。${r.skipped ? `（ファイル内の重複 ${r.skipped}件はスキップ）` : ''}`
            : `${r.added}件を追加しました。重複 ${r.skipped}件はスキップしました。`,
        );
        fileInput.value = '';
      } catch (e) {
        await alertDialog('復元できませんでした', `${e instanceof BackupFormatError ? e.message : describeError(e)}\n既存のデータは変更していません。`);
      }
    },
  }, '復元する');

  page.appendChild(
    h(
      'section',
      { class: 'card' },
      h('h2', null, 'データの書き出し・復元'),
      h('p', { class: 'help' }, '学習データ（文章と理解度の履歴）をJSONファイルに書き出します。機種変更やバックアップに使えます。'),
      h('div', { class: 'actions' }, exportBtn),
      h('hr'),
      h('label', { for: 'import-file' }, '復元するファイル'),
      fileInput,
      h('fieldset', { class: 'radio-group' },
        h('legend', null, '復元の方法'),
        h('label', { class: 'radio' }, modeMerge, h('span', null, h('strong', null, '追加'), '（同じ言語・同じ原文はスキップ）')),
        h('label', { class: 'radio' }, modeReplace, h('span', null, h('strong', null, '置き換え'), '（既存の学習データを全て削除）')),
      ),
      h('div', { class: 'actions' }, importBtn),
    ),
  );

  // ---- 保存領域 ----
  const persistText = h('p', { class: 'help' });
  const updatePersist = async () => {
    const p = await isPersisted();
    persistText.textContent =
      p === true
        ? '永続保存: 許可されています（ブラウザが自動でデータを消すことはありません）。'
        : p === false
          ? '永続保存: 許可されていません。空き容量が少ないとデータが消える可能性があります。ホーム画面に追加して使い、定期的に書き出してください。'
          : '永続保存: このブラウザでは確認できません。';
  };
  await updatePersist();
  page.appendChild(
    h(
      'section',
      { class: 'card' },
      h('h2', null, 'データの保存'),
      persistText,
      h('button', { class: 'btn small', type: 'button', onclick: async () => { await requestPersistence(); await updatePersist(); } }, '永続保存を要求する'),
      h('p', { class: 'help' }, 'データはこの端末のブラウザ内（IndexedDB）にだけ保存されます。アカウントや端末間の同期はありません。iPhone では Safari とホーム画面版でデータが別になる場合があるため、ホーム画面に追加したアイコンから使ってください。'),
    ),
  );

  root.appendChild(page);
}
