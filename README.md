# Transchrone

公共交通機関の移動時間を可視化するクライアントサイド Web アプリケーション。始点駅から全国各駅への最短移動時間をグラフとして地図上に表示する。

**デモ**: https://transchrone.pages.dev/

## 機能

- 任意の駅を始点に指定し、全国の駅への最短移動時間をダイクストラ法で計算
- 移動時間に応じた色グラデーション（青=近い、赤=遠い）で駅ノードを着色
- 複数始点モード（Ctrl+クリック / ロングプレス）: 各始点への到達時間を合算して表示
- 地価公示データのボロノイ可視化レイヤー
- モバイル・デスクトップ両対応

## 技術スタック

- **地図**: Leaflet
- **グラフ描画**: D3.js（SVG オーバーレイ）
- **最短経路**: 自前の隣接リスト + 二分ヒープ・ダイクストラ
- **CSV パース**: PapaParse
- **モジュール**: ES Modules、バンドラー不使用
- **ホスティング**: Cloudflare Pages

## 必要なツール

| 用途 | ツール |
|---|---|
| 駅データ準備 | `sh` |
| 地価データ抽出 | `bun`（`~/.bun/bin/bun` にインストールされていること） |
| 開発サーバー | `python3` 等の任意の静的ファイルサーバー |
| デプロイ | `git`、`rsync`、`bun`（`~/.bun/bin/bunx` で wrangler を起動） |

## セットアップ

### 1. リポジトリのクローン

```sh
git clone <repo-url>
cd transchrone
```

### 2. 駅データの準備（git 管理外）

駅データは [ekidata.jp](https://ekidata.jp/) の無料版 CSV を使用する。以下の 4 種類を `ekidata/` ディレクトリに配置する。

| ファイル名パターン | 内容 |
|---|---|
| `station*.csv` | 駅データ（緯度経度・駅グループコードなど） |
| `join*.csv` | 駅接続データ（隣接駅ペア） |
| `line*free.csv` | 路線データ（路線名・路線カラーなど） |
| `company*.csv` | 事業者データ |

また `pref.csv`（都道府県データ）も `ekidata/` に配置する（ekidata.jp からダウンロード）。

CSV を配置したら `manifest.json` を生成する。

```sh
./generate-manifest.sh
```

### 3. 地価データの準備（git 管理外）

1. [国土数値情報](https://nlftp.mlit.go.jp/ksj/) から **L01（地価公示）** の GeoJSON をダウンロード（約 80MB）
2. `L01-26_GML/` ディレクトリに展開
3. 以下のスクリプトで必要列のみ抽出（要: bun）

```sh
./extract-chika.sh L01-26_GML/L01-26.geojson
```

`chika/L01-26.csv` に書き出される（出力先は第2引数で変更可）。

### 4. 開発サーバーの起動

バンドラー不使用のため、任意の静的ファイルサーバーを使用する。

```sh
# 例: Python
python3 -m http.server 8000
```

ブラウザで `http://localhost:8000` を開く。

## デプロイ

Cloudflare Pages にデプロイする。プロジェクトルートに `.env` を作成して認証情報を記載する。

```sh
# .env
CLOUDFLARE_API_TOKEN=your_api_token
CLOUDFLARE_ACCOUNT_ID=your_account_id
```

その後、`deploy.sh` を実行する（`.env` は自動で読み込まれる）。

```sh
./deploy.sh
```

`deploy.sh` は git 管理ファイルに加え、`ekidata/` と `chika/` もアップロードする。

## ファイル構成

| ファイル | 役割 |
|---|---|
| `index.html` | アプリエントリ |
| `app.js` | 地図初期化・状態管理・計算ロジック |
| `graph.js` | 隣接リスト・ダイクストラ・MinHeap |
| `data.js` | CSV ロード・グラフ構築 |
| `view.js` | SVG 描画・検索 UI |
| `interaction.js` | デスクトップ/タッチのジェスチャー処理 |
| `voronoi.js` | 地価ボロノイ Canvas レイヤー |
| `utils.js` | 汎用ユーティリティ（haversine・色ヘルパーなど） |
| `generate-manifest.sh` | `ekidata/manifest.json` 生成 |
| `extract-chika.sh` | GeoJSON から地価 CSV 抽出 |

## データ出典

- 駅データ: [ekidata.jp](https://ekidata.jp/)
- 地価公示データ: [国土数値情報（L01）](https://nlftp.mlit.go.jp/ksj/)

## 開発

本プロジェクトは [Claude Code](https://claude.com/claude-code) を用いて開発した。

## ライセンス

[MIT License](LICENSE)
