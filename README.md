# Security Remind（セキュリティニュース収集・学習リマインドアプリ）

最新のサイバーセキュリティ関連ニュースを自動収集・重要度判定し、LINE通知とAI要約で効率よくキャッチアップ・学習するための個人開発Webアプリです。

- **公開URL**: [https://security-remind.vercel.app](https://security-remind.vercel.app)
- **主な使用技術**: Next.js (TypeScript) / Neon (PostgreSQL) / Vercel (Cron) / Gemini API / LINE Messaging API

## 主な機能
- JP、GLOBAL、DOMESTICのニュースを取得し、重要度や新着順で閲覧
- 重要アーカイブ: 国内は重要度85以上、GLOBALは92以上を自動保存
- 記事詳細から、必要な記事だけAI要約・用語メモを生成。AIチャットや用語検索も利用可能
- 学習メモの追加・完了・削除と、JSTリマインド時刻の管理
- 重要度90以上の速報LINE通知と、定時LINEリマインド
- 記事を自動整理: アーカイブ対象は365日（最大200件）、それ以外は7日で自動削除

## 使い方
- 左上のメニューから「ニュース」「重要アーカイブ」「学習メモ」「リマインド時間」「設定」を切り替えます。
- 記事を開くと詳細を確認できます。「AI要約・用語メモを生成する」で内容を生成し、記事内のチャット欄で追加の質問ができます（※会話は記事詳細を開いている間だけ保持されます）。
- 「設定」ではニュースの手動取得、重要速報と定時リマインドの全体ON/OFFを操作します。個別の通知時刻は「リマインド時間」で追加・ON/OFF・削除できます。

## セットアップ
1. NeonでPostgreSQLデータベースを作り、接続文字列を取得します。
2. ルートに `.env.local` を作成し、必要な環境変数を設定します。

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST/neondb?sslmode=require"
GEMINI_API_KEY="your-gemini-api-key"
LINE_CHANNEL_ACCESS_TOKEN="your-line-channel-access-token"
LINE_USER_ID="your-line-user-id"
CRON_SECRET="long-random-secret"
APP_URL="https://your-app.example"