# Houdiniで作るマンデルブロ3D

[作品を見る](https://jyouryuusui.github.io/mandelbulb_hip/) · [HIPをダウンロード](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html) · [数式と実装を読む](https://jyouryuusui.github.io/mandelbulb_hip/technical.html)

HoudiniのCVEXで描いた10作品と、GLSLで描いた8作品を、静止画と3秒の動画で紹介しています。初めて試す方は、ノードの構成と参考画像を見比べられる [Power 8 入門サンプル](https://jyouryuusui.github.io/mandelbulb_hip/downloads/Mandelbulb_Power8_reader_sample.zip) から始められます。

[体験記事を読む](https://jyouryuusui.github.io/mandelbulb_hip/learn.html)　画角・視点・次数の72通りの描画例と、全10作品の変更箇所を確認できます。平面上の点を選んで反復を追う実験や、AIに変更案を依頼するための入力欄もあります。

## HIPの開き方

1. [配布ページ](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html) から作品ごとのZIPを保存し、展開してください。
2. HoudiniでHIPを開き、`/obj/SHADER_CITY` 内の `RAYMARCH_FRACTAL` を確認します。各点が1画素に対応します。
3. 画像の書き出し方は同梱のREADMEに記載しています。選定10作品には `render_frame.py`、入門サンプルには `rerender_power8.py` が付属します。

WindowsのHoudini 22.0.466 Indieで検証しました。選定10作品は各第1フレームを96×60で再描画し、Power 8は960×600で参考PNGとの一致を確認しています。別のPC、バージョン、ライセンスでの動作は未検証です。

GLSLの8作品（A01〜A08）は画像、動画、[数式の解説](https://jyouryuusui.github.io/mandelbulb_hip/technical.html#sec-29) を掲載しています。HIPやHDAの配布はありません。

## サイトの内容

- [試行アーカイブ](https://jyouryuusui.github.io/mandelbulb_hip/archive.html) で57点の試作を検索できます。
- [計測と再現性](https://jyouryuusui.github.io/mandelbulb_hip/measurement.html) には描画時間と検証条件を掲載しています。
- [配布ファイル一覧](downloads/manifest.json) にはZIPとHIPのSHA-256を記録しています。

サイトは静的なHTMLで構成しています。手元で閲覧する場合は、フォルダ構成を保ったまま `index.html` を開いてください。
