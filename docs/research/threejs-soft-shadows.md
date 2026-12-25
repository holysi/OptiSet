# Three.js 柔光箱即時陰影的可行做法

- 對應票券：[#5](https://github.com/holysi/OptiSet/issues/5)
- 查證日期：2026-12-26
- 適用版本：**three.js r188**（2026-12-21 發布，[release](https://github.com/mrdoob/three.js/releases/tag/r188)）。原始碼連結都固定在 `r188` 標籤；PR 連結為查證當日狀態。
- 標記：**〔推算〕** 是依來源自行計算或推論；**〔未驗證〕** 是沒有實際執行過。本研究只讀文件與原始碼，沒有跑任何畫面或效能測試。

## 結論

1. **r188 的 `RectAreaLight` 不支援陰影**，兩種 renderer 都一樣。官方文件直接寫明「There is no shadow support」。[[原始碼]](https://github.com/mrdoob/three.js/blob/r188/src/lights/RectAreaLight.js)
2. **可行，但要走 `WebGPURenderer`**。它有公開的 `light.shadow.filterNode` 擴充點，可以換成 PCSS（陰影離遮擋物越遠越柔）。`WebGLRenderer` 沒有對應的擴充點。[[LightShadow]](https://github.com/mrdoob/three.js/blob/r188/src/lights/LightShadow.js)
3. 官方正有兩個互補的 PR：[#35941](https://github.com/mrdoob/three.js/pull/35941) 為 `RectAreaLight` 加陰影，[#35798](https://github.com/mrdoob/three.js/pull/35798) 加 PCSS／SMRT 濾鏡。**兩者都還沒合併，也沒排入任何版本**，不能當成已有功能。
4. **6 盞燈在貼圖數量上放得下**。每盞一張陰影貼圖，規格保證每個片段著色器至少可用 16 張。但材質貼圖要控制。
5. 6 盞燈、4 個假人能否流暢，**目前沒有直接證據**，必須由原型票券 [#10](https://github.com/holysi/OptiSet/issues/10) 實測。

### 建議做原型的兩種做法

| | 做法 | 用途 |
|---|---|---|
| **A（首選）** | `WebGPURenderer` + `RectAreaLight` 面光照明 + 每盞一張透視陰影貼圖 + PCSS 濾鏡 | 有矩形高光、照明與面積相符，陰影近硬遠柔 |
| **B（對照與退路）** | `WebGPURenderer` + `SpotLight` + 同一個 PCSS 濾鏡；濾鏡不可用時退回內建 PCF | 只用 r188 既有的陰影功能，風險低；高光是點光而非矩形 |

兩者共用濾鏡，原型只需切換燈的種類。若 A 的外觀沒有明顯優於 B，就選 B。

## 做法比較

| 做法 | 陰影是否近硬遠柔 | r188 現況 | 主要問題 | 建議 |
|---|---|---|---|---|
| `RectAreaLight` 原生 | 無陰影 | 內建 | 光會穿過假人 | 不可單獨使用 |
| `RectAreaLight` + 陰影貼圖 + PCSS | 是 | 需自行加入，參考 #35941、#35798 | 依賴未合併的程式碼；以單一中心點估計遮擋 | **原型 A** |
| `SpotLight` + PCSS | 是 | 需自行加入濾鏡，參考 #35798 | 同上，但只依賴濾鏡；沒有矩形高光 | **原型 B** |
| `SpotLight` + 內建 PCF | 否，固定半徑 | 內建 | 接觸點與遠處一樣糊 | B 的退路 |
| VSM | 否，固定半徑模糊 | 內建 | 整個 renderer 共用一種類型；每盞多兩次模糊；演算法需壓低漏光 | 不建議 |
| SMRT | 是 | #35798，未合併 | 設計上搭配時間性抗鋸齒 | 原型時順便比較 |
| WebGL 版 PCSS（改寫 ShaderChunk） | 是 | 官方範例已在 r188 移除 | 官方明說不鼓勵 | 不採用 |
| 一盞面光拆成多盞有陰影的燈 | 是 | 可用內建功能組成 | 6 盞 × 4 取樣 = 24 張貼圖，超過 16 | 不適合即時 |
| 路徑追蹤 | 是 | 第三方套件 | WebGPU 版自述尚未穩定，非即時 | 不列入 MVP |

依據：
- PCF 是 5 個固定半徑取樣，每個取樣由硬體做 4 點過濾：[ShadowFilterNode](https://github.com/mrdoob/three.js/blob/r188/src/nodes/lighting/ShadowFilterNode.js)。舊的 `PCFSoftShadowMap` 已移除：[#33987](https://github.com/mrdoob/three.js/pull/33987)。
- VSM 的模糊半徑來自 `shadow.radius`，另有垂直與水平兩個 pass：[ShadowNode](https://github.com/mrdoob/three.js/blob/r188/src/nodes/lighting/ShadowNode.js)。
- PCSS 範例的移除理由：靠字串替換覆寫全域 `ShaderChunk`，「not a pattern we want to encourage」：[#36045](https://github.com/mrdoob/three.js/pull/36045)。
- 路徑追蹤的穩定性聲明：[three-gpu-pathtracer README](https://github.com/gkjohnson/three-gpu-pathtracer)。

## 細節

### 1. RectAreaLight 的限制與原型 A 的接法

- 只支援 PBR 材質，並需先載入 LTC 查找表。[[原始碼]](https://github.com/mrdoob/three.js/blob/r188/src/lights/RectAreaLight.js)
- 在 `WebGLRenderer`，面光的著色迴圈完全沒有陰影項，所以無法從外部接上。[[lights_fragment_begin]](https://github.com/mrdoob/three.js/blob/r188/src/renderers/shaders/ShaderChunk/lights_fragment_begin.glsl.js)
- 在 `WebGPURenderer`，所有燈共用的 `AnalyticLightNode` 會在 `castShadow` 為真時，把陰影乘進燈色；`RectAreaLightNode` 使用的正是這個燈色。[[AnalyticLightNode]](https://github.com/mrdoob/three.js/blob/r188/src/nodes/lighting/AnalyticLightNode.js) [[RectAreaLightNode]](https://github.com/mrdoob/three.js/blob/r188/src/nodes/lighting/RectAreaLightNode.js)
- 因此只要給燈一個 `shadow` 物件，就可能不必修改 three.js。#35941 正是這樣做，非範例的改動只有 `RectAreaLight.js` 與新增的 `RectAreaLightShadow.js`。在 r188 上以自訂類別重現屬 **〔推算〕〔未驗證〕**。
- #35798 的濾鏡都放在 `examples/jsm/tsl/shadows/`，沒有修改核心，所用的 TSL 函式在 r188 原始碼中都找得到。可直接在 r188 使用屬 **〔推算〕〔未驗證〕**。
- three.js 採 MIT 授權：[LICENSE](https://github.com/mrdoob/three.js/blob/r188/LICENSE)。若複製未合併 PR 的程式碼，應記錄來源與 commit。
- 另一個變動風險：[#34611](https://github.com/mrdoob/three.js/pull/34611) 打算在 r189 把 `RectAreaLight` 移到 addons。應鎖定 three.js 版本，並把燈光包在自己的模組裡。
- 舊的 WebGL 面光陰影草稿 [#32095](https://github.com/mrdoob/three.js/pull/32095) 仍是 draft，作者表示不想讓 `WebGLRenderer` 變得更臃腫。

### 2. 原型必須留意的品質問題

- **視角要縮小。** #35941 預設陰影視角 165°，視角外不會有陰影。距離 3 m 時，每個陰影像素約涵蓋 **〔推算〕**：

  | 陰影視角 | 1024² | 2048² |
  |---|---|---|
  | 60° | 3.4 mm | 1.7 mm |
  | 90° | 5.9 mm | 2.9 mm |
  | 120° | 10.1 mm | 5.1 mm |
  | 165° | 44.5 mm | 22.3 mm |

  建議從 90–120° 開始。算式為 `2 × 3 m × tan(視角/2) ÷ 解析度`。
- **濾鏡把燈當成圓盤，不是矩形。** #35798 只收一個 `radius`。長條形柔光箱需要把取樣點改成矩形分布。**〔推算〕**
- **大柔光箱可能碰到半徑上限。** PCSS 預設 `maxRadius` 為 64 個陰影像素，搜尋與過濾各 8 個取樣。大燈加上遠處背景時半影會被截短；提高上限則需更多取樣。**〔推算〕**
- **輸出影片可能閃爍。** #35798 的取樣圖樣每影格變動，文件建議搭配 TRAA，或增加取樣數。控制素材若出現逐格雜訊，可能干擾下游 AI。輸出時應提高取樣數，並測試固定圖樣。**〔未驗證〕**
- **逐格算圖可以比預覽慢。** 可在輸出時把每盞燈移到柔光箱面上的多個位置，各算一次再平均，得到更準確的面光陰影，且不增加單次的貼圖數。這是設計建議，**〔未驗證〕**。

### 3. WebGLRenderer 與 WebGPURenderer

| 項目 | `WebGLRenderer` | `WebGPURenderer` |
|---|---|---|
| 官方定位 | 持續維護，是純 WebGL 2 應用的建議選擇，但不打算加入較大的新功能 | 專案重心，但**官方仍稱為實驗性**，可能缺功能或效能較差 |
| 自訂陰影濾鏡 | 無；`filterNode`、`shadowNode` 不支援 | 支援 |
| 客製材質 | `ShaderMaterial`、`onBeforeCompile` | 必須改用節點材質與 TSL |
| 後製 | `EffectComposer` | 不支援 `EffectComposer`，改用新的後製系統 |
| 沒有 WebGPU 時 | 不適用 | 自動退回 WebGL 2 |
| 初始化 | 同步 | 非同步 |

來源：[官方手冊 WebGPURenderer](https://github.com/mrdoob/three.js/blob/r188/manual/pages/webgpurenderer.html)、[LightShadow](https://github.com/mrdoob/three.js/blob/r188/src/lights/LightShadow.js)。

**瀏覽器支援**（[gpuweb 實作狀態](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status)、[MDN 相容性資料](https://github.com/mdn/browser-compat-data/blob/main/api/GPU.json)）：

| 瀏覽器 | WebGPU 預設啟用 |
|---|---|
| Chrome、Edge | Windows（x86/x64）、macOS、ChromeOS 自 113 版；Linux 僅部分顯示卡 |
| Firefox | Windows 自 141 版；Apple Silicon Mac 自 145／147 版；Linux 與 Intel Mac 穩定版尚未支援 |
| Safari | 26 版起 |

**React Three Fiber**：穩定版 v9 可在非同步 `gl` 工廠中建立 `WebGPURenderer`（[文件](https://github.com/pmndrs/react-three-fiber/blob/master/docs/API/canvas.mdx)）。以 WebGPU 為主的 v10 仍是 [beta](https://github.com/pmndrs/react-three-fiber/releases/tag/v10.0.0-beta.1)。

### 4. 陰影貼圖成本與數量上限

**數量上限**

| 限制 | 保證值 | 來源 |
|---|---|---|
| WebGL 2 片段著色器貼圖單元 | 至少 16 | [OpenGL ES 3.0 規格](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf)，WebGL 2 [以此為基礎](https://registry.khronos.org/webgl/specs/latest/2.0/) |
| WebGPU 每階段取樣貼圖／取樣器 | 預設各 16 | [WebGPU 規格](https://gpuweb.github.io/gpuweb/#limits) |
| WebGPU 2D 貼圖邊長 | 預設 8192 | 同上 |

- 顯示卡可能提供更多。`WebGPURenderer` 可用 `requiredLimits` 要求較高值，但裝置做不到時初始化會失敗。[[原始碼]](https://github.com/mrdoob/three.js/blob/r188/src/renderers/webgpu/WebGPURenderer.js)
- 粗估用量 **〔推算〕**：6 張陰影 + 2 張 LTC + 1 張 PBR 查找表 + 1 張環境貼圖 = 10，約剩 6 張給材質。假人材質若同時使用顏色、法線、粗糙、金屬、AO、自發光就會用滿，應合併貼圖。實際綁定數 **〔未驗證〕**。
- 聚光燈與面光每盞一張陰影貼圖；`PointLight` 要畫 6 個面，應避免用來模擬柔光箱。[[WebGLShadowMap]](https://github.com/mrdoob/three.js/blob/r188/src/renderers/webgl/WebGLShadowMap.js)

**記憶體**（`WebGPURenderer`、深度格式以每像素 4 bytes 計、未開啟透色陰影）**〔推算〕**

| 解析度 | 每盞 | 6 盞 |
|---|---|---|
| 1024² | 4 MiB | 24 MiB |
| 2048² | 16 MiB | 96 MiB |

VSM 另加兩張 4 bytes 的模糊貼圖，約為三倍。以 16GB 顯示卡而言，記憶體不是主要瓶頸。

**時間**

- 預設每次算圖都會重畫每盞燈的陰影，也就是假人與道具每影格要多畫 6 次。燈與物體都不動時，可關閉 `shadow.autoUpdate`，需要時再設 `needsUpdate`。[[LightShadow]](https://github.com/mrdoob/three.js/blob/r188/src/lights/LightShadow.js)
- 唯一找到的數字來自 #35798 作者自測（Apple M3、WebGPU、1920×1080、單盞聚光燈）：整個影格 PCF 0.519 ms、PCSS 0.811 ms、SMRT 0.694 ms。
- 若線性放大到 6 盞，PCSS 比 PCF 約多 1.8 ms。**〔推算〕** 該場景不是 4 個蒙皮假人，也不是 RTX 4060 Ti，不能當成效能結論。

### 5. 色溫與光度單位

**單位**

| 燈 | `intensity` | `power`（流明） |
|---|---|---|
| `RectAreaLight` | nits（cd/m²） | `intensity × 寬 × 高 × π` |
| `SpotLight` | 燭光（cd） | `intensity × π` |

- 來源：[RectAreaLight](https://github.com/mrdoob/three.js/blob/r188/src/lights/RectAreaLight.js)、[SpotLight](https://github.com/mrdoob/three.js/blob/r188/src/lights/SpotLight.js)。
- `SpotLight` 的 `decay` 預設 2，即平方反比。單位要有意義，場景應以公尺為單位。
- 介面建議存流明，再由程式換算；這樣改變柔光箱尺寸時總光量不變。**〔推算〕**
- 在 A 與 B 間切換時，相同流明不保證相同亮度，因為 `SpotLight` 的換算是慣例值，與光束角無關。需以原型校正。**〔推算〕**

**色溫**

- r184 起內建 `setKelvin( color, kelvin )`，位於 `three/addons/utils/ColorUtils.js`，範圍 1000–40000 K，採 Tanner Helland 近似法。[[原始碼]](https://github.com/mrdoob/three.js/blob/r188/examples/jsm/utils/ColorUtils.js) [[#33381]](https://github.com/mrdoob/three.js/pull/33381)
- 它**會連帶改變亮度**。依其公式計算，線性亮度在 6500 K 約 0.99、5600 K 約 0.89、3200 K 約 0.57。若希望調色溫時亮度不變，應先除以該顏色的亮度。**〔推算〕**
- 這是近似色，不適合當成精準色度。以「控制素材優先」的用途來看應足夠。

## 給原型票券 #10 的檢查項目

1. 在 r188 分別做出 A 與 B，場景為 6 盞燈、4 個會動的假人、1080p。
2. 比較 PCF、PCSS、SMRT 的外觀與 GPU 時間，陰影貼圖各測 1024² 與 2048²。
3. 在 RTX 4060 Ti 上量測 WebGPU，並以 `forceWebGL: true` 量測退回模式。
4. 計算假人材質實際綁定的貼圖數，確認不超過 16。
5. 輸出連續影格，檢查陰影雜訊是否閃爍。
6. 測試長條形柔光箱，以及假人距離背景 2 m 以上的情況。

## 引出的決定

- **是否以 `WebGPURenderer` 為唯一 renderer？** 建議是，並以內建 WebGL 2 模式退回。代價是接受官方仍標示的實驗性狀態，並且從一開始就用 TSL 與節點材質。此決定歸 [#13](https://github.com/holysi/OptiSet/issues/13)。
- **是否接受暫時自帶未合併 PR 的程式碼？** 建議接受，但鎖定版本、記錄來源，並在官方合併後替換。

## 尚未驗證

- 兩個 PR 的程式碼在 r188 上能否直接搭配運作。
- 6 盞燈、4 個假人的實際影格時間，以及 WebGL 2 退回模式的效能。
- 實際貼圖綁定數，以及 PCSS 雜訊對 MiniMax H3 或 Wan 2.2 的影響。
- 兩個 PR 是否會合併，以及何時合併。
