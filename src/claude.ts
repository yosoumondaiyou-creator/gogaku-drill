import Anthropic from '@anthropic-ai/sdk';
import type { LanguageDef } from './languages';
import { tidyText } from './normalize';

export type ExerciseType = 'example' | 'fill_in_blank' | 'choice' | 'reorder' | 'translation' | 'dialogue' | 'other';
export type HandwritingStatus = 'none' | 'correct' | 'corrected';

export interface ExtractedSentence {
  original: string;
  japanese: string;
  japaneseSource: 'textbook' | 'generated';
  explanation: string;
  alternatives: string[];
  exerciseType: ExerciseType;
  aiCompleted: boolean;
  completionNote: string;
  handwriting: HandwritingStatus;
  correctionNote: string;
  needsReview: boolean;
  reviewReason: string;
}

export interface ExtractionResult {
  sentences: ExtractedSentence[];
  pageNote: string;
  model: string;
}

export const EXERCISE_LABELS: Record<ExerciseType, string> = {
  example: '例文',
  fill_in_blank: '空欄補充',
  choice: '選択問題',
  reorder: '並び替え',
  translation: '和文訳問題',
  dialogue: '会話文',
  other: 'その他',
};

/** AI に返させる JSON の形式 */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['page_note', 'sentences'],
  properties: {
    page_note: {
      type: 'string',
      description: 'ページ全体についての注意（読めない箇所、単元と合わない内容など）。なければ空文字。日本語。',
    },
    sentences: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'exercise_type',
          'original',
          'alternatives',
          'japanese',
          'japanese_source',
          'explanation',
          'ai_completed',
          'completion_note',
          'handwriting',
          'correction_note',
          'needs_review',
          'review_reason',
        ],
        properties: {
          exercise_type: {
            type: 'string',
            enum: ['example', 'fill_in_blank', 'choice', 'reorder', 'translation', 'dialogue', 'other'],
          },
          original: { type: 'string', description: '完全な正しい1文（学習言語）' },
          alternatives: { type: 'array', items: { type: 'string' }, description: '別解（なければ空配列）' },
          japanese: { type: 'string', description: '日本語訳' },
          japanese_source: { type: 'string', enum: ['textbook', 'generated'] },
          explanation: { type: 'string', description: '文法のポイント（2〜3文、日本語）' },
          ai_completed: { type: 'boolean', description: 'AIが語句を補ったり選んだり並べたりして文を完成させたか' },
          completion_note: { type: 'string', description: 'AIが補った箇所の説明（なければ空文字）' },
          handwriting: { type: 'string', enum: ['none', 'correct', 'corrected'] },
          correction_note: { type: 'string', description: '手書きの解答を訂正した内容（なければ空文字）' },
          needs_review: { type: 'boolean' },
          review_reason: { type: 'string', description: '要確認の理由（なければ空文字）' },
        },
      },
    },
  },
} as const;

function systemPrompt(lang: LanguageDef): string {
  return `あなたは日本人学習者向けの${lang.promptName}教材を読み取り、添削する専門家です。
学習者は「日本語訳を見て原文を紙に書く」練習をします。そのための問題文データを、テキストの写真から作ります。

# 抽出する文
写真の中から、学習言語（${lang.promptName}）の文を抜き出します。想定するパターン:
- 文法の例示として載っている完全な文 → そのまま原文にする（exercise_type: example）
- 空欄補充問題 → 空欄を正しい語句で埋めた完全な文にする（fill_in_blank）
- 語句の選択問題 → 正しい選択肢を入れた完全な文にする（choice）
- 並び替え問題 → 正しい語順に並べた完全な文にする（reorder）
- 日本語に合わせて訳す問題 → 正しい訳文を原文にし、問題の日本語を日本語訳に使う（translation）
- 会話文 → 1文ずつに分けて、それぞれ別の項目にする（dialogue）。話者名（A:, B: など）は原文に含めない。

抽出しないもの: 見出し、指示文（「（ ）に適切な語を入れなさい」など）、単語表・語彙リスト、ページ番号、文になっていない語句の羅列。
問題番号・記号（(1), a) など）や空欄の記号・下線は原文に含めない。
不完全な文を補ったり、選んだり、並べ替えたりして完成させた場合は ai_completed を true にし、completion_note に補った語句を書く（例:「空欄に has を補った」）。

# 手書きの解答の精査
- 印刷された文字と、手書きで書き込まれた解答を区別する。
- 手書きの解答は正しいと仮定しない。必ず文法・語法・綴り・語順を検証する。
- 文法として正しいかに加えて、その単元の学習項目（単元名と文法解説ページから判断）に沿った解答かを確認する。文法的には成り立っても単元の狙いと違う形なら、単元に沿う形を原文にする。
- 手書きの解答が正しい → handwriting: "correct"
- 手書きの解答に誤りがある → 正しい文を原文にし、handwriting: "corrected"。correction_note に「手書き: 〜 → 正: 〜（理由）」の形で誤りを書き、explanation にも誤りの内容を含める。
- 手書きがない → handwriting: "none"
- 正解が複数ある場合は、単元の学習項目に最も沿うものを original にし、他の正解を alternatives に入れる。

# 不確かな場合
文字が読めない、手書きが判別できない、単元の学習項目が判断できず正解を一つに決められない、問題の意図が分からない、などの場合は、推測で確定させず needs_review を true にし、review_reason に理由を日本語で書く。それでも最も可能性の高い文を original に入れる。

# 日本語訳
- テキストに日本語訳があればそれを使う（japanese_source: "textbook"）。なければ作る（"generated"）。
- 原文の文法項目や時制が分かる、自然な日本語にする（例: 現在完了の継続なら「ずっと〜している」、受動態なら「〜される」が分かる訳）。
- 日本語訳から原文が一つに決まるよう、必要なら主語や時制を補う。

# 解説
各文に、その文の文法のポイントを2〜3文の日本語で書く。単元の学習項目との関係を中心に、書くときに間違えやすい点（語順、語尾、冠詞、時制など）に触れる。

# 言語別の注意
${lang.promptNotes}

# 出力
指定された JSON 形式だけを返す。抽出する文が1つもなければ sentences は空配列にし、page_note に理由を書く。
写真に写っている順に並べる。`;
}

export interface ExtractParams {
  apiKey: string;
  model: string;
  lang: LanguageDef;
  unit: string;
  /** 読み取り対象の画像（JPEG base64） */
  page: string;
  /** 文法解説ページ（JPEG base64、任意） */
  grammarPages: string[];
  signal?: AbortSignal;
  onProgress?: (info: { phase: 'thinking' | 'writing'; chars: number }) => void;
}

/** サーバー側フォールバック（拒否時に別モデルで再実行）に対応するモデル */
export function supportsServerFallback(model: string): boolean {
  return /^claude-(fable-5|mythos-5|opus-5|sonnet-5-5)/.test(model);
}

function createClient(apiKey: string): Anthropic {
  return new Anthropic({
    apiKey,
    // ブラウザから直接呼び出す（anthropic-dangerous-direct-browser-access ヘッダーが付く）
    dangerouslyAllowBrowser: true,
    maxRetries: 2,
  });
}

export async function extractSentences(p: ExtractParams): Promise<ExtractionResult> {
  const client = createClient(p.apiKey);
  const content: Anthropic.ContentBlockParam[] = [
    {
      type: 'text',
      text: `学習言語: ${p.lang.promptName}\n単元名: ${p.unit}\n\n` +
        (p.grammarPages.length
          ? `最初に、この単元の文法解説ページを${p.grammarPages.length}枚添付します。解答の検証と単元の学習項目の判断に使ってください。解説ページからは文を抽出しないでください。`
          : '文法解説ページの添付はありません。単元名と問題の内容から学習項目を判断してください。'),
    },
  ];
  p.grammarPages.forEach((data, i) => {
    content.push({ type: 'text', text: `【文法解説ページ ${i + 1}】` });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
  });
  if (p.grammarPages.length) {
    // 解説ページは画像ごとに同じものを送るので、ここまでをキャッシュする
    const last = content[content.length - 1] as Anthropic.ImageBlockParam;
    last.cache_control = { type: 'ephemeral' };
  }
  content.push({ type: 'text', text: '【読み取り対象のページ】次の画像から文を抽出してください。' });
  content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p.page } });

  const params = {
    model: p.model,
    max_tokens: 32000,
    system: systemPrompt(p.lang),
    messages: [{ role: 'user' as const, content }],
    output_config: { format: { type: 'json_schema' as const, schema: OUTPUT_SCHEMA as unknown as Record<string, unknown> } },
  };

  let chars = 0;
  const onText = (delta: string) => {
    chars += delta.length;
    p.onProgress?.({ phase: 'writing', chars });
  };
  p.onProgress?.({ phase: 'thinking', chars: 0 });

  let stopReason: string | null;
  let text: string;
  let servedModel: string;
  if (supportsServerFallback(p.model)) {
    const stream = client.beta.messages.stream(
      { ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' },
      { signal: p.signal },
    );
    stream.on('text', onText);
    const msg = await stream.finalMessage();
    stopReason = msg.stop_reason;
    servedModel = msg.model;
    text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  } else {
    const stream = client.messages.stream(params, { signal: p.signal });
    stream.on('text', onText);
    const msg = await stream.finalMessage();
    stopReason = msg.stop_reason;
    servedModel = msg.model;
    text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  }

  if (stopReason === 'refusal') throw new Error('AIがこの画像の処理を断りました。別の画像で試してください。');
  if (stopReason === 'max_tokens')
    throw new Error('応答が長すぎて途中で切れました。画像を分けて（1ページずつ・半分ずつなど）読み込んでください。');
  return { ...parseExtraction(text), model: servedModel };
}

/** AIの応答（JSON文字列）を検証して取り出す */
export function parseExtraction(text: string): { sentences: ExtractedSentence[]; pageNote: string } {
  let data: unknown;
  try {
    // 念のためコードブロックで囲まれていても読めるようにする
    const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
    data = JSON.parse(trimmed);
  } catch {
    throw new Error('AIの応答をJSONとして読み取れませんでした。再試行してください。');
  }
  const d = data as Record<string, unknown>;
  if (!d || typeof d !== 'object' || !Array.isArray(d.sentences))
    throw new Error('AIの応答の形式が想定と違います。再試行してください。');
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const sentences: ExtractedSentence[] = [];
  for (const raw of d.sentences) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const original = tidyText(str(r.original));
    if (!original) continue;
    const exerciseType = (Object.keys(EXERCISE_LABELS) as ExerciseType[]).includes(r.exercise_type as ExerciseType)
      ? (r.exercise_type as ExerciseType)
      : 'other';
    const handwriting: HandwritingStatus =
      r.handwriting === 'correct' || r.handwriting === 'corrected' ? r.handwriting : 'none';
    sentences.push({
      original,
      japanese: str(r.japanese).trim(),
      japaneseSource: r.japanese_source === 'textbook' ? 'textbook' : 'generated',
      explanation: str(r.explanation).trim(),
      alternatives: Array.isArray(r.alternatives)
        ? r.alternatives.map(str).map(tidyText).filter((a) => a && a !== original)
        : [],
      exerciseType,
      aiCompleted: r.ai_completed === true,
      completionNote: str(r.completion_note).trim(),
      handwriting,
      correctionNote: str(r.correction_note).trim(),
      needsReview: r.needs_review === true,
      reviewReason: str(r.review_reason).trim(),
    });
  }
  return { sentences, pageNote: str(d.page_note).trim() };
}

export function isAbortError(e: unknown): boolean {
  return e instanceof Anthropic.APIUserAbortError || (e instanceof DOMException && e.name === 'AbortError');
}

/** エラーを利用者向けの日本語の説明にする */
export function describeError(e: unknown): string {
  if (isAbortError(e)) return 'キャンセルしました。';
  if (e instanceof Anthropic.AuthenticationError) return 'APIキーが正しくありません。設定画面で確認してください。';
  if (e instanceof Anthropic.PermissionDeniedError) return 'このAPIキーではこのモデルを利用できません（権限エラー）。';
  if (e instanceof Anthropic.NotFoundError) return 'モデルが見つかりません。設定画面のモデル名を確認してください。';
  if (e instanceof Anthropic.RateLimitError) return '利用上限（レート制限）に達しました。しばらく待ってから再試行してください。';
  if (e instanceof Anthropic.BadRequestError) {
    const msg = e.message || '';
    if (/credit balance/i.test(msg)) return 'APIのクレジット残高が不足しています。Claude Console で確認してください。';
    return `リクエストが受け付けられませんでした: ${msg}`;
  }
  if (e instanceof Anthropic.InternalServerError || (e instanceof Anthropic.APIError && (e.status === 529 || e.status === 503)))
    return 'Claude API が混雑しているか、一時的なエラーです。少し待ってから再試行してください。';
  if (e instanceof Anthropic.APIConnectionTimeoutError) return '応答がタイムアウトしました。再試行してください。';
  if (e instanceof Anthropic.APIConnectionError)
    return '通信できませんでした。インターネット接続を確認してください（画像読み取りにはオンライン接続が必要です）。';
  if (e instanceof Anthropic.APIError) return `APIエラー（${e.status ?? '不明'}）: ${e.message}`;
  if (e instanceof Error) return e.message;
  return String(e);
}

/** 接続テスト。成功すれば応答したモデル名を返す */
export async function testConnection(apiKey: string, model: string): Promise<string> {
  const client = createClient(apiKey);
  const msg = await client.messages.create({
    model,
    max_tokens: 1024,
    messages: [{ role: 'user', content: '接続テストです。「OK」とだけ返してください。' }],
  });
  return msg.model;
}
