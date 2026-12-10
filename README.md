# Securityニュース

RSSから国内・海外のセキュリティニュースを集め、重要度を確認しながら読む個人向けニュースアプリです。重要記事のアーカイブ、学習メモ、記事ごとのAI要約・用語メモ・AIチャット、LINE通知に対応しています。

## 主な機能

- JP、GLOBAL、DOMESTICのニュースを取得し、重要度や新着順で閲覧
- 重要アーカイブ: 国内は重要度85以上、GLOBALは92以上
- 記事詳細から、必要な記事だけAI要約・用語メモを生成。AIチャットや用語検索も利用可能
- 学習メモの追加・完了・削除と、JSTリマインド時刻の管理
- 重要度90以上の速報LINE通知と、定時LINEリマインド
- 記事を自動整理: アーカイブ対象は365日（最大200件）、それ以外は7日

## セットアップ

1. NeonでPostgreSQLデータベースを作り、接続文字列を取得します。
2. ルートに `.env.local` を作成します。

   ```dotenv
   DATABASE_URL="postgresql://USER:PASSWORD@HOST/neondb?sslmode=require"
   GEMINI_API_KEY="your-gemini-api-key"
   LINE_CHANNEL_ACCESS_TOKEN="your-line-channel-access-token"
   LINE_USER_ID="your-line-user-id"
   CRON_SECRET="long-random-secret"
   APP_URL="https://your-app.example"
   ```

   `DATABASE_URL` は必須です。Gemini機能には `GEMINI_API_KEY`、LINE通知にはLINEの2項目を設定してください。`CRON_SECRET` はCron認証用、`APP_URL` はLINEメッセージからアプリを開くURLです。秘密情報に `NEXT_PUBLIC_` 接頭辞を付けないでください。

3. Neon SQL Editorでデータベースを準備します。
   - 新規DB: [`db/schema.sql`](./db/schema.sql) を実行後、[`006_reminder_schedules.sql`](./db/migrations/006_reminder_schedules.sql) と [`007_reminder_recommendation_history.sql`](./db/migrations/007_reminder_recommendation_history.sql) を実行します。
   - 既存DB: 未適用のマイグレーションを番号順に `002` から `007` まで実行します。特に `006` はリマインド時刻テーブル、`007` はおすすめ記事の送信履歴に必要です。
4. 開発サーバーを起動します。

   ```bash
   npm install
   npm run dev
   ```

   ブラウザーで [http://localhost:3000](http://localhost:3000) を開きます。

## 使い方

- 左上のメニューから「ニュース」「重要アーカイブ」「学習メモ」「リマインド時間」「設定」を切り替えます。
- 記事を開くと詳細を確認できます。「AI要約・用語メモを生成する」で内容を生成し、記事内のチャット欄で追加の質問ができます。会話は記事詳細を開いている間だけ保持されます。
- 「設定」ではニュースの手動取得、重要速報と定時リマインドの全体ON/OFFを操作します。個別の通知時刻は「リマインド時間」で追加・ON/OFF・削除できます。

## LINE通知・デプロイ

Vercelへデプロイする場合は、`.env.local` の必要な環境変数をVercelの Environment Variables にも登録します。`vercel.json` のCronはニュース取得と定時リマインドAPIを呼び出します。リマインド時刻はJSTで管理され、Cronの実行遅延を許容して送信します。Cron認証のため `CRON_SECRET` を設定してください。

アプリ自体にユーザー認証はありません。公開デプロイする場合は、Vercel Deployment Protectionなどでアクセスを制限してください。
