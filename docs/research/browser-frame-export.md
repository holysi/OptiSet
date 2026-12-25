# 瀏覽器逐格輸出影片的可行做法

研究票券：[#6](https://github.com/holysi/OptiSet/issues/6)。查證日期：2026-12-26。只查文件與原始碼，**沒有實際編碼測試**。
標示：**［推論］** 是由來源推得；**［試算］** 是本次用公式算出；**［未驗證］** 需要原型確認。

## 結論

純前端做得到。用固定時間步算每一格，交給 WebCodecs 編碼，再用 Mediabunny 封裝；時間戳由程式指定，所以幀數與幀率不受算圖快慢影響。

**建議 MVP 提供兩種輸出：**

1. **MP4（H.264）為預設**：Mediabunny + WebCodecs，主要支援桌面版 Chrome／Edge。相容性最好，但有損，而且色度減半（4:2:0），角色色塊邊緣會混色。
2. **PNG 序列（ZIP）為無損選項**：供角色色塊與深度使用，不受影片壓縮與 YUV 轉換影響，也是編碼器不可用時的後備。

**其他決定：**

- 不用 MediaRecorder：它是即時側錄，無法保證幀數。
- 不預設帶入 ffmpeg.wasm：核心是 GPL-2.0-or-later，速度也慢。
- 不用 mp4-muxer／webm-muxer：兩者都已棄用。
- 無損影片（AV1 4:4:4）先不列入 MVP。目前穩定版 Chrome 159 的 AV1 軟體編碼器做不到真正無損；Chrome 160 才有相關程式碼，待測。
- 輸出設定應以**幀數**為準，不是秒數。MiniMax H3 要 24 fps 且幀數為 17k+5，Wan 2.2 官方範本是 16 fps、81 幀。

## 做法比較

| 做法 | 幀數精準 | 畫質 | 授權 | 維護狀態 | 判斷 |
|---|---|---|---|---|---|
| WebCodecs + Mediabunny → MP4／H.264 | 是 | 有損，4:2:0 | MPL-2.0 | 活躍，v1.66.8（2026-12-15） | **預設** |
| 同上 → WebM／MP4，VP9 或 AV1 4:4:4 | 是 | 色度不減半；是否無損看版本 | 同上 | 同上 | 之後再測 |
| PNG 序列 + ZIP | 是 | 8 位元 RGB 無損；深度可另做 16 位元 | 瀏覽器內建；fflate、fast-png 為 MIT | — | **無損選項** |
| ffmpeg.wasm | 是 | 可做無損 H.264 | 核心 GPL-2.0-or-later | 活躍，v0.13.0（2026-12-21） | 不預設採用 |
| MediaRecorder + captureStream | **否** | 有損，只有位元率提示 | 瀏覽器內建 | — | 不採用 |
| mp4-muxer／webm-muxer | 是 | 看編碼器 | MIT | **已棄用** | 不採用 |

來源：[Mediabunny 版本](https://github.com/Vanilagy/mediabunny/releases)、[Mediabunny README 與授權說明](https://github.com/Vanilagy/mediabunny#license)、[mp4-muxer](https://github.com/Vanilagy/mp4-muxer)、[webm-muxer](https://github.com/Vanilagy/webm-muxer)、[ffmpeg.wasm 版本](https://github.com/ffmpegwasm/ffmpeg.wasm/releases)、[ffmpeg.wasm 授權](https://ffmpegwasm.netlify.app/docs/faq)、[fflate](https://registry.npmjs.org/fflate/latest)、[fast-png](https://registry.npmjs.org/fast-png/latest)。其餘見下文。

## 1. WebCodecs + Mediabunny

### 幀數與幀率

- `CanvasSource.add(timestamp, duration)` 每呼叫一次就擷取當下畫布成一格，時間由呼叫端指定；應 `await` 回傳的 Promise，避免編碼器堆積。[media sources](https://mediabunny.dev/guide/media-sources)
- 建立影像軌時給 `frameRate`，所有時間戳與長度會對齊該幀率。[writing media files](https://mediabunny.dev/guide/writing-media-files)
- 規格要求 `latencyMode: "quality"`（預設值）**不得**為了位元率或幀率丟格；`"realtime"` 則可以丟格。[WebCodecs § Latency Mode](https://www.w3.org/TR/webcodecs/#latency-mode)

概念流程（未執行過）：

```ts
const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
const source = new CanvasSource(canvas, {
  codec: 'avc',
  quality: new Quality({ quantizer: 12, bitrate: 40e6 }), // 數值是起點，待測
  latencyMode: 'quality',
});
output.addVideoTrack(source, { frameRate: fps });
await output.start();
for (let i = 0; i < frameCount; i++) {
  renderAt(i / fps);              // 用格號算時間，不用實際時鐘
  await source.add(i / fps, 1 / fps);
}
await output.finalize();
```

動作、運鏡都必須能由時間直接算出狀態，不能依賴 `requestAnimationFrame` 的間隔［推論］。完成後應讀回檔案，核對格數、幀率與尺寸。

### 授權

MPL-2.0 可用於閉源商業產品。若修改並散布 Mediabunny 的原始檔，必須公開那些修改，也不可移除版權標頭。[README § License](https://github.com/Vanilagy/mediabunny#license)

## 2. 瀏覽器支援

| 瀏覽器 | `VideoEncoder` 起始版本 | 注意事項 |
|---|---|---|
| Chrome／Edge 桌面版 | 94 | 首要支援 |
| Firefox 桌面版 | 130 | 見下方已知問題 |
| Firefox Android | 不支援 | |
| Safari／iOS | 16.4 | 目前原始碼未接受 4:4:4 的 VP9 或 AV1 |

版本來源：[MDN browser-compat-data](https://github.com/mdn/browser-compat-data/blob/main/api/VideoEncoder.json)。Safari 編碼格式：[WebKit 原始碼](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/Modules/webcodecs/WebCodecsVideoEncoder.cpp)。

- `VideoEncoder` 只在安全環境（HTTPS 等）提供，可在主執行緒或 Dedicated Worker 使用。[WebCodecs](https://www.w3.org/TR/webcodecs/#videoencoder-interface)
- 規格不要求瀏覽器支援 H.264。[AVC 註冊文件](https://www.w3.org/TR/webcodecs-avc-codec-registration/) 因此每次輸出前都要用實際尺寸與設定檢查，不能只看瀏覽器名稱［推論］。
- MDN 列出的編碼支援率：`avc1.4d0034`（Main）98.9%、VP9 2K 99.96%、AV1 1080p 87.8%。[MDN Codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
- 直接串流寫入磁碟的 `showSaveFilePicker` 在 Chrome 86 起支援，Firefox 與 Safari 不支援，需改用一般下載。[相容性資料](https://github.com/mdn/browser-compat-data/blob/main/api/Window.json)

**Firefox 已知問題**

- H.264 時間戳會多加一格長度（[2082890](https://bugzilla.mozilla.org/show_bug.cgi?id=2082890)），以及非 macOS 的 H.264 檔頭錯誤、檔案只有 Firefox 能播（[2082867](https://bugzilla.mozilla.org/show_bug.cgi?id=2082867)）。兩者在 2026 年 11、12 月標為已修正；哪個正式版包含修正［未驗證］。
- RGB 以 BT.601 轉換，中繼資料卻寫 BT.709，會偏色；回報仍未結案。[2057760](https://bugzilla.mozilla.org/show_bug.cgi?id=2057760)

**Chrome 已知問題**：`quantizer` 模式送出第一格前可能延遲很久（[541084054](https://issues.chromium.org/issues/541084054)）；頁面需要重繪時，編碼可能大幅變慢（[414491381](https://issues.chromium.org/issues/414491381)）。兩者在 [Remotion 的追蹤表](https://www.remotion.dev/docs/mediabunny/webcodecs-bugs)中仍為開啟。

## 3. 1080p 限制

- 1920×1080 與 1080×1920 都不是問題所在：H.264 寬高必須為偶數，兩者都符合。[Chromium 原始碼](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113/third_party/blink/renderer/modules/webcodecs/video_encoder.cc)
- 1080p 需要 120×68 = 8160 個巨集區塊；Level 4.0 上限為 8192，剛好容納。3.x 等級不夠，設定會被拒絕。Mediabunny 會依尺寸與位元率自動挑等級。[Mediabunny 等級表](https://github.com/Vanilagy/mediabunny/blob/main/src/codec.ts)
- MDN 把 `avc1.42001f` 列為最高 720p，不能拿來編 1080p。[MDN](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
- 規格上限 10 秒 × 24 fps 約 240 格，未壓縮 RGB 約 1.5 GB［試算］。必須逐格處理，不能先把所有格留在記憶體。
- 實際編碼速度、RTX 4060 Ti 上的硬體編碼器是否接受 `quantizer`［未驗證］。

## 4. 色塊與深度的失真

### 失真從哪裡來

| 來源 | 影響 | 避免方式 |
|---|---|---|
| 色度減半（4:2:0） | 色塊交界混色，提高位元率也救不回來 | 4:4:4 或 PNG |
| 有損量化 | 平面出現雜訊、邊緣振鈴 | 低 quantizer、高位元率，或 PNG |
| 8 位元 RGB → YUV 捨入 | 4:4:4 下仍有小誤差 | PNG |
| 有限範圍（16–235） | 256 階灰只剩 220 階 | 全範圍或 PNG |
| 601／709 矩陣不一致 | 整體偏色 | 固定 BT.709 並驗證 |

**［試算］** BT.709、8 位元、4:4:4、不計壓縮：

- 有限範圍來回一次，RGB 每色版最大誤差 2；灰階剩 220 階，最大誤差 1。
- 全範圍來回一次，RGB 最大誤差 1；灰階完全不變。
- 若用 BT.601 編、BT.709 解，純綠 (0,255,0) 變成約 (0,216,0)，純紅變成約 (255,24,0)。

### Chromium 的行為

- 畫布這類 RGB 來源以 BT.709 矩陣轉成 YUV。GPU 讀回路徑固定輸出**有限範圍**（[video_encoder.cc](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113/third_party/blink/renderer/modules/webcodecs/video_encoder.cc)）；軟體轉換路徑則**沿用來源範圍**（[video_frame_converter.cc](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113/media/base/video_frame_converter.cc)）。
- 所以不同機器或設定可能走不同路徑，輸出範圍也可能不同［推論］。驗收必須檢查解碼後的像素，不能只看播放器。
- Mediabunny 的 MP4 封裝會依編碼器回報的色彩資訊寫入 `colr` 欄位。[原始碼](https://github.com/Vanilagy/mediabunny/blob/main/src/isobmff/isobmff-boxes.ts)

### 高品質與無損影片

- **H.264**：每格可指定 quantizer 0–51。[AVC 註冊文件](https://www.w3.org/TR/webcodecs-avc-codec-registration/) Chromium 內建的 OpenH264 軟體路徑使用 I420（4:2:0）。[原始碼](https://chromium.googlesource.com/chromium/src/+/HEAD/media/video/openh264_video_encoder.cc) 因此不能把「quantizer 0」當成無損［推論］。
- **VP9 Profile 1／AV1 High**：Chromium 軟體編碼器支援 8 位元 4:4:4；VP9 Profile 3 支援 10 位元 4:4:4。[VP9](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113/media/video/vpx_video_encoder.cc)、[AV1](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113/media/video/av1_video_encoder.cc)
- **AV1 無損**：
  - 穩定版 159 把最低量化值設為 1，指定 0 也會被提高到 1，所以**不是無損**。[159 原始碼](https://chromium.googlesource.com/chromium/src/+/refs/tags/159.0.8154.113/media/video/av1_video_encoder.cc)
  - 新版在 quantizer 為 0 時會明確開啟 libaom 無損模式。[變更 a8e64b27](https://github.com/chromium/chromium/commit/a8e64b27ed)
  - 依主線位置，該變更（1749563）早於 [Chrome 160 分支點](https://chromiumdash.appspot.com/fetch_milestones?mstone=160)（1758256），故應包含在 160［推論］；[排程](https://chromiumdash.appspot.com/fetch_milestone_schedule?mstone=160)穩定版日期為 2027-01-05。
  - 即使成功，無損的是 **YUV 資料**；RGB 轉 YUV 的捨入仍在。
- **VP9 quantizer 0** 是否在 Chrome 中真正無損［未驗證］。
- Mediabunny 自動產生的編碼字串未必是 4:4:4，需自行指定 `fullCodecString`［推論］。

### PNG 序列

- PNG 是無損格式，支援 8 與 16 位元樣本。[PNG 規格](https://www.w3.org/TR/png-3/)
- `canvas.toBlob()` 規定必須支援 PNG。[MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob) 2D 畫布預設每色版 8 位元。[MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/getContext)
- 16 位元深度需從浮點算圖目標讀回，再用能寫 16 位元的編碼器，例如 [fast-png](https://github.com/image-js/fast-png)（MIT）［推論］。
- 打包成 ZIP 可用 fflate（MIT）；PNG 已壓縮，ZIP 用「僅存放」即可［推論］。

### 深度位元數

**MVP 用 8 位元灰階即可，16 位元列為選項**［推論］：

- 控制影片本來就以一般影片餵入 ComfyUI；8 位元全範圍 PNG 保有 256 階，經過有限範圍影片約剩 220 階。
- 先把近、遠平面收緊到場景實際範圍，通常比增加位元數更有用［未驗證］。
- ComfyUI 內建的「從資料夾載入圖片」會把圖片轉成 8 位元 RGB，16 位元精度會丟失。[原始碼](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_extras/nodes_dataset.py)

### 算圖端規則

- 色塊使用不受光材質，關閉反鋸齒、色調映射、霧與後製，確保每個角色只有一個精確顏色［推論］。
- Three.js 輸出到螢幕時預設轉成 sRGB，輸出到自訂算圖目標時則留在工作色彩空間。[WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html) 色塊要核對最終十六進位值；深度不可多套一次 sRGB 曲線［推論］。
- 色塊顏色彼此拉開，讓下游容許小誤差［推論］。

## 5. 與 MediaRecorder 的差異

| | 逐格 WebCodecs | MediaRecorder 側錄 |
|---|---|---|
| 時間來源 | 程式指定 | 即時 |
| 算圖太慢時 | 只是輸出變久 | 少格或重複畫面 |
| 幀率 | 固定 | `frameRate` 只是擷取計時 |
| 品質控制 | 位元率、quantizer、編碼設定 | 位元率提示 |

- `captureStream(n)` 以計時器要求新格，而且只有畫布**重繪且內容有變**時才加入新格，靜止畫面不會產生新格。[Media Capture from DOM Elements](https://www.w3.org/TR/mediacapture-fromelement/)
- MediaRecorder 的位元率對編碼器只是提示。[MediaStream Recording](https://www.w3.org/TR/mediastream-recording/)
- 用 `captureStream(0)` 加 `requestFrame()` 可以手動要格，但不能替每格指定時間戳，仍不適合本案［推論］。

## 6. ffmpeg.wasm

- 可在瀏覽器內做無損 H.264：建置包含 x264（[Dockerfile](https://github.com/ffmpegwasm/ffmpeg.wasm/blob/main/Dockerfile)），x264 用 `-qp 0` 可無損，但多數非 FFmpeg 播放器無法解碼（[FFmpeg wiki](https://trac.ffmpeg.org/wiki/Encode/H.264)）。
- JavaScript 外層是 MIT，**核心是 GPL-2.0-or-later**。[FAQ](https://ffmpegwasm.netlify.app/docs/faq) 若隨收費閉源產品散布，GPL 義務需先請法律專業確認。
- 官方舊版測試（v0.12.3）中，同一轉檔原生 FFmpeg 5.2 秒，單執行緒 128.8 秒，多執行緒 60.4 秒。[效能頁](https://ffmpegwasm.netlify.app/docs/performance) v0.13 的數字［未驗證］。
- 較好的分工：網頁輸出 PNG 序列，使用者需要時在本機用 FFmpeg 轉檔［推論］。

## 7. H.264 專利授權

不是法律意見。

- W3C 註冊文件不判斷專利問題，建議自行諮詢。[來源](https://www.w3.org/TR/webcodecs-avc-codec-registration/)
- MDN 說瀏覽器廠商持有 WebCodecs 所用 H.264 編碼器的授權，但某些情況仍可能需付權利金。[來源](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
- Via LA 的費率：編解碼器每年前 100,000 份免費；依片計費時，12 分鐘以內免費。[來源](https://www.via-la.com/licensing-programs/avc-h-264/)
- OptiSet 使用瀏覽器內建編碼器、不自行散布編碼器，風險看來較低［推論］；公開收費前應確認。若自行散布 ffmpeg.wasm 的 x264，情況不同。

## 8. 下游限制

| 下游 | 幀率 | 幀數 | 來源 |
|---|---|---|---|
| MiniMax H3（ComfyUI 本機節點） | 24 fps | 17k+5；訓練範圍約 124–362 | [H3 native](https://docs.comfy.org/tutorials/video/minimax/minimax-h3-native.md) |
| MiniMax H3 Fun ControlNet | 24 fps | 17n+5；控制影片過長會截斷，過短則停在最後一格 | [Fun ControlNet](https://docs.comfy.org/tutorials/video/minimax/minimax-h3-fun-controlnet.md) |
| MiniMax H3（雲端節點） | 23.976–60 fps | 每段 2–15 秒 | [節點文件](https://docs.comfy.org/built-in-nodes/MinimaxHailuo03ReferenceNode.md) |
| Wan 2.2 Fun Control | 範本輸出 16 fps | 預設 81，步進 4 | [節點](https://docs.comfy.org/built-in-nodes/Wan22FunControlToVideo.md)、[範本](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/video_wan2_2_14B_fun_control.json) |

- H3 本機節點把參考影片一律**當成 24 fps** 讀入，不看檔案的幀率。輸出 30 fps 會變成慢動作。
- 可用幀數：124（5.17 秒）、141、158、175、192、209、226（9.42 秒）、243（10.13 秒）。10 秒整的 240 格不在格點上［試算］。
- Fun ControlNet 直接支援 Pose、Depth、Canny、HED、MLSD，清單中**沒有角色色塊**。
- ComfyUI 的影片與內建圖片載入都以 PyAV 解碼後轉成 RGB。[原始碼](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_api/latest/_input_impl/video_types.py) 解碼時是否正確套用 BT.709 與全範圍標記［未驗證］。
- 內建資料夾載入節點標為實驗性，輸出是圖片**清單**，而且以 `os.listdir` 取檔、沒有排序。[原始碼](https://github.com/comfyanonymous/ComfyUI/blob/master/comfy_extras/nodes_dataset.py) PNG 序列可能需要其他節點，例如 [VideoHelperSuite](https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite) 的 Load Images。

## 待原型確認

1. Chrome 穩定版在目標機器上，1080p、24 fps、243 格 H.264 能否完成；讀回後格數、時間戳是否正確，耗時多久。
2. H.264 控制影片在 ComfyUI 解碼後的實際 RGB 誤差，以及 4:2:0 是否真的影響控制效果。若影響不大，無損影片可以不做。
3. 硬體與軟體路徑的 quantizer 支援、色彩範圍是否一致。
4. Chrome 160 的 AV1 4:4:4 quantizer 0 是否在 YUV 層無損，ComfyUI 能否讀取。
5. PNG 序列的實際大小與輸出時間。

## 需要另做的決定

- **幀數與幀率預設**：建議提供「H3：24 fps、17k+5」與「Wan 2.2：16 fps、4n+1」兩組預設，並把上限由「10 秒」改成容許 243 格。
- **瀏覽器範圍**：建議 MVP 正式支援桌面版 Chrome／Edge；Firefox、Safari 至少保留 PNG 序列。
