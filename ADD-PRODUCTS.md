# カタログに品物を足す

**手で `catalog.json` を書かない。** 台帳（公式パックの保管庫の `ledger.json`）を直し、`scripts/build-catalog.mjs` で作り直します（使い方は [README.md](./README.md)）。
形の正本は OtoHUD の開発リポの `docs/spec/store_catalog_v2.md` です。下は短い一覧です。

## 根

| 欄 | 中身 |
|---|---|
| `schema` | 形の番号。いまは `2`。アプリが知らない番号なら、アプリは何も並べず「アプリを新しくしてください」を出す |
| `updated_at` | ISO 8601（UTC） |
| `items` | 品物の配列 |
| `signature` | 将来の署名のための予約。いまは書かない・アプリは読まない |

## 品物（`items[]`）

| 欄 | 必須 | 中身 |
|---|---|---|
| `id` | はい | 公式の id（例 `com.otohud.wood_bamboo`）。小文字・数字・`.`・`_`・`-` |
| `kind` | はい | `sound_pack`（音）／`theme`（見た目）／`pack_set`（音と見た目の組）／`bundle`（まとめ買い）。アプリが知らない値の品物は並ばない |
| `min_app_version` | はい | `x.y.z`。アプリの版がこれより古ければ並ばない |
| `version` | はい | 品物の版 |
| `name` | はい | 台帳の表示名（日本語） |
| `summary` | いいえ | 台帳のひとこと（日本語） |
| `thumbnail` | いいえ | カードの絵（幅 440px）。決まったホストの https だけ |
| `price` | はい | `{ "kind": "free" }` か `{ "kind": "paid" }`。**金額は書かない** |
| `files` | 無料は1つ以上 | `[{ "type": "otopack", "url", "sha256", "size" }]`。じかに落とせる物だけ。**有料の物には書かない** |
| `purchase_url` | 有料は必須 | 買うページ（Polar）。無料は `null` |
| `published_at` | はい | ISO 8601。アプリはこの日から30日「NEW」を出す |

## 行き先（アプリが確かめる。外れた品物は並ばない）

- `thumbnail`: `https://store.animtools.dev/…`・`https://animtools.github.io/…` だけ。末尾は `.png`・`.jpg`・`.jpeg`・`.webp`。外れた絵は出ない（品物は並ぶ）。
- `files[].url`: `https://github.com/animtools/<リポ>/releases/download/<タグ>/<ファイル>` だけ。末尾は種類に合う物（`.otopack`・`.otouipack`）。置き場のホストは不可。
- `purchase_url`: ホストが `buy.polar.sh` か `polar.sh` の物だけ（ほかの `*.polar.sh` は不可）。BOOTH は不可。
- http・資格情報（`@`）・ポートの指定・`%` の書き換え・ASCII の外の字を含む URL は不可。

## 有料の物

売り出すまで載せません。載せるときは、道具に有料の行（`price.kind: "paid"`・`purchase_url`・`files` は空）を作る所を足します。金額は書きません（値段は Polar のページが出す）。
