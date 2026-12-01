# OtoHUD ストアカタログ（控えの置き場）

OtoHUD の「公式ストア」のタブが読む一覧（`catalog.json`）と、カードの小さな絵（`store/`）の**控え**です。GitHub Pages で配信します。

- アプリは、**先にサイトの置き場**（`https://store.animtools.dev/otohud/catalog.json`）を読み、読めない・形が正しくないときだけ、**ここ**（`https://animtools.github.io/OtoHUD-store-catalog/catalog.json`）を読みます。
  2つの住所はアプリのビルドに焼き込まれています（配った後では変えられません）。
- ここに置くのは、**道具（`scripts/build-catalog.mjs`）が作った物だけ**です（`catalog.json` と `store/` の絵）。サイトの置き場と同じ物を置きます。
- **パックのファイル（`.otopack`）は置きません。** 無料のパックは、配布のリポ（`animtools/OtoHUD`）の Releases に、アプリの ZIP と一緒に置きます。
- 価格（金額）は、どのファイルにも書きません。

カタログの形（形の番号 2）は、OtoHUD の開発リポの `docs/spec/store_catalog_v2.md` が正です。欄の短い一覧は [ADD-PRODUCTS.md](./ADD-PRODUCTS.md)。

## 置き場の作り

| パス | 中身 | 公開 URL |
|---|---|---|
| `catalog.json` | アプリが読む一覧（形の番号 2） | `https://animtools.github.io/OtoHUD-store-catalog/catalog.json` |
| `store/<id>-catalog.png` | カードの絵（幅 440px。保管庫の `store/catalog_16x10.png` を道具が縮めた物） | `…/store/<id>-catalog.png`（カタログの `thumbnail` は、サイトの置き場の同じ名前の絵を指す） |
| `scripts/build-catalog.mjs` | 台帳から上の2つを作る道具 | （公開されるが、害は無い） |

## 道具の使い方

```bash
# 作る（2つの出力の先に、同じ物を出す）
node scripts/build-catalog.mjs --ledger <台帳 ledger.json> --packs <署名つきの .otopack の焼き上がり> \
  --release-tag <OtoHUD の配る版のタグ。例 v0.1.0> --out <サイトの置き場の写し先 otohud フォルダ> --out . \
  --published-at <公開の日時 UTC。例 2026-12-10T00:00:00Z>

# 確かめる（書かない。違えば終了 1）
node scripts/build-catalog.mjs …同じ引数… --check
```

- 台帳と焼き上がりは、環境 `OTOHUD_LEDGER`・`OTOHUD_PACKS` でも渡せます。渡されなければ止まります。
- 載せるのは、台帳の「無料／有料」が「無料」で、状態が「仕上げ済み」の物だけです。ハッシュと大きさは焼き上がりの実物から取り、台帳のハッシュと合わなければ止まります。
- 出力の先の `store/` に道具が作っていない絵がある、出力の先に `.otopack` がある → 止まります（消しません。手で見てください）。
- 終わりに、Releases に置くファイルの一覧（ハッシュと大きさつき）を出します。
- `published_at` は `--published-at` が無ければ、1つ目の出力の先の同じ id の値をそのまま使います。`updated_at` は、品物が前と同じなら変わりません。

## 公開の手順

開発者の公開のクリックです。全体の順番（サイト・Releases・アプリの配布との前後）は、OtoHUD の開発リポの `docs/drafts/catalog-site-placement.md` の「公開の手順」に従ってください。
このリポの中の並び:

1. 上の「作る」を、公開の日の `--published-at` で走らせ、続けて `--check` が `ok`。
2. `git status` で、変わるのが `catalog.json` と `store/` の絵（と、道具・この README・ADD-PRODUCTS）だけである事。`.otopack` が無い事。`catalog.json` に金額が無い事。
3. commit して `git push origin main`（**このリポは公開で、push した物がそのまま配信されます**）。
4. Pages の反映（数分）の後、ブラウザで `catalog.json` と絵1枚が開ける事。
