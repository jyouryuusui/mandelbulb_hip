# Houdiniによる3Dフラクタル：数式・直接レイマーチ・VDB実体化・AOV

検証環境：Houdini 22.0.466 Indie / Windows

Web版：[技術解説](https://jyouryuusui.github.io/mandelbulb_hip/technical.html) · [パラメータ検証](https://jyouryuusui.github.io/mandelbulb_hip/learn.html) · [HIP配布](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html)

---

## 1. 実装の3経路と使い分け

距離推定関数（DE / 近似SDF）を画素ごとのレイ上で直接評価すれば、カメラが極端に接近しても格子解像度に縛られず細部を描画できます。ただし、通常のSOPジオメトリやSolaris/Karmaの物理ライト・他アセットと直接相互作用させるには、OpenVDBによる3次元実体化が必要です。

Houdini の Volume Wrangle は Native Volume にも OpenVDB にも共通で動作するため、実体化側では一様格子ではなく OpenVDB のスパース構造（3段ナローバンド細分化）を前提としています。

| 経路 | 計算単位 | 主な出力 | 適した用途 |
| --- | --- | --- | --- |
| SOP / CVEX（Attribute Wrangle） | 画素点と2×2サブピクセルレイ | RGB、深度、マスク、8種EXR AOV | 極端な接写・高密度ショット、距離関数の時間変形 |
| OpenVDB（VDB + Volume Wrangle） | スパース3Dボクセル（ナローバンド細分化） | レベルセットSDF、ポリゴンメッシュ | SOP編集、他アセットとの接触、Solaris / Karma 描画 |
| GLSL（Fragment / Compute） | GPU画素・3Dコンピュート格子 | プレビュー動画、有限範囲のVDB | 複数数式族の高速な探索、範囲を絞ったVDB書き出し |

---

## 2. 標準 Power 8 Mandelbulb の数式とVEX

2次元のマンデルブロ集合（$z_{n+1} = z_n^2 + c$）は、極座標で見ると半径の二乗と偏角の2倍に対応します。3次元版のMandelbulbは、球面座標の2角度を $p$ 倍、半径を $p$ 乗する写像として構成します。基準HIP `01_Power8.hiplc` はY軸を極軸として次式を採用しています。

```math
r=\|z\|,\quad \theta=\arccos(z_y/r),\quad \phi=\operatorname{atan2}(z_z,z_x)
```

```math
z_{n+1}=c+r^p
\begin{pmatrix}
\sin(p\theta)\cos(p\phi)\\
\cos(p\theta)\\
\sin(p\theta)\sin(p\phi)
\end{pmatrix},\quad p=8,\quad z_0=0.
```

脱出条件は $r > 3.5$、最大13反復です。スカラー導関数近似 $d_r$ を並列更新し、脱出時に距離推定値 $D(c)$ を返します。

```math
d_{r,0}=1,\qquad d_{r,n+1}=p r^{p-1}d_{r,n}+1,
\qquad D(c)\approx\frac{r\log r}{2d_r}.
```

```c
float bulb_de(vector c)
{
    vector z = 0;
    float dr = 1;
    for (int j = 0; j < 13; j++) {
        float r = length(z);
        if (r > 3.5) return 0.5 * log(r) * r / max(dr, 1e-5);
        float theta = acos(clamp(z.y / max(r, 1e-7), -1, 1));
        float phi   = atan2(z.z, z.x);
        dr = 8 * pow(r, 7) * dr + 1;
        z = c + pow(r, 8) * set(sin(8 * theta) * cos(8 * phi),
                                cos(8 * theta),
                                sin(8 * theta) * sin(8 * phi));
    }
    return 0;
}
```

有限反復内で脱出しなかった点に返す 0 は厳密な符号付き距離ではなく、角度変調を含む場合は $d_r$ も厳密なヤコビアンノルムにはなりません。別実装と比較する際は、極軸の向き・`atan2` の引数順・初期値・脱出半径を揃える必要があります。

---

## 3. 距離関数の合成と折り返し

以降の距離場では $D < 0$ を内部とします。基本プリミティブとして半サイズ $b$ の箱 $B(q, b)$ とカプセル $C(q; a, b, R)$ を用います。

```math
v=|q|-b,\qquad B(q,b)=\|\max(v,0)\|+\min(\max(v_x,v_y,v_z),0).
```

```math
C(q;a,b,R)=\|q-a-(b-a)\,\mathrm{clamp}((q-a)\cdot(b-a)/\|b-a\|^2,0,1)\|-R.
```

和集合を `min(A, B)`、共通部分を `max(A, B)`、差を `max(A, -B)` で構成し、周期折り返しセル `cell(q, s) = 2 * abs(frac((s * q + 1.5) / 3) - 0.5)` のスケール $s$ を段階的に上げながら局所回転や剪断を組み合わせています。

---

## 4. CVEX 10作の距離関数

配布中の10作品（`002`〜`052`）の距離関数の構成です。$R_x, R_y, R_z$ は各軸の回転行列（単位：rad）です。

- **002 剪断ボックスと6段スロット**：`q.x = p.x + 0.21*p.z + 0.10*sin(3.2*p.y)`, `q.y = p.y + 0.22*p.z` の剪断箱から6段（倍率 2.73、Z回転 0.075 rad）のスロットを引き、開口ボックスを差し引き（最終係数 0.85）。
- **009 多解像度Gyroid曲面**：$G(x,y,z)=\sin x\cos y+\sin y\cos z+\sin z\cos x$ と楕円外殻の共通部分を4段（倍率 2.61）で細分化し、2本のカプセルで開口を抜く（最終係数 0.61）。
- **010 三葉の螺旋シェル**：Z軸に `1.35 * q.z` 回転した円筒極座標で3回対称のシェルを定義し、5段（倍率 2.73）の周期切欠きを合成（最終係数 0.73）。
- **017 ねじれ再帰立方体**：外殻から6段の3倍スケール十字切欠きを引く場に、Z軸ねじれ `0.47*sin(1.8*p.z) + 0.12*p.z` と可変断面トンネルの差を適用（最終係数 0.68）。
- **018 Mandelbox系（箱折り返し＋球反転）**：`z = 2*clamp(z,-1,1)-z`、球反転 `f = clamp(1/max(dot(z,z),0.001),1,4)`、Y軸回転 `0.065 rad`、`-2.22*z + q` を12反復（最終係数 0.58）。
- **019 段差地形と周期切欠き**：`floor(4*min(abs(x),1.4))` による階段状の谷底と、6段の異方性周期構造（倍率 2.86）を合成（最終係数 0.61）。
- **033 4次球面べき乗（角度変調・反射）**：Z極軸・18反復・bailout 4。4次球面べき乗に角度変調と X軸回転 0.39 rad、法線 $(1,1,1)/\sqrt{3}$ の平面反射を適用。
- **035 四元数Julia集合（3D断面）**：$z_0=(p_x,p_y,p_z,0.11)$、$c=(-0.34,0.62,0.18,-0.29)$ で四元数平方を最大19反復（bailout 5）。OpenVDB実体化比較の対象。
- **043 5次球面べき乗（回転反射面）**：Z極軸・17反復・bailout 4。5次球面べき乗の後に反復番号 $j$ ごとに回転する平面反射を適用。
- **052 5段周期曲面（時間変形つき）**：$F(u,v,w)=\cos(2.42u)+\cos(2.42v)+\cos(2.42w)+0.48\sin(2.42(u-v+w))$ を5段（$s_j=2.23^j$）で再帰評価。親パラメータ `morph_weight` と `morph_strength` により $j \ge K$ の後段のみ時間変形。

---

## 5. CVEXレイマーチ構造と背景充填

```text
/obj/SHADER_CITY
  ├─ PIXEL_POINT_LATTICE   (Python SOP: W×H 点群)
  └─ RAYMARCH_FRACTAL      (Attribute Wrangle: 距離場・レイマーチ・シェーディング → Cd / depth / AOV)
```

960×600 では 576,000 点を生成し、2×2 サブピクセル（2,304,000 本の一次レイ）を並列評価します。052では最大 570 ステップ・打ち切り距離 $t > 6$・`eps = max(0.00008, t * 0.00010)`・前進幅 `max(0.32*eps, 0.66*d)` を使用しています。主形状に外れたレイは、①静的コピーの空間折り返し（最大 164 ステップ）、②球状の起伏終端面（18回二分探索）の2段で背景充填しています。

---

## 6. シェーディング・間接光・鏡面反射検証

- 法線は中央差分（052では `e = max(0.00026, t * 0.00020)`）で計算。
- スペキュラは GGX・Smith $G_1$・Schlick Fresnel 近似。ソフトシャドウは6方向（各34ステップ）、間接光は半球8方向への1バウンス近似（最大36ステップ・距離上限 1.9）。
- ポリゴン球（Sphere SOP 20,480面）をWrangle第2入力へ接続し、`intersect()` で一次交差後に反射レイで距離場を再評価する鏡面テストを実施（Power 8 480×300で球面 18,601 サンプル中 2,546 が本体反射、009 320×200で 12,136 サンプル中 6,438 が本体反射）。球からの影・返り光・複数回反射は未実装です。

---

## 7. 時間変形の分離と32bit EXR AOV

052ではカメラの72姿勢（24fps・等速線形補間）を維持したまま、形状変形カーブのみ `morph_weight_new(f) = morph_weight_old(1 + (f - 1) * 0.25)` で再評価しました。

出力変換前の線形空間で以下の8種（32bit float ZIP lossless OpenEXR、72フレーム計 576 ファイル・約 3.04 GB）を出力し、`Beauty = BaseOther + Specular + Indirect + Atmosphere` の加算整合を確認しています。

- `beauty` / `specular` / `indirect` / `atmosphere` / `base_other`
- `depth`（光軸深度 $Z = (o-c)\cdot f + t(d\cdot f)$ 等） / `normal`（ワールド法線） / `matte`（R=主形状, G=背景コピー, B=終端面）

---

## 8. OpenVDBによる実体化（連続DEとナローバンド細分化）

Houdini の Volume Wrangle は Native Volume にも OpenVDB にも共通で動作します。実体化の品質を左右するのは「Volume か VDB か」ではなく、**① 0/1 の二値密度ではなく連続な距離推定値（DE）を直接書き込むか**、および **② 一様格子ではなく OpenVDB のスパース構造による多段ナローバンド細分化を行うか** の2点です（[OpenVDB 3作の作例](vdb.html)）。

```text
Stage 1 (vs=0.024): VDB → VDB Activate (Bounds) → Volume Wrangle (DE) → Deactivate far  [0.04s /   4.0 MiB]
Stage 2 (vs=0.006): VDB → VDB Activate (from S1) → Volume Wrangle (DE) → Deactivate far  [0.14s /  46.1 MiB]
Stage 3 (vs=0.002): VDB → VDB Activate (from S2) → Volume Wrangle (連続DE) → Deactivate  [2.18s / 600.4 MiB]
```

035（Frame 36 / 640×400 / Karma CPU 32 spp）で CVEX 前景マスクとの IoU を比較した結果：

| 035 OpenVDB 生成方式 | ボクセル幅 | アクティブ数 / 生成時RAM | 生成時間 | ポリゴン数 | CVEX前景 IoU |
| --- | --- | --- | --- | --- | --- |
| 1. 一様 320³ 二値Fog → SDF → Mesh | 0.0106 | 1.18M / 9.7 MiB | 0.36 秒 | 33.4万 | 95.02% |
| 2. 一様 320³ 連続DE直接評価 → Mesh | 0.0106 | 2.24M / 14.0 MiB | 0.16 秒 | 44.6万 | 97.89% |
| 3. 3段ナローバンド VDB → Mesh | 0.0020 | 145.4M / 600.4 MiB | 2.36 + 3.87 秒 | 1,673万 | 99.64% |
| 4. 同 3段ナローバンド VDB 直接Karma | 0.0020 | 145.4M / 600.4 MiB | 2.36 秒 | （変換なし） | 99.71% |

`vs = 0.002` は対象バウンディングボックス換算で `1204 × 996 × 887`（密格子なら float32 単体で 4 GB 超）に相当しますが、ナローバンド評価により **2.36 秒・600.4 MiB** で生成でき、シルエット一致率は **99.6% 超** に達します。検証用シーン（V01〜V03）は [VDB_Houdini.zip](downloads/VDB_Houdini.zip) として配布しています。

---

## 9. GLSL 8作の距離関数とVDB生成

[共通の HIP・Python と設定手順](https://jyouryuusui.github.io/mandelbulb_hip/downloads.html#glsl) を公開しています。配布版は固定カメラ・1サンプルの軽量 PNG と SDF 書き出し用です。以下は制作時の条件です。

Windows / Python 3.12 / ModernGL / OpenGL 4.3 で、共通の距離関数 `map(p)` を Fragment Shader（プレビュー動画：960×600 / 24fps / 4サンプル）と Compute Shader（長辺 176 サンプル → 無着色VDB SDF、207,300〜1,441,315面）の両方に利用しました。

| ID | 数式族 | 特徴 |
| --- | --- | --- |
| A01 | Mandelbox | 箱折り返し＋球反転＋毎段回転 |
| A02 | Inversion | 2F周期セル折り返し＋球反転 |
| A03 | Menger IFS | 円環16分割角度折り返し＋Menger軸ソート |
| A04 | Kleinian系 | 異方性ボックス折り返し＋球反転 |
| A05 | Folded IFS | 回転＋絶対値・軸ソート |
| A06 | 非対称 Power 7 | 緯度7S・経度7の別変調＋ねじれ |
| A07 | Box IFS | 水平2単位格子＋Y折り返し＋段差箱 |
| A08 | Radial IFS | 12分割角度折り返し＋半径cos変調 |

---

## 10. 実測時間・制約・参考文献

| 計測対象 | 条件 | 所要時間 |
| --- | --- | --- |
| Power 8 入門 HIP | 960×600 / 1フレーム / CVEX | 2.274 秒 |
| CVEX 10作 静止画 | 1152×720 / 1フレーム / CVEX cook | 28.27 〜 242.04 秒 |
| CVEX 10作 動画（72F） | 960×600 / 24fps | 400.34 〜 5,685.18 秒 |
| 052 0.25倍変形＋8 AOV（72F） | 960×600 / 576 EXR 書出込み | 1,695.96 秒 |
| GLSL 8作 動画（72F） | 960×600 / 24fps / 4サンプル | 51.94 〜 54.27 秒 |
| 035 3段ナローバンド OpenVDB 生成 | vs=0.002（実効 1204×996×887） | 2.36 秒（RAM 600 MiB） |
| 035 同 OpenVDB メッシュ Karma描画 | 640×400 / Karma CPU 32 spp | 37.74 秒 |

- 検証環境は Windows / Houdini 22.0.466 Indie のみです。別OS・別バージョン・Apprenticeでの動作は未確認です。
- CVEX の配布HIP 10点は別フォルダ展開後に 96×60・スレッド上限2で第1フレームの再描画を確認しています（計 45.874 秒）。

### 参考文献
- [Daniel White: The Mandelbulb](https://www.skytopia.com/project/fractal/mandelbulb)
- [Mikael Hvidtfeldt Christensen: Distance Estimated 3D Fractals IV](https://blog.hvidtfeldts.net/index.php/2011/09/distance-estimated-3d-fractals-iv-the-holy-grail/)
- [Hart, Sandin, Kauffman (SIGGRAPH 1989)](https://www.evl.uic.edu/news/1989/1989-07-01-1511/)
- [SideFX Docs: CVEX context](https://www.sidefx.com/docs/houdini/vex/contexts/cvex.html) / [Convert VDB](https://www.sidefx.com/docs/houdini/nodes/sop/convertvdb.html)
- [PBRT 4th ed.: Reflection Models](https://www.pbr-book.org/4ed/Reflection_Models/Dielectric_BSDF)
