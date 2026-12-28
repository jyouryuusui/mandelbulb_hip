# Houdiniでマンデルブロ3D：数式、直接描画、実体化、映像仕上げ

**技術資料｜2026-12-28｜Houdini 22.0.466 Indie / Windows**

[入門HIPを使った体験記事](https://jyouryuusui.github.io/mandelbulb_hip/learn.html) では、カメラや数式を変えた例と変更手順を紹介しています。絵を見ながら試した後で、ここにある式と照らし合わせてみてください。

## 作品別の最初の一手

作業用コピーを開き、元の画角のまま変更前後を比較します。052は第72フレームで親ノードのパラメータを調整し、ほかの作品は第1フレームで `/obj/SHADER_CITY/RAYMARCH_FRACTAL` 内の1行を変更します。

- [002　縦穴を横切る壁の向きを変える](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=002#recipes)　0.21 → −0.35
- [009　薄い膜から、奥の光を探す](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=009#recipes)　0.46 → 0.24
- [010　らせんを逆向きに巻く](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=010#recipes)　1.35 → −0.8
- [017　ねじれをほどき、通路の奥を見せる](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=017#recipes)　0.47 → 0.08
- [018　小さな回転を12回重ねる](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=018#recipes)　0.065 → 0.16
- [019　谷底をなだらかにする](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=019#recipes)　0.22 → 0.03
- [033　赤い塊のひだをほどく](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=033#recipes)　0.39 → 0.09
- [035　四次元の形を、違う位置で切る](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=035#recipes)　0.11 → 0.32
- [043　5乗の世界を6乗にする](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=043#recipes)　5 → 6
- [052　時間による変形だけを止める](https://jyouryuusui.github.io/mandelbulb_hip/learn.html?work=052#recipes)　1 → 0

## まず結論：Houdiniで何をするのか

マンデルブロの細部を最初からメッシュに変換すると、細い稜線と穴を同時に保持するには非常に高密度の3D格子が必要になります。一方、距離関数をレイ上で直接評価すれば、視点付近の細部から遠景まで描ける可能性があります。欠点は、そのままでは一般的なSOPのポリゴン、USDプリミティブ、Karmaマテリアルではないことです。

| 経路 | 計算単位 | 出力 | 適した用途 |
| --- | --- | --- | --- |
| SOP / CVEX（Attribute Wrangle） | 画像の画素とサブピクセルレイ | RGB、深度、マスク、独自AOV | 高情報密度のショット、構図、カメラ移動、数学的変形 |
| Volume VOP / Volume Wrangle → Convert Volume → VDB | 3D格子のボクセル | メッシュ、SDF | SOP編集、物体との接触、USDへの持ち込み |
| GLSL | GPU画素とComputeボクセル | 画像と有限範囲のVDB | 各公式の高速な探索、生成範囲を絞った立体化 |

今回は三経路を別々に実装しました。同一画素、同一レンダラー、同一品質と仮定した速度比較ではありません。Mantra/Karmaによる完成画像と、SOP内で直接算出したRGBを区別します。

## 2Dから3Dへ：標準Power 8 Mandelbulb

![標準Mandelbulb Power 8の試作](assets/technical/01_power8.webp)

[標準Power 8の入門HIP・再描画コード・参考画像（ZIP約0.33 MB）](downloads/Mandelbulb_Power8_reader_sample.zip)。既存同一環境での960×600再描画は3.201秒、参照PNGとSHA-256が一致しました。別PCでの一致は未検証です。



通常の複素数Mandelbrot集合では、評価点を複素数 c として z₀ = 0、zₙ₊₁ = zₙ² + c を繰り返し、有限回の反復で発散したかを調べます。三次元版は、複素数の平方をそのままコピーしたものではありません。球面座標における角度と半径の変換を使って、三次元のべき乗に相当する写像を定義します。

今回の基準HIP `01_Power8.hip` は、Y軸を極軸とする以下の式です。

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

基準の直接描画では、反復中に r > 3.5 なら脱出、最大13反復。スカラーの距離推定補助量 dr を次のとおり更新します。

```math
d_{r,0}=1,\qquad d_{r,n+1}=p r^{p-1}d_{r,n}+1,
\qquad D(c)\approx\frac{r\log r}{2d_r}.
```

VEX側の説明用抜粋は以下です。原点の除算を避け、acosの引数を丸め誤差から保護しています。r = 0 では r⁸ = 0 なので最初の更新は z₁ = c です。

```c
float bulb_de(vector c)
{
    vector z = 0;
    float dr = 1;
    for (int j = 0; j < 13; j++) {
        float r = length(z);
        if (r > 3.5) return 0.5*log(r)*r/max(dr, 1e-5);
        float theta = acos(clamp(z.y/max(r,1e-7),-1,1));
        float phi   = atan2(z.z,z.x);
        dr = 8*pow(r,7)*dr+1;
        z = c + pow(r,8)*set(sin(8*theta)*cos(8*phi),
                             cos(8*theta),
                             sin(8*theta)*sin(8*phi));
    }
    return 0;
}
```

有限回の反復で脱出しない点に返す0は、数学的に厳密な面までの符号付き距離ではありません。角度変形を含む場合、drも完全なヤコビアンのノルムではないため、距離推定値が常に安全な下界とは保証できません。

Powerを大きくしただけでは情報量が単調に増えるわけではなく、微細構造の頻度、主形状の読みやすさ、正面から見える穴、ステップ数を同時に確認する必要があります。比較時は、極軸、atan2の引数順、初期値、判定の前後、bailoutを一致させます。

## 距離場を組み合わせ、建築のような空間を導く

以下では D < 0 を内部とする近似場を用います。Boxの半サイズ b に対する符号付き距離は

```math
v=|q|-b,\qquad
B(q,b)=\|\max(v,0)\|+\min(\max(v_x,v_y,v_z),0).
```

で定義します。2点 a, b のカプセルの距離は

```math
C(q;a,b,R)=\|q-a-(b-a)\,\mathrm{clamp}((q-a)\cdot(b-a)/\|b-a\|^2,0,1)\|-R.
```

です。和集合を min(A,B)、共通部分を max(A,B)、差を max(A,−B) で構成します。これらは符号と境界を組み合わせる方法であり、全域で厳密な距離を保証するものではありません。

折り返しには繰り返しセルを作る `frac(x)=x-floor(x)` や `abs(x)` を使います。

```text
cell(q,s) = 2*abs(frac((s*q+1.5)/3)-0.5)
```

sを反復ごとに増やすと、小さなセルが主形状の内側に現れます。この繰り返しと、局所的な回転・ずらし・曲げを組み合わせることが、100作を同じPower 8の回転違いにしないための要点でした。

## CVEX作品ごとの数式

以下のパラメータは、今回の背景充填版AOV用に保全された各 `*_original.vfl` の有効分岐を対象にしています。他の試作分岐は最終形状に混ぜません。Rₓ、Rᵧ、R_z は各軸の回転行列、角度はradです。AOV用コードは元レンダー式に成分記録を追加したもので、主形状を変えるための別作品ではありません。

### 002 The Shear Descent：剪断と多尺度の空洞

![002 中間フレーム](assets/stills/002.webp)

[作品動画・HIPの詳細](works/002.html)


球面べき乗ではなく、箱集合と6段の周期的な切欠きです。

```text
q.x = p.x + 0.21*p.z + 0.10*sin(3.2*p.y)
q.y = p.y + 0.22*p.z
d0 = B(q, (1.34,1.25,1.65))
k0 = 1
r = cell(q,k)
slot = min(max(r.x-0.36,r.y-0.31),
           max(r.y-0.34,r.z-0.41),
           max(r.x-0.45,r.z-0.34))
d = max(d,-slot/k)
k *= 2.73; q = Rz(0.075)*q
```

反復後、中心が深さとともに移る箱を除去します。

```text
drop = B(p-(0.18+0.15*sin(3*p.z), -0.21+0.24*p.z,0),
         (0.26,0.61,2.2))
D = 0.85*max(d,-drop)
```

大小同じ方向に並ぶだけの格子を避けながら、奥へ続く切断面を出します。剪断・回転・関数の合成により値のスケールが変わるため、最後の0.85は保守的に進む調整値であり、数学的な安全係数の証明ではありません。

### 009 Travertine Weave：多解像度gyroidと層の開口

![009 中間フレーム](assets/stills/009.webp)

[作品動画・HIPの詳細](works/009.html)


近似gyroid場を用いて曲面を作ります。

```math
G(x,y,z)=\sin x\cos y+\sin y\cos z+\sin z\cos x.
```

q.x に 0.25 sin(1.8p.z) + 0.10p.y、q.y に 0.17p.z − 0.11 cos(2p.x) を加え、Z軸 −0.51 radだけ回します。初期は s = 4.15、z = q ⊙ (1.02,1.26,0.89)。楕円外殻と周期面の共通部分を取ります。

```text
core = 1.12*(length(q/(1.9,1.18,1.63))-1)
width = 0.46+0.12*sin(1.74*p.z+0.85*p.x)
sheet = (abs(G(s*z))-width)/(2.25*s)
d = max(core,sheet)
```

4段で `z=Ry(-0.21)*Rz(0.12)*z; s*=2.61` とし、`d=max(d,-(abs(G(s*z))-(0.56-0.045*k))/(2.65*s))` で孔を細分化。さらに半径0.29と0.20の2本のカプセルの和を差し引き、`D=0.61*max(d,-min(entry,fork))` とします。

Gyroidの三角関数値は距離そのものではないので、狭い孔では評価ステップ上限や停止閾値の影響を受けます。初稿で岩窓が見えたり消えたりしたのは、このような場とマーチの組み合わせの問題でした。

### 010 The Coiled Sluice：三葉の螺旋

![010 中間フレーム](assets/stills/010.webp)

[作品動画・HIPの詳細](works/010.html)


pの断面中心を `(0.16*sin(2.7z), 0.12*cos(2.3z))` だけ移し、Z軸まわりに1.35z回転します。断面極座標 a = atan2(q.y,q.x)、r = length(q.xy) に対して

```text
r0 = 0.65+0.10*cos(3*a)+0.067*sin(2.6*q.z)
shell = max(abs(r-r0)-0.218, abs(q.z+0.10)-1.57)
hel = abs(sin(6*a+14*q.z))
ch  = abs(sin(3*a-6.1*q.z))
cut = max(hel-0.41,(r-r0)*sin(3*a+2*q.z)-0.081)
d = max(shell,-0.041*cut)
```

角度方向・軸方向・断面方向を `v=(2.20a,2.61q.z,10(r-r0))*k` と正規化し、v を最近傍セルへ折り返して5段の切欠きを作ります。kは2.73倍ずつ。最後にchによる細部を合成し0.73倍します。トンネルを見せるカメラは、形状の中心ではなく実際の開口軸を基準に修正しました。

### 017 Torsion Forum：ひねった再帰立方体と可変断面

![017 中間フレーム](assets/stills/017.webp)

[作品動画・HIPの詳細](works/017.html)


基礎となる `towers(q)` は、外殻 `B(q,(1.19,1.01,2.28))` から6回の3倍スケールの十字型の切欠きを差し引く場です。各段はY/Z方向に0.09/0.075 rad回転します。

```text
q = Rz(0.47*sin(1.8*p.z)+0.12*p.z)*p
r = length((q.x,0.83*q.y))
a = atan2(0.83*q.y,q.x)
tunnel = r-(0.53+0.12*cos(4*a+0.64*q.z))
s = (1.12*(q.x+0.12*sin(3.4*q.z)),1.13*q.y,1.09*q.z)
d = max(towers(s),-tunnel)
D = 0.68*max(d,-B(q-(0.22,-0.13,-0.67),(0.25,0.55,0.28)))
```

元の別分岐にはPower8との和集合もありましたが、最終採択分岐では使っていません。ねじれた大/中/小の空間が主題です。

### 018 The Fault of Mirrors：箱折り畳み・球反転・縮尺

![018 中間フレーム](assets/stills/018.webp)

[作品動画・HIPの詳細](works/018.html)


Mandelbox系に近い12反復です。初期座標はZ軸0.28 rad回転の後、q.yに0.24 sin(1.4p.z)を加えます。z₀=q、dr=1。

```text
z = 2*clamp(z,-1,1)-z
f = clamp(1/max(dot(z,z),0.001),1,4)
z = Ry(0.065)*(f*z)
dr *= f
z = -2.22*z+q
dr = 2.22*dr+1
```

12回後に `d=(length(z)-1.35)/max(abs(dr),1)` を用います。さらに箱外殻と、曲がった細い通路・斜めの窓の差を組み合わせ、0.58倍で返します。反転の中心付近は値が大きくなりやすく、除算の下限と倍率上限が重要です。

### 019 Archive of Ledges：棚状の谷と周期切欠き

![019 中間フレーム](assets/stills/019.webp)

[作品動画・HIPの詳細](works/019.html)


q.y に `0.22*sin(1.43*p.z)+0.12*p.x` を加え、箱を形成。谷の広がりを三角関数で変え、floorによって棚状の段差を作ります。

```text
base = B(q-(0,-0.48,-0.61),(1.49,0.64,2.22))
x = q.x+0.30*sin(1.72*q.z)
mesa = 0.22+0.26*abs(x)+0.13*floor(4*min(abs(x),1.4))
ravine = max(abs(x)-(0.50+0.12*cos(2.1*q.z)),-q.y-0.61)
d = max(base,-ravine)
d = min(d,max(base,q.y+mesa+0.17*cos(2.4*q.z)))
```

初期k=1.08、6段でqをY方向0.19i rad回した座標と異方性(1.09,1.72,0.92)から周期構造を足し、kを2.86倍します。最終は0.61d。意図した「都市感」は手前の構造が小さな棚へ分岐する形で発生し、単にビルを散布したものではありません。

### 033 Axis Fold：4次の歪んだ球面べき乗

![033 中間フレーム](assets/stills/033.webp)

[作品動画・HIPの詳細](works/033.html)


極軸はZ軸、z₀=0、最大18反復、bailout 4。p=4に対して角度自体を変形します。

```math
a=4\theta+0.60\sin(2\phi+0.3j)\sin\theta,
\quad b=4\phi+0.95\cos\theta\sin\theta
```

```math
u=r^4(\sin a\cos b,\sin a\sin b,\cos a),\quad
q=R_x(0.39)u,\quad
q\leftarrow q-2\min(0,q\cdot n)n,
\quad n=(.57735,.57735,.57735).
```

z = q + c、dr ← 4r³dr × 1.18 + 1、脱出時0.5r log(r)/dr、未脱出時−0.00022。反射平面、球面べき乗、角度変形が組み合わさるため単純なPower 4とは違います。赤漆器を思わせる光沢の採択は装飾の追加というより、幾何学的な曲面を照明で読ませるための判断でした。

### 035 Quaternion Palimpsest：四元数Juliaの三次元断面

![035 中間フレーム](assets/stills/035.webp)

[作品動画・HIPの詳細](works/035.html)


3D評価点 p の第4座標を0.11に固定します。実数部は x です。

```math
z_0=(p_x,p_y,p_z,0.11),\qquad
c=(-0.34,0.62,0.18,-0.29).
```

```math
(x,y,z,w)^2=(x^2-y^2-z^2-w^2,\ 2xy,\ 2xz,\ 2xw).
```

19回まで z ← z² + c。各段のdrは2 max(r,10⁻⁶)倍で、r>5なら0.5r log(r)/max(dr,10⁻⁷)を返します。未脱出時は−0.00016。上のPower8とは異なり、cが各評価点によって変わらないJulia型です。3D格子への実体化比較もこの作品で行いました。

### 043 Pentagonal Drift：5次べき乗と回転する反射平面

![043 中間フレーム](assets/stills/043.webp)

[作品動画・HIPの詳細](works/043.html)


z₀=0、最大17反復、bailout 4。Z極軸の `u=5θ+0.55 sin(2φ)sinθ, v=5φ` から `q=r⁵(sin u cos v, sin u sin v, cos u)` を求めます。段ごとに折り返し面の向きと高さを変えます。

```math
n_j=\operatorname{normalize}(\cos(0.61j),0.64,\sin(0.61j)),
\quad h_j=q\cdot n_j-(0.04+0.015\cos j),
\quad q\leftarrow q-2\min(h_j,0)n_j.
```

z ← q+p、dr ← 5 max(r,10⁻⁸)⁴dr×1.28+1。脱出時0.47r log(r)/dr、未脱出時−0.0002。元の緑・金の配色を残し、別のPBR風評価を混ぜることで質感を整えました。反射平面を一定にすると生じなかった曲線的な反復が主な見どころです。

### 052 Riven Continuum：5段の周期曲面と時間変数

![052 中間フレーム](assets/stills/052.webp)

[作品動画・HIPの詳細](works/052.html)


これは球面座標のべき乗ではなく、周期面を再帰的に変形しながら、主稜線の近傍に細部を残す場です。

```math
F(u,v,w)=\cos(2.42u)+\cos(2.42v)+\cos(2.42w)+0.48\sin(2.42(u-v+w)).
```

初期は `q₀=Rz(0.47 sin(0.82 p.z)+0.24 p.y)*p`、s₀=1。morph_weightをm、morph_strengthをA、morph_first_iterをKとします。各段 j=0…4 の稜線場は

```math
d_j=\frac{|F(q_j)|-[0.38-0.038j+
\mathbf{1}_{j\ge K} A m\,0.10\sin(1.13p_z+0.59j)]}{8s_j},
\quad s_j=2.23^j.
```

0段を親 d₀ として保持し、j>0 の追加構造は

```math
D_0=d_0,\quad
D_j=\min\left(D_{j-1},\max(d_j,|d_0-0.035|-0.055/\sqrt{s_j})\right).
```

座標を回転、拡大、平行移動します。m′ = 1[j ≥ K−1]Am として

```text
q[j+1] =
  2.23*Rx(0.19+0.08*j+0.11*m'*sin(0.63*j+1))*q[j]
  + (0.44,-0.63,0.81)*sin(0.57*j+1)
  + m'*(0.065,-0.047,0.080)*cos(0.77*j+1)
D = 0.54*max(D4,0.68*(length(p*(0.53,0.64,0.47))-1.35))
```

A=m=0 とした対応する `field_static()` が背景に使われます。主たる稜線は固定されますが、後段の幅、回転、座標の変化で内側の開口は実際に動きます。法線のみのノイズ、フレーム補間、カメラ移動だけではありません。

## CVEXの実行構造：画素ごとにレイを進める

![DOF前後の比較](assets/technical/10_dof_comparison.webp)



VEXは言語、CVEXは実行コンテキストです。今回の直接描画はHoudiniのSOPに置いたAttribute Wrangle（Run Over: Points）で、画像の各画素を独立計算する方式です。

```text
/obj/SHADER_CITY
    PIXEL_POINT_LATTICE       Python SOP; W×H points
       ↓
    RAYMARCH_FRACTAL          Attribute Wrangle; Run Over Points
       → Cd / depth / surface_hit / bg_geometry_hits / bg_relief_hits
       → AOV版では線形色・スペキュラ・間接・法線・Z・マットも格納
hython → cook → point attributes → PNG/PFMまたはOpenEXR
```

960×600では576,000点を生成します。点番号から x=ptnum%W、y=floor(ptnum/W) を算出し、それぞれ4サブピクセルで評価するため一次レイは1フレーム当たり2,304,000本です。二次レイの数は一次ヒットに依存します。

- `campos` と `target` はカメラ位置・注視点、`lensfov` は垂直画角（度）。
- OBJCAMを追加しても、このWrangleの方向計算が自動で置換されるわけではありません。
- カメラ前方 F=normalize(target−campos)、右 R=normalize(F×(0,1,0))、上 U=R×F。特異姿勢（上方向が平行）は回避するか基準軸を切り替えます。

```math
u=2(x+\delta_x)/W-1,\quad v=1-2(y+\delta_y)/H,
\qquad r=\operatorname{normalize}\left[F+\tan(\mathrm{fov}/2)(uR\,W/H+vU)\right].
```

サブピクセルオフセット δ は0.25/0.75の2×2。サンプルごとにt=0から近似距離Dを評価します。052では最大570ステップ、t>6の主形状追跡を打ち切り、`eps=max(0.00008,t*0.00010)`。D<epsならヒット、そうでなければ `t += max(0.32*eps,0.66*D)` と進みます。

```c
for (int i=0; i<570; ++i) {
    vector p = cp + rd*t;
    float d = field(p);
    float e = max(0.00008, t*0.00010);
    if (d < e) { hit=1; break; }
    t += max(e*0.32,d*0.66);
    if (t>6) break;
}
```

これは052本番式に対応する簡約抜粋です。基準Power8の180ステップ、閾値max(0.00013,t×0.00036)、歩幅0.76、距離16上限とは異なります。他の作品も個別チューニングされています。長い最大ステップによって確実に全孔を発見できるわけではなく、距離推定誤差、丸め、有限予算の偽穴や不連続が起き得ます。

### 巨視的シルエットと微細構造の判定

近くの表面を追跡していると1画素に複数の深さクラスが混在します。色は4サンプルを線形で平均してトーンマッピングします。primary hit数は0〜4、背景の種別もサンプルごとに記録します。解像度と閾値を変えた際、同じ画面位置の色だけでなくヒット数、法線・深度を併せて比較します。

## 背景を数学的な形状で充填する

通常の環境色だけだと遠方が空白になります。背景充填版は、場の反復コピーとレリーフを別の二段処理で描画します。

052の実装は、ワールド座標を低周波の正弦波でずらしてcellで除し、Y軸方向に回転し、折り返しセルに収めます。

```text
u = (p+(0.24*sin(0.67*p.z),0.21*sin(0.53*p.x+0.37*p.z),
         0.23*sin(0.69*p.y)))/cell
q = rotate(u,angle)
x = q/3.2+(0.27,0.43,0.19)
bgcoord = (2*abs(frac(x)-0.5)-0.5)*3.2
bgraw = cell*field_static(bgcoord)
```

主形状に当たらなかったレイについて、球の外側の有限レンジで背景コピーを164ステップまで探索。探索で当たらなかったレイは、反復由来の起伏を持つ球状の終端面に18回の二分探索で当てます。これは数学的に無限遠まで真のフラクタルを厳密に評価する方法ではありません。近景/背景コピー/終端面の3クラスを分離しています。

052の背景ではrad=7.4、cell=1.12、angle=1.168、背景追跡は0.0022×cellを閾値とし、0.47Dをclampして進めます。終端面の半径はrad+2.4cell+0.78、起伏を±0.56内に抑えて二分探索の括弧を確保する設計です。深度と世界座標を持つので、単色背景や画面に貼った絵とは異なります。背景が大きく変化しないよう、052の時変変数を背景に適用していません。

## シェーディング：暗部、曲面、スペキュラを分離する

法線は中央差分で求めます。分母2eは正規化時に相殺します。

```math
n=\operatorname{normalize}(D(p+e\hat{x})-D(p-e\hat{x}),D(p+e\hat{y})-D(p-e\hat{y}),D(p+e\hat{z})-D(p-e\hat{z})).
```

052の主形状法線では `e=max(0.00026,t*0.00020)`。微細なノイズは法線の接線方向に加え、振幅は052で0.025です。金属・石・白い曲面でノイズ量を分け、質感の色だけが粒状化しないようにしています。

### GGX・Smith・Schlick

多くの本番PBR風ルックでは、半角ベクトル h=normalize(l+v)、ラフネスρ、α=ρ²、a₂=α² として

```math
D_{GGX}=\frac{a_2}{\pi[(n\cdot h)^2(a_2-1)+1]^2},
\quad G_1(x)=\frac{2x}{x+\sqrt{a_2+(1-a_2)x^2}},
\quad F=F_0+(1-F_0)(1-v\cdot h)^5.
```

F₀=mix(0.04,base,metal)。BRDF×cos項は

```math
\left[\frac{(1-F)(1-\mathrm{metal})\,\mathrm{base}}{\pi}+
\frac{F D_{GGX}G_1(n\cdot l)G_1(n\cdot v)}{\max(10^{-4},4(n\cdot l)(n\cdot v))}\right](n\cdot l).
```

052ではラフネス0.22〜0.37、metal=0。地の色は暖色の(0.78,0.71,0.59)から寒色の(0.43,0.54,0.61)をバンドノイズで補間します。反射方向の環境近似、視線角による光沢色（周期位相差の薄膜風近似）、環境拡散を足しています。この薄膜風表現は光学的に校正された薄膜干渉モデルではありません。

### ソフトシャドウと一段の間接光

052ではキーライトを中心方向と半径0.18の広がりを持つ6方向に分け、各方向に34ステップまでの遮蔽追跡を実行します。サンプルの最小 `distance/(radius*t)` から軟らかさを近似。8方向の半球分布は黄金比による位相と `sqrt((j+0.5)/8)` の半径を使います。

バウンス先の交差、法線、基礎色、入射直射光、exp(−0.38t)の距離減衰を評価し、base×(1−metal)×0.145で場の色へ足す方式です。二次レイ上限36ステップ、最大距離1.9。これは実際に距離場へ二次レイを飛ばす一段の近似であり、完全なパストレーシング、厳密なエネルギー保存、相互反射の解決とは言えません。

表面の距離による大気色の混合はhaze=1−exp(−0.112 max(0,t−0.26))、色へ混ぜる重みは0.74haze。Karmaの体積積分ではありません。原画の画作りに必要な見え方を設計するための別方式です。

### 物理ジオメトリとの反射試験

![標準Power 8での鏡面比較](assets/technical/mirror_power8_compare.webp)



標準Power8と009の鏡面球試験ではSphere SOPの20,480ポリゴンをWrangleの第2入力へ接続し、VEX intersect()で球の一次交差を解きました。球が距離場の主形状より手前のとき、球法線から反射方向 R=I−2(I·N)N を求め、距離場を再評価します。

| 試験 | 球面一次サンプル | 本体反射 | 背景コピー/終端面 | 環境のみ |
| --- | ---: | ---: | ---: | ---: |
| Power8 480×300 | 18,601 | 2,546 | 0 / 0 | 16,055 |
| 009 320×200 | 12,136 | 6,438 | 5,054 / 644 | 0 |

球以外の画素は対照と一致、再読込で画像ハッシュとヒット数も一致。通常のKarma材質に距離場が自動登録されたわけではありません。球から主形状への返り光・球による影・複数回反射は未実装です。

## アニメーション：形状の時間とカメラの時間を独立に

比較のA/B/Cは、A＝距離関数に時変を入れた形状変位、B＝カメラ移動主体、C＝一次距離場を固定した法線変化です。Cは形状を変形したと表記してはいけません。大枠を残す要望に対し、052はBのカメラに実形状変位を追加しました。

カメラは72フレーム、24fps、3秒のプラン。保存された位置キーのlinear()で、意図的なイーズイン/イーズアウトを排除しました。速度を一定に見せるためには座標差だけでなく軌跡の弧長も判断します。

### 052の0.25倍速版

![052の固定カメラによる形状変化の確認（本番前の対照）](assets/technical/052_morph_fixed_camera.webp)



依頼に応じ、カメラの72フレームの位置・注視点・画角は完全に維持し、`morph_weight`だけを旧曲線の小数フレーム時刻で評価し直しています。

```text
camera_new(f) = camera_old(f)
morph_weight_new(f) = morph_weight_old(1 + (f-1)*0.25)
f = 1..72
```

画面の再生速度を変えるリタイムではありません。Houdiniの曲線をサンプリングし、実際の場を全フレームで再計算。3秒で旧曲線の約0.75秒分に相当する変化となります。旧版の周期が閉じる場合でも、新版を強制ループにしていません。

| 052の版 | 画像 / fps / 長さ | 72フレーム計測 | 確認 |
| --- | --- | ---: | --- |
| 初期形状変形つき本番 | 960×600 / 24 / 3秒 | 3,202.102秒 | 近接異常・背景miss 0 |
| 変形速度0.25倍（新規AOV付き） | 960×600 / 24 / 3秒 | 1,695.959秒 | 全カメラ姿勢一致、近接異常・背景miss 0、8AOVの出力・読み戻し |

条件・出力内容の異なる時間を速度性能の比較にはしません。AOV付きの新規版は576 EXR、総3,036,157,698 byte。全デコード検査と5フレームの目視確認を実施。最終選定は別工程で、18カットの54秒確認動画に対する052のみの差替え候補です。

## 深度・AOV：色変換前に必要な素材を出す

初期のPFM `depth` は一次ヒットしたサブピクセルのレイ距離tの平均値、miss=-1です。カメラの光軸深度Zとは異なります。

```math
Z=(o-c)\cdot f+t(d\cdot f).
```

o=レイ原点、c=カメラ位置、d=レイ方向、f=カメラ前方向。ピンホールの原点がカメラ位置と同じなら最初の項は0。画面端ではcosが小さく、tをそのままZに使うと合成順序が不正確になります。

AOV版では各サブピクセルで正方向Zを算出・保持し、画素平均の前後関係を明確にしました。32bit float OpenEXR（ZIP lossless）を8種類に分けます。これはKarmaの標準AOVではなく、カスタムレイマーチで実際に計算した成分です。

| AOV | 内容 | 合成での役割 |
| --- | --- | --- |
| beauty | 出力変換前の線形RGB、Alpha 1 | 基準。下記4成分の和 |
| specular | GGX・環境反射近似・Phongなど実計算 | 鏡面・稜線の調整 |
| indirect | 明示的二次レイの拡散バウンス | 返り光の調整 |
| atmosphere | 距離に応じる色混合の加算成分 | 空間の色調 |
| base_other | Beautyから上記3成分を引いた非スペキュラ残差 | 直接拡散・環境拡散・装飾・リム等 |
| depth | 近接サブピクセルのZ、Zmean、RayLength、ZForeground/ZBackground | DOF・霞・合成 |
| normal | 符号付きワールド法線XYZの平均 | 面向き調整 |
| matte | R=主形状 / G=再帰背景 / B=終端レリーフ、計1 | クラス別マスク |

```text
Beauty = BaseOther + Specular + Indirect + Atmosphere
```

Beautyに各成分を足すと二重計上です。matteはCryptomatteでなく、法線も表示用カラーではないのでカラー管理の対象外です。フレームごとの出力は32bitで書き戻し、全チャンネルを再読込しビット一致を確認する構成です。元PNG/マスクとの比較では平均画素誤差≤0.02/255、4/255超の差の画素≤0.05%、マスク差≤0.01%を監視基準としました。

### カラー管理とDaVinci Resolve

元PNGは、002/016/043では単純clamp後の1/2.2乗、他8作品は以下のACES風近似曲線と1/2.2乗を適用したRGBです。正式なACES ODT・ACEScgと同一ではありません。

```math
c' = \mathrm{clamp}\left(\frac{c(2.51c+0.03)}{c(2.43c+0.59)+0.14},0,1\right)^{1/2.2},
\quad c=\max(c,0).
```

Resolveでは24fpsの連番、Fusionで同じ色管理の4素材Add、色変換前にGain/Color Correct、最後に元の表示曲線を再現してグレーディング。Depth/normal/matteは変換しません。019のネイティブResolveパイロットではAOV合成・表示と書き出しを試験済みです。18カットの選定動画は各CVEXリファレンスとGLSLのプレビュー動画を利用した比較用で、全カットAOV再合成済みの最終マスターではありません。

DOFを単一の色と深度のポスト処理で作る場合、前景に隠れた色・逆側の面は存在しません。大きなボケに必要な被写界深度は、レイ原点を絞り上でサンプリングして再計算するか、実体化後にKarmaカメラで行う別手法です。PFMを単純にZへ読み替えないことが重要です。

## 実体化：Volume / OpenVDB / Solaris

CVEXレイマーチはメッシュ不要ですが、他のアセットとの接触や物理的影・反射のためにはサーフェスが必要になります。一つの手段は距離場を一定間隔でサンプリングし、等値面を抽出した上で符号付きレベルセットを作り直すことです。

```text
Dense Volume / Volume VOP or Volume Wrangle
    → Convert Volume (iso)
    → VDB From Polygons (surface SDF)
    → optional VDB Smooth SDF
    → Convert VDB (polygons)
    → Normal / SOP編集
    → SOP Import / Solaris
```

注意：Density FogとSDFの「0」は同じ意味ではありません。0を外部にも配置した場をそのままFog→VDB→等値0で抽出すると、外周の計算箱まで出る場合があります。

### 比較試験

![035のVDBによる有限格子化の比較](assets/technical/035_vdb.webp)



先行のClassic Power8の同じ218³格子、16反復、bailout 3.5、Box Size 3.25で、以下を確認しました。

| 方式 | primitive数 | 観察 |
| --- | ---: | --- |
| Dense Volume から等値面0 | 205,741 | x/y/zの最大範囲約±1.09 |
| 単純VDB化後、等値面0 | 548,394 | 外周計算箱約±1.63まで拡張 |
| 上記の等値を+10⁻⁶ | 239,586 | 外周消失、元面数とは違う |
| MB3D HDA Classic Direct Mesh | 205,741 | 面数とログ精度でBBox一致 |

ノードを増やせば精度が上がるということではありません。密グリッドとVDBのサンプリングと等値抽出は条件を明示しないと比較になりません。HDAのClassicモードは内部正の0.015、外側負という符号規約を持ち、既存の直接描画の非脱出0とは異なります。別々の演算を同一の値として扱いません。

035の四元数Juliaでは、320³・ボクセル幅0.010625、480×300、Karma CPU16サンプル、霧/DOFなしで同視点のCVEX参照画像との開口近傍マスクIoUを比較。

| 035の表面 | IoU |
| --- | ---: |
| Denseの中点メッシュ | 90.06% |
| Fog VDB等値面 | 85.81% |
| Fog→SDF→等値面 | 82.38% |
| SDF直接 | 83.89% |

元CVEXは数学的な真値ではありません。ただしこの視点でVDB変換した面は細い縁・開口が減り、SDF化だけでは未観測の細部を復元できないことが分かりました。別の試験でSolaris/Karmaの体積影は物体の位置変更によりRGBが変わることを確認しましたが、全都市の直接画と同じルック・影・霧を再現したものではありません。

Gaussian再構成を12周回＋4近接視点の位置・法線・色から試し、未使用の2近接視点で独立CPU投影のマスクIoU97.66%、97.55%。細線はにじみ、Karma XPUのCPU経路の投影差は原因未特定、OptiXは未検証です。単純にGaussian化すべきと断定しません。

## MB3D_CVEX：6つの式を混ぜるHDA

別実装の `MB3D_CVEX` は、Mandelbulb3Dの設定構造を参考に、Volume VOPで式を評価するHDAです。7種類の参照元対応、2派生式を実装し、500ファイルの索引のうち493は参照のみです。すべてのMB3D公式を移植したものではありません。

1. 座標 q=(P−fractalcenter)/zoom を回転。通常はz₀=q、c=q。Julia Modeならcを固定します。
2. Formula 1〜6の順に各カウントだけ実行し、0は飛ばす。末尾はRepeat From Slotへ戻る。
3. maxiterを1〜256に制限。miniter前・後のbailout規則とinf/NaNへの保護を持ちます。
4. 反復のタイプによりlogarithmic DEかrad/drを選び、外側正／内部−10⁻⁶を基本とし、zoomとdescale、surfacebiasで調整します。
5. Escape occupancy・iterations/maxiter・orbit trapのような場も切替可能。これらは距離場ではなく、等値面を取ると別の形状になります。

主な実装式の特徴は、球面べき乗（IQ Bulb系、軸順や角度を個別制御）、回転・四面体的折り畳み後の平方（PineTree型）、sinh軸変形、箱/球fold、丸めたfoldからの球面平方、XY平面のMandelbrotを厚みで制限する派生です。公式の機械語やソースを無条件で配布するのではなく、実装と数学的な対応を区別しています。

入力にzを入れるタイミング、bailoutの前後、方位角atan2(x,z)、Julia時のdrの定数項などはClassicと通常モードで異なります。Python独立計算の960点のIQ占有値一致、9モードのcook、SDF内外符号、Classicの205,741面は確認済みですが、native MB3Dの距離推定・軌道の全件一致・レンダラー互換・プリセットM3P読込は未実証です。

## GLSLで描くフラクタルとVDBの生成

A01〜A08の8作品では、GPU上で実行するシェーダー言語GLSLを使いました。画像を描くときも、Houdiniで立体を作るときも、同じ関数 map() で形状を定義しています。制作環境はWindows、Python 3.12、ModernGL、OpenGL 4.3、NumPy、Pillow、SciPyです。

```text
form.glsl: map(p) / orbit trap
 ├─ Fragment Shader → raymarch → RGB → display map
 └─ Compute Shader → voxel array → Houdini Volume → VDB SDF
```

HDAのIteration Scale、Fold Radius、Twist、Iterationsは共通の式へ渡されます。Crop、Iso Level、Longest Axis Samplesは立体化の追加パラメータです。同じmap関数であっても、有限格子の境界を人工的に閉じ、等値抽出と再構築をするため、画像の全細部とVDBは一致しません。

### 8種の有効式の違い

下表は保全した `form.glsl` の各modeの式を説明用に整理しています。Fold RadiusをF、Iteration ScaleをS、Twistをτ、drを縮尺量と表します。

| ID / モチーフ | 数式族 | 代表反復と距離推定の特徴 |
| --- | --- | --- |
| A01 Alloy | Mandelbox | z=2clamp(z,−F,F)−z、k=−1.85S/clamp(z·z,.25,1)、回転後kz+p、dr←\|k\|dr+1、D=(\|z\|−3)/dr |
| A02 Porous Reef | Inversion | zを2Fの周期セルへ折り返し、k=1.32S/max(z·z,10⁻⁵)、回転、D=.32(\|z.yz\|−.116)/dr−.00015 |
| A03 Helix | Menger | 円環座標と16分割の角度fold、絶対値・軸ソート、z←3Sz−(2,2,0)F、D=.248 Box(z,1)/dr |
| A04 Pearl | Kleinian系 | 異方性box fold、k=max(1.13S/max(z·z,10⁻⁶),1)、回転、D=.72min(\|length(z.xz)−.55\|−.018,\|z.y\|−.041)/dr |
| A05 Saffron | Folded IFS | 回転→絶対値・軸ソート→z←2.51Sz−(1.22,.74,.32)F、D=Box(z,(1,.54,.32))/dr |
| A06 Verdigris | Power 7系 | θ=7S atan2(length(z.xz),z.y)、φ=7 atan2(z.x,z.z)+τ、半径r^(7S)、z←球面べき乗+pF、D=.5r log(r)/dr |
| A07 Strata | Box IFS | X/Zの2単位周期とY折り畳み、boxのdeck/rim/lipとpocketを組合せ、2.48Sの拡大・軸交換、各段最小D |
| A08 Oculus | Radial IFS | 12角度foldと1.23間隔の段、半径へcos変調、boxのdeck/rim/lip、2.48S拡大・毎段Y/Z交換、各段最小D |

A07/08の実際のシェルは `shell=min(max(rim,-lip),deck)`。deck、rim、lipの箱半サイズは、modeに応じて(0.86,0.45,0.69)または(0.78,0.84,0.56)をF倍し、それぞれrimに(0.052,−0.07,0.052)、lipに(0.072,−0.094,0.072)を加えます。A07はpocketをさらに差し引きます。これはコピーしたMandelbulb3Dのプリセットではなく独立した派生形です。

A06の緯度方向の指数は7S、方位角は7で、一般的な「両角度を同じ指数で倍するPower 7」と一致するのは特定条件のみです。初期z=p、反復中にr>3を確認、最後にDEを計算するため古典CVEXの実装と一致する保証はありません。

### GPUレイマーチと軌道色

Fragment Shaderは各pixのカメラレイから最大290ステップ、最大距離14、閾値max(9×10⁻⁶, t×fov×0.00088)、歩幅0.86Dで進めます。数式の反復軌道のtrap（例：最小半径・最小絶対座標、または各段の殻距離）でマテリアル色を選び、有限差分法線、AO8サンプル、影最大65ステップ、Phong風スペキュラを計算します。これはCVEXで使用したGGX・8方向間接と同一ではありません。

Compute Shaderは同じmapの前半を再利用し、8×8×4のlocal workgroup、各ボクセル中心 `origin + step3*(i+0.5)` で場を評価します。端のボクセルは正値を与え閉じるのでVDBが有限の体積として取り出せます。長辺176サンプルの既存8VDBは無着色のSDF。近景の細いリブを保ちたいなら範囲を絞ってサンプリングし直します。

8種のVDB保存・再読込と207,300〜1,441,315面のcookを確認。一方でVDB化したモデルとGPU画像の画素・シェーディング・カメラ深度の一致は検証していません。静止画像は1920×1200の3×3サンプル設定、ショット用に別の960×600、24fps、3秒、4サンプル/pxのカメラ移動版（8本、576フレーム）を出力しました。

## 実際の時間と品質：見せ方を区別する

| 作業 | 条件 | 実測 |
| --- | --- | --- |
| 052旧ルック静止画 | 1152×720、シーン構築/cook/PNG・PFM・HIP保存を含む | 8.932秒 |
| 052改良ルック静止画 | 1152×720、CVEX cook | 44.192秒 |
| 改良ルック10作品の範囲 | 1152×720、CVEX cook | 28.272〜242.039秒 |
| 052旧形状変化版 | 960×600 / 24fps / 72フレーム | 3,202.102秒 |
| 052 0.25倍変形版 + 8AOV | 960×600 / 24fps / 72フレーム | 1,695.959秒 |
| 035メッシュ比較の単発 | 960×600 Karma CPU、EXR保存 | 6.611秒 |

時間は場の式、画像解像度、二次レイ、出力処理、CPU/GPU負荷に依存します。既存の試作・本番ログから抜き出した比較であり、条件を揃えたベンチマークではありません。静止画が数秒で描けたことから、どの作品もアニメーションを同じ時間で描けるとは言えません。

## 配布・再現性の注意

このサイトのHIPは、画像を生み出した数式とノード構成を学ぶためのものです。作例動画の視聴、HIPの保存、依存確認を分けています。

- まずHoudini 22.0.466でHIPを開き、`/obj/SHADER_CITY` 内のWrangleのソースと親パラメータを確認する。最初は320×200などの低解像度でcookし、高解像度は品質確認後に。
- 基準Power8のreaderサンプルでは、同梱の再生成コードがあればコピーに対しHoudini Command Line Toolsの `hython shader_build.py 01_Power8` を実行する。元と同名の出力を上書きしない。
- HIPの形式（hip、hiplc、hdalc）はライセンスと実装に対応する。Apprenticeへの互換を全試験していない。
- MB3DのHDAと元の数式ファイルは配布に含めていません。
- GLSL版のHDAは外部Pythonパスの変更が要る。VDB単独はFile SOP→Convert VDBのiso 0から利用可能だが、色・画素計算は再現しない。
- EXR連番は大容量（052の8パスだけで約3.04 GB）。Webサイト本体に含めず、配布する場合は独立した必要素材として管理する。
- ダウンロードしたZIPのSHA-256は、配布ページの値と照合できます。
- 本番画像での美しさと放送/映画の納品適性は別。解像度、色域、動き、反射、遮蔽、AOV合成を実ショットで検証してから採用する。

## 参照文献・実装の対応

一次資料として参照したもの。以下のURLは制作内の既存技術資料で参照したページであり、今回の各作品が資料著者のコードそのものという意味ではありません。

- [Daniel White: The Mandelbulb](https://www.skytopia.com/project/fractal/mandelbulb) — 3Dべき乗型の経緯。
- [Mikael Hvidtfeldt Christensen: Distance Estimated 3D Fractals IV](https://blog.hvidtfeldts.net/index.php/2011/09/distance-estimated-3d-fractals-iv-the-holy-grail/) — 距離推定と反復。
- [Hart, Sandin, Kauffman, SIGGRAPH 1989](https://www.evl.uic.edu/news/1989/1989-07-01-1511/) — 3D fractalのray tracing。
- [SideFX: CVEX context](https://www.sidefx.com/docs/houdini/vex/contexts/cvex.html)、[VEX snippets](https://www.sidefx.com/docs/houdini/vex/snippets.html) — 実行コンテキスト・Wrangle。
- [SideFX: Karma lens shader](https://www.sidefx.com/docs/houdini/solaris/support/karma_lens_shader.html) — レンズのレイ生成と表面交差の区別。
- [SideFX: Convert VDB](https://www.sidefx.com/docs/houdini/nodes/sop/convertvdb.html)、[SOP Import](https://www.sidefx.com/docs/houdini/nodes/lop/sopimport.html)、[Copernicus OpenCL COP](https://www.sidefx.com/docs/houdini/nodes/cop/opencl.html)。
- [PBRT: Dielectric BSDF](https://www.pbr-book.org/4ed/Reflection_Models/Dielectric_BSDF) — 透過・反射の物理モデルの対照。
- [Mandelbulb3Dソース（thargor6/mb3d）](https://github.com/thargor6/mb3d) — リポジトリ表記LGPL-2.1。式ごとの帰属・再配布条件別途確認。IQ-bulbの説明ではInigo Quilez/Luca G.N.、EM式ではEdgar Malinovskyに言及。
- [Framestore: Doctor Strange](https://www.framestore.com/work/doctor-strange) — Houdiniと独自等値面プロシージャルによる反復の制作事例。今回の実装とは独立。

**今回参照した制作内の記録**：基準`shader_build.py`、AOV用保全`002_original.vfl`…`052_original.vfl`、`production.py`、`render_quarter.py`、各`delivery.json`、MB3Dの`field.vex`とREADME、GLSL版の`form.glsl`・`render.py`・`sample.py`、Qiita記事の原稿、三経路の合流検証記録。掲載式はこれらの有効分岐から整理した値であり、未使用分岐や他作品の値を混ぜていません。


## 配布HIPの再描画テスト

CVEXの10作品をそれぞれZIPにまとめました。各ZIPには保存時のパスと作成者情報を整理したHIP、日本語README、PNG書き出し用の補助スクリプトが入っています。ZIPの合計容量は310,905バイト（約0.31 MB）で、画像・動画・EXRやキャッシュは含みません。ZIPのCRCを検査し、展開したHIPのSHA-256が配布用の記録と一致することを確認しました。Houdini 22.0.466の別フォルダ展開先から10/10の再オープンを確認し、独自HDA入力や外部素材参照は検出していません（標準Stage render galleryの相対パスを除く）。

さらに、付属補助スクリプトのプレビュー寸法だけメモリ上で96×60に変更し、実際に各第1フレームをレンダーしました。10/10が成功。処理スレッド上限2、合計46.115秒です。10作品とも、保存情報の整理前に同じ解像度で出力した検証用PNGとSHA-256が一致しました。別PC・別バージョン・別ライセンスでは未検証です。

![別展開先からの実レンダーと元画像の縮小比較](assets/technical/hip_smoke_comparison.jpg)

[HIP配布一覧・ファイルサイズ・SHA-256・検証記録](downloads.html)
