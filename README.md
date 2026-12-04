# Security Morning Brief

個人利用向けのセキュリティニュースと学習リマインダーです。Next.js App Router、TypeScript、Tailwind CSS、Neon PostgreSQL で動作します。

## セットアップ

1. Neon コンソールでプロジェクトとデータベースを作成し、接続文字列（pooled connection string 推奨）を取得します。
2. リポジトリのルートにある `.env.local` に、Neon の接続文字列を設定します。

   ```dotenv
   DATABASE_URL="postgresql://USER:PASSWORD@HOST/neondb?sslmode=require"
   CRON_SECRET="long-random-secret"
   GEMINI_API_KEY="your-gemini-api-key"
   ```

   `USER`、`PASSWORD`、`HOST` は Neon が発行した値に置き換えてください。`CRON_SECRET` は任意ですが、Vercel Cron を使う場合は十分に長いランダム値を設定し、Vercel の環境変数にも登録してください。`GEMINI_API_KEY` は AI 翻訳・重要度判定に必要です。未設定時も RSS 取得は動作し、重要度は既定値になります。`.env.local` は Git 管理対象外です。秘密情報に `NEXT_PUBLIC_` 接頭辞は付けないでください。

3. 新しいデータベースでは Neon SQL Editor で `db/schema.sql` を実行します。既存データベースでは [`db/migrations/002_ai_importance_and_domestic.sql`](./db/migrations/002_ai_importance_and_domestic.sql) を実行してカラムと `DOMESTIC` 区分を追加します。
4. 同じ SQL Editor で `db/seed.sql` を実行し、日本・世界の記事を各3件登録します。記事は UI 確認用の架空サンプルで、リンク先も `example.com` です。
5. ローカルで起動します。

   ```bash
   npm install
   npm run dev
   ```

   [http://localhost:3000](http://localhost:3000) を開きます。`DATABASE_URL` がない場合でも画面は表示されますが、API は設定が必要な旨を返します。

## API

- `GET /api/news?region=JP|GLOBAL|DOMESTIC` — ニュース一覧（region 省略時は全件）
- `POST /api/news/fetch` — 7つのRSSから最新記事を取得して重複を避けて保存
- `GET /api/news/fetch` — Vercel Cron 用。`CRON_SECRET` 設定時は `Authorization: Bearer <CRON_SECRET>` が必要
- `PATCH /api/news/:id` — `{ "isRead": true }` で既読状態を更新
- `GET /api/reminders` — 期限順のリマインダー一覧
- `POST /api/reminders` — `{ "title": "...", "remindAt": "ISO日時", "relatedNewsId": 1 }`
- `PATCH /api/reminders/:id` — `{ "isCompleted": true }` で完了状態を更新
- `DELETE /api/reminders/:id` — リマインダー削除

## Vercel

プロジェクトの Settings → Environment Variables に `DATABASE_URL` を登録してデプロイしてください。デプロイ先から Neon に接続できるよう、Neon の接続文字列とネットワーク設定も確認してください。

[`vercel.json`](./vercel.json) は毎日 22:00 UTC（日本時間 07:00）に `GET /api/news/fetch` を実行します。RSS の定期実行には `CRON_SECRET` を登録してください。ダッシュボードの「最新ニュースを取得」ボタンは認証不要の `POST` を使います。スケジュールを変更する場合は `vercel.json` の cron 式を調整してください。

RSS の新着と重要度未判定の記事は `GEMINI_API_KEY` がある場合、`gemini-2.5-flash` で複数件ずつ処理します。海外記事は日本語に翻訳され、全区分に重要度スコアと理由が保存されます。Gemini が未設定または処理に失敗した場合、ニュース取得自体は継続します。

このアプリ自体に認証機能はありません。個人利用のために公開デプロイする場合は、URLを第三者が利用できないよう Vercel の Deployment Protection などでアクセスを制限してください。
