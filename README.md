# Security Morning Brief

個人利用向けのセキュリティニュースと学習リマインダーです。Next.js App Router、TypeScript、Tailwind CSS、Neon PostgreSQL で動作します。

## セットアップ

1. Neon コンソールでプロジェクトとデータベースを作成し、接続文字列（pooled connection string 推奨）を取得します。
2. リポジトリのルートにある `.env.local` に、Neon の接続文字列を設定します。

   ```dotenv
   DATABASE_URL="postgresql://USER:PASSWORD@HOST/neondb?sslmode=require"
   CRON_SECRET="long-random-secret"
   ```

   `USER`、`PASSWORD`、`HOST` は Neon が発行した値に置き換えてください。`CRON_SECRET` は任意ですが、Vercel Cron を使う場合は十分に長いランダム値を設定し、Vercel の環境変数にも登録してください。`.env.local` は Git 管理対象外です。秘密情報に `NEXT_PUBLIC_` 接頭辞は付けないでください。

3. Neon SQL Editor で `db/schema.sql` を実行し、テーブルを作成します。
4. 同じ SQL Editor で `db/seed.sql` を実行し、日本・世界の記事を各3件登録します。記事は UI 確認用の架空サンプルで、リンク先も `example.com` です。
5. ローカルで起動します。

   ```bash
   npm install
   npm run dev
   ```

   [http://localhost:3000](http://localhost:3000) を開きます。`DATABASE_URL` がない場合でも画面は表示されますが、API は設定が必要な旨を返します。

## API

- `GET /api/news?region=JP|GLOBAL` — ニュース一覧（region 省略時は全件）
- `POST /api/news/fetch` — 5つのRSSから最新記事を取得して重複を避けて保存
- `GET /api/news/fetch` — Vercel Cron 用。`CRON_SECRET` 設定時は `Authorization: Bearer <CRON_SECRET>` が必要
- `PATCH /api/news/:id` — `{ "isRead": true }` で既読状態を更新
- `GET /api/reminders` — 期限順のリマインダー一覧
- `POST /api/reminders` — `{ "title": "...", "remindAt": "ISO日時", "relatedNewsId": 1 }`
- `PATCH /api/reminders/:id` — `{ "isCompleted": true }` で完了状態を更新
- `DELETE /api/reminders/:id` — リマインダー削除

## Vercel

プロジェクトの Settings → Environment Variables に `DATABASE_URL` を登録してデプロイしてください。デプロイ先から Neon に接続できるよう、Neon の接続文字列とネットワーク設定も確認してください。

[`vercel.json`](./vercel.json) は毎日 22:00 UTC（日本時間 07:00）に `GET /api/news/fetch` を実行します。RSS の定期実行には `CRON_SECRET` を登録してください。ダッシュボードの「最新ニュースを取得」ボタンは認証不要の `POST` を使います。スケジュールを変更する場合は `vercel.json` の cron 式を調整してください。

このアプリ自体に認証機能はありません。個人利用のために公開デプロイする場合は、URLを第三者が利用できないよう Vercel の Deployment Protection などでアクセスを制限してください。
