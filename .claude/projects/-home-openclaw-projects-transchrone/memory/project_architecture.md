---
name: project_architecture
description: Transchrone app architecture decisions - Leaflet+D3 SVG overlay for rendering, Cytoscape for graph computation only
type: project
---

描画方式としてLeaflet + D3 SVGオーバーレイを採用。Cytoscape.jsはグラフデータ構造とダイクストラ計算専用で描画には使わない。

**Why:** 1000〜数千ノード規模ではSVGで十分なパフォーマンス。D3はラベル表示が容易。Cytoscape重ね合わせは座標同期が面倒、deck.glはバンドルサイズ過大でLeaflet統合が非標準。Google Mapsは APIキー管理のデメリットのみ。

**How to apply:** 描画関連の実装はすべてD3+Leaflet SVGオーバーレイで行う。Cytoscapeはバックエンド的に使い、cy.elements()等からデータを取り出してD3に渡す。
