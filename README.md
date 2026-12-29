# npm-overrides-check

`package.json` の `overrides` のうち、もう不要になったものを見つける GitHub Action です。

override を1件ずつ外して `package-lock.json` を一時的に作り直します。外しても指定した範囲の下限より古い版に戻らなければ「不要」と判定し、失敗で終了します。リポジトリのファイルは変更しません。

## 使い方

```yaml
name: Check npm overrides

on:
  schedule:
    - cron: "23 0 * * 1"
  pull_request:
    paths:
      - "**/package.json"
      - "**/package-lock.json"
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ik11235/npm-overrides-check@v1
```

`package.json` がルート以外にある場合は `directory` で指定します。

手元で実行する場合:

```bash
node check-overrides.mjs path/to/project
```

| 終了コード | 意味 |
|---|---|
| 0 | すべて必要、または `overrides` がない |
| 1 | 不要な override がある |
| 2 | 判定できなかった（依存の解決や通信の失敗など） |

## 不要と判定されたら

`package.json` から該当行を消して `npm install` を実行し、`npm audit` とテストを確認します。

## 制限

- npm の `package-lock.json` だけに対応します。yarn と pnpm には対応しません。
- 版の下限だけを見ます。新しい版を避けるために古い版へ固定している override は、不要と判定されることがあります。
