# 語学ランダム出題（gogaku-drill）

語学テキストの写真から文を取り込み、**日本語訳を見て原文を紙に書く**練習をするスマートフォン向けアプリ（PWA）です。
対応言語は英語・ドイツ語。バックエンドを持たない静的サイトで、データは各端末の中（IndexedDB）にだけ保存されます。

- **画像読み取り**: Claude API で写真から文を抽出し、空欄補充・選択・並び替え・和文訳問題を完全な文にして、手書きの解答を検証します
- **ランダム出題**: 直近の理解度に応じた重み付き抽選（書けなかった 5／一部間違えた 3／書けた 1／未出題 5）
- **文章一覧**: 絞り込み・検索・編集・「要確認」の解除・削除・理解度の推移
- **設定**: APIキー・モデル名・JSON への書き出し／復元

出題と一覧はオフラインで使えます（Service Worker）。通信するのは画像読み取りと接続テストだけです。

---

## 1. ローカルで起動する

Node.js 20 以上（推奨 22）が必要です。

```bash
npm install
```

```bash
npm run dev
```

表示された `http://localhost:5173/` をブラウザで開きます。開発サーバーでは Service Worker は動きません。オフライン動作まで確かめるときは、ビルドしてプレビューします。

```bash
npm run build
```

```bash
npm run preview
```

### スマートフォンで開発中の画面を見る

カメラ・ホーム画面への追加・Service Worker は **HTTPS**（または localhost）でしか動きません。同じ Wi-Fi のスマートフォンから `http://192.168.x.x:5173` で開くと画面の確認はできますが、PWA としての動作確認は下の「公開」をしてから行ってください。

### テスト

```bash
npm test
```

- `tests/picker.test.ts` … 出題の抽選（重み、同じ文を連続で出さない、「要確認」の除外、0件、セッション内の再評価の上書き、多数回抽選での出現比率）
- `tests/backup.test.ts` … 書き出し・復元（APIキーを含まない、往復で元どおり、置き換え、追加で重複スキップ、不正なファイルでは既存データを変更しない）
- `tests/normalize.test.ts` … 重複判定（前後の空白・連続スペース・末尾ピリオドを無視、大文字小文字は区別）
- `tests/claude.test.ts` … AIの応答（JSON）の読み取り

---

## 2. 静的サイトとして公開する

`npm run build` で `dist/` に静的ファイルができます。相対パスで出力しているので、ドメイン直下でもサブパス（`https://ユーザー名.github.io/リポジトリ名/`）でもそのまま動きます。

### GitHub Pages（GitHub Actions で自動公開）

1. このフォルダを GitHub のリポジトリに push します（ブランチ名 `main`）。
2. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にします。
3. `main` に push するたびに `.github/workflows/deploy.yml` がテスト・ビルドして公開します。Actions タブから手動実行もできます。
4. 公開 URL は `https://ユーザー名.github.io/リポジトリ名/` です。

### Cloudflare Pages

1. Cloudflare ダッシュボード → **Workers & Pages → Create → Pages → Connect to Git** でリポジトリを選びます。
2. Build command に `npm run build`、Build output directory に `dist` を指定します。
3. 保存すると `https://プロジェクト名.pages.dev/` で公開されます。

（Git を使わない場合は、`dist/` フォルダをそのままアップロードする「Direct Upload」でも公開できます。）

### 更新したとき

新しい版を公開すると、アプリを開いたときに「新しいバージョンがあります」と表示されます。「更新する」を押すと切り替わります。データは消えません。

---

## 3. スマートフォンのホーム画面に追加する

### iPhone・iPad（Safari）

1. Safari で公開 URL を開きます。
2. 画面下の共有ボタン（□に↑）→ **ホーム画面に追加** → **追加**。
3. **以後はホーム画面のアイコンから起動してください。**

> iPhone では、Safari で開いたときとホーム画面から開いたときで、保存データが別々になる場合があります。Safari で登録した文がホーム画面版に出てこない、ということが起こりうるため、最初からホーム画面版だけを使ってください。Safari で開くとアプリ内にもこの案内が出ます。
> 既に Safari 側にデータがある場合は、Safari 側の「設定 → JSONに書き出す」で保存し、ホーム画面版の「設定 → 復元する」で読み込めば移せます。

### Android（Chrome）

1. Chrome で公開 URL を開きます。
2. 右上の︙メニュー → **ホーム画面に追加**（または「アプリをインストール」）。
3. ホーム画面のアイコンから起動します。

ホーム画面版は起動時にデータの永続保存（`navigator.storage.persist()`）を要求します。状態は「設定 → データの保存」で確認できます。それでも端末の故障や削除に備えて、ときどき「JSONに書き出す」でバックアップを取ってください。

---

## 4. Claude API キーを設定する

1. [Claude Console](https://platform.claude.com/) にログインし、**API Keys** でキーを作成します（`sk-ant-` で始まる文字列）。利用料金は API の従量課金です。
2. アプリの **設定 → Claude API → APIキー** に貼り付けて **保存** を押します。
3. **接続テスト** を押し、「接続できました」と出れば完了です。

- キーはその端末のブラウザ内（IndexedDB）にだけ保存され、画像読み取りのときにブラウザから `api.anthropic.com` へ直接送られます（`anthropic-dangerous-direct-browser-access` ヘッダーを付けて通信します）。コードには埋め込んでいません。書き出しファイルにも含まれません。
- 端末にキーが残るため、このアプリ専用のキーを作り、Console で利用上限（spend limit）を設定しておくと安心です。端末を手放すときは「APIキーを削除」を押すか、Console でキーを無効にしてください。
- **モデル名** の初期値は `claude-sonnet-5-5` です。任意のモデル名に変更できます（例: より精度を求めるなら `claude-opus-5-5`）。変更後は接続テストで確認してください。

### 料金の目安

画像1枚ごとに1回 API を呼び出します。文法解説ページを添付すると毎回一緒に送りますが、プロンプトキャッシュを使うので2枚目以降の解説ページ分は安くなります。

---

## 5. 使い方

1. **画像読み取り**: 言語を選び、単元名を入力（登録済みの単元から選ぶこともできます）。読み取るページを「カメラで撮影」または「画像を選択」で追加し（複数可）、必要なら文法解説ページも添付して「読み取りを開始」。
   - 画像はブラウザで長辺 2000px の JPEG に圧縮してから送ります。1枚ずつ処理し、進捗を表示します。キャンセルもできます。
   - 失敗した画像は理由が表示され、選び直さずに「再試行」できます。
2. **確認・保存**: 原文・日本語訳・解説・別解・単元名・「要確認」を編集し、不要な文は 🗑 で削除して保存します。
   - 黄色「AI補完」= AIが語句を補った文、赤「手書き訂正」= 手書きの解答を訂正した文、橙「要確認」= 読み取りや判断が不確かな文。
   - 登録済みの文や、読み取り結果内で重複する文は「重複（保存しません）」と表示され、保存されません。
3. **ランダム出題**: 言語と単元（複数可）を選んで開始。日本語を見て紙に書き、「解答・解説を確認する」で答え合わせ。解答を見た文から離れるとき（次へ・前へ・ホーム）に「書けた／一部間違えた／書けなかった／記録しない」を尋ねます。
4. **文章一覧**: 言語・単元・要確認・直近の理解度（未出題を含む）で絞り込み、キーワード検索。タップで編集・削除（確認あり）・理解度の推移の表示。「要確認」の文は解除するまで出題されません。

---

## 6. 設計

### 使用技術

| 用途 | 技術 |
| --- | --- |
| 言語・ビルド | TypeScript、Vite（フレームワークなし） |
| Claude API | 公式 SDK `@anthropic-ai/sdk`（ブラウザから直接、ストリーミング、構造化出力 JSON スキーマ、AbortController でキャンセル） |
| 保存 | IndexedDB（`idb`） |
| オフライン | Service Worker（`vite-plugin-pwa` / Workbox でアプリ本体をプリキャッシュ） |
| テスト | Vitest、fake-indexeddb |

### 画面構成（ハッシュルーティング）

| URL | 画面 |
| --- | --- |
| `#/` | ホーム（4つの導線・言語別の登録件数・iPhone 向け案内） |
| `#/scan` | 画像読み取り（①画像を選ぶ → ②読み取り → ③確認・保存） |
| `#/quiz` | 出題の設定（言語・単元） |
| `#/quiz/run` | 出題（ホームに戻る・解答確認・前の文・次の文、理解度のポップアップ） |
| `#/list` | 文章一覧（絞り込み・検索・編集シート） |
| `#/settings` | 設定（APIキー・接続テスト・モデル名・書き出し／復元・永続化） |

### データ構造（IndexedDB `gogaku-drill`）

`sentences` ストア（キー: `id`、インデックス: `lang`）

```ts
interface Sentence {
  id: string;
  lang: string;          // 'en' | 'de'（languages.ts の code）
  unit: string;          // 単元名
  original: string;      // 原文
  japanese: string;      // 日本語訳
  explanation: string;   // 解説
  alternatives: string[];// 別解
  needsReview: boolean;  // 「要確認」フラグ（true の間は出題しない）
  reviewNote?: string;   // 「要確認」の理由（任意）
  createdAt: string;     // 登録日時（ISO 8601）
  updatedAt?: string;    // 最終更新日時
  history: {             // 理解度の履歴
    at: string;          // 日時
    rating: 'good' | 'partial' | 'bad';
    sessionId?: string;  // 出題セッション
    slot?: number;       // セッション内の出題位置（同じ位置の再評価は上書き）
  }[];
}
```

`settings` ストア: `apiKey`、`model`、`lastQuiz`（前回選んだ言語・単元）。

書き出しファイルは `{ format: "gogaku-drill-backup", version: 1, exportedAt, sentences: [...] }` で、`settings`（APIキーなど）は含みません。

### 重複判定

同じ言語で、前後の空白・連続スペース・末尾のピリオドの有無を無視して原文が一致すれば重複とみなします。大文字・小文字は区別します（ドイツ語の Sie / sie）。読み取り結果の保存、一覧での編集、「追加」での復元で使います。

### 言語を追加するには

`src/languages.ts` の `LANGUAGES` に1件追加します（`code`、表示名、AIへの指示で使う言語名、その言語固有の注意点）。画面・抽出の指示・復元時の検証は、この定義から自動的に対応します。

### 主なファイル

```
src/
  main.ts          ルーター・Service Worker 登録・永続化要求
  languages.ts     対応言語の定義
  types.ts         データ型
  db.ts            IndexedDB
  picker.ts        重み付き抽選・評価の上書き
  backup.ts        書き出し・検証・復元
  normalize.ts     重複判定の正規化
  image.ts         画像の JPEG 圧縮
  claude.ts        Claude API（指示文・JSON スキーマ・エラー表示）
  storage.ts       永続化・iOS 判定
  ui.ts            DOM・モーダル・トーストのヘルパー
  views/           各画面（home / scan / quiz / list / settings）
tests/             Vitest のテスト
```
