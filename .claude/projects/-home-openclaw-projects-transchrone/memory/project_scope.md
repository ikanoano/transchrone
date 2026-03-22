---
name: project_scope
description: Transchrone scope decisions - nationwide stations, no 1都3県 limit, exclude closed stations
type: project
---

全国の営業中駅を対象とする。1都3県制限は当初パフォーマンス上の妥協点として仕様にあったが、除外された。廃止駅(e_status=0)は除外する。

**Why:** ユーザーは1都3県制限をパフォーマンス上の妥協と認識しており、まずは制限なしで進めたい意向。

**How to apply:** データ読み込み時にe_status=0をフィルタ。グラフ構築・計算は全国規模で行う。パフォーマンス問題が出たら後から表示範囲の制限を検討する。
