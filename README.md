# Houdiniによる3Dフラクタル描画と実体化の検証

[作例一覧](https://jyouryuusui.github.io/mandelbulb_hip/) · [パラメータ検証](https://jyouryuusui.github.io/mandelbulb_hip/learn.html) · [技術解説](https://jyouryuusui.github.io/mandelbulb_hip/technical.html) · [HIP配布](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html)

Houdini 22（Windows）を使い、Attribute Wrangle（CVEX）による画素ごとの直接レイマーチ、Volume / OpenVDB によるメッシュ化、GLSL による GPU 探索の3経路を検証した公開ページです。

## 公開しているもの

- **入門用 HIP（標準 Power 8 CVEX）**：[Mandelbulb_Power8_reader_sample.zip](https://jyouryuusui.github.io/mandelbulb_hip/downloads/Mandelbulb_Power8_reader_sample.zip)（HIP・シーン生成コード・再描画スクリプト・参考PNG）
- **OpenVDB ナローバンド実体化（3点）**：[VDB_Houdini.zip](https://jyouryuusui.github.io/mandelbulb_hip/downloads/VDB_Houdini.zip)（`V01_Power8`・`V02_Julia035`・`V03_Field008`、連続DE＋3段ナローバンド細分化）
- **GLSL 共通環境（8点）**：[GLSL_Houdini.zip](https://jyouryuusui.github.io/mandelbulb_hip/downloads/GLSL_Houdini.zip)（共通 HIP・HDA・GLSL・Python）
- **CVEX 直接レイマーチ作例（10点）**：動画・静止画・距離関数解説・HIP ZIP（`002`〜`052`）
- **GLSL 探索作例（8点）**：[A01〜A08 共通の HIP・HDA・GLSL・Python](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html#glsl) ／ 1変数の変更例と PNG・SDF 出力
- **Volume Wrangle / OpenVDB（3点）**：[Power 8・035・008 の比較](https://jyouryuusui.github.io/mandelbulb_hip/vdb.html) ／ [HIP・VEX・Python](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html#vdb)
- **パラメータ検証・実測**：Power 8 の72通り比較、CVEX 10作の1行変更ビフォーアフター、反復回数・バウンディング球枝刈りの計測結果
- **技術解説**：[TECHNICAL.md](TECHNICAL.md) / [Web版](https://jyouryuusui.github.io/mandelbulb_hip/technical.html)

## HIP の使い方

配布するシーンはすべて Houdini Indie 形式（`.hiplc`）です。

GLSL の描画には Windows 版 Python 3.12 と OpenGL 4.3 が必要です。VDB の3シーンは追加設定なしで開けます。ZIP 内の README.txt に、GLSL はセットアップと再生成、VDB はパラメータの変更と書き出しの手順があります。

### CVEX 作例10点

1. [HIP配布ページ](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html) から ZIP を保存・展開します。
2. Houdini で HIP を開き、`/obj/SHADER_CITY`（解像度・カメラパラメータ）と内部の `RAYMARCH_FRACTAL`（VEX距離関数）を確認します。
3. 同梱の `render_frame.py` を Houdini Command Line Tools から実行すると PNG を書き出せます（`--preview` で 320×200 出力）。

002 を展開した場合の例です。他の作例ではファイル名を同梱の `.hiplc` に置き換えてください。

```powershell
hython render_frame.py 002_B_enclosed_960_v1.hiplc test01.png --frame 1 --preview
```

## 検証環境

- Windows / Houdini 22.0.466 Indie（別OS・別バージョン・Apprenticeでの動作は未確認です）
- 静的HTMLで構成しているため、手元で確認する場合はフォルダ構造を保ったまま `index.html` を開いてください。
