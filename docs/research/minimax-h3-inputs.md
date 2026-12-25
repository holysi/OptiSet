# MiniMax H3 能接受的控制輸入與授權

查證日期：2026-12-26。對應票券：[#2](https://github.com/holysi/OptiSet/issues/2)。
標示說明：**【推論】** 是由來源推得、來源沒有明講；**【未證實】** 是沒有找到第一手來源。授權段落是條文整理，不是法律意見。

## 結論

1. **本機主路線是 Fun ControlNet Union，直接吃 OptiSet 的深度與骨架影片。** v1 支援 Canny、Depth、HED、MLSD、Pose；2.0 再加 Scribble、Layout、Gray。沒有「打光」或「實心色塊」這兩種控制類型。
2. **打光、色塊、灰模只能當參考影片（Reference to Video）**，由提示詞說明用途，屬於軟性引導，不保證逐格對齊。
3. **輸出規格應以 24 fps、`17k+5` 格、1344×768 或 768×1344 為準。** 10 秒應輸出 243 格，不是 240 格。1080p 控制素材在本機流程會被縮小，沒有額外好處。
4. **RTX 4060 Ti 16GB 應可執行，但要靠系統記憶體卸載。** 有兩份其他 16GB 顯示卡跑完 ControlNet 的紀錄；4060 Ti 本身的速度未證實，需實測。
5. **授權：開放權重排除歐盟、英國、南韓、美國，連生成影片的使用與展示地區也受限。** 台灣不在排除名單；年營收 2,000 萬美元以下可免費商用，但有標示義務。
6. **OptiSet 只輸出自己算圖的控制素材、不含模型，應不受該授權約束【推論】。** 但用本機 H3 生成的示範影片不宜放上全球可見的網站。

## 各路線比較

| 路線 | 執行位置 | 控制輸入 | 數量與長度 | 輸出規格 | 對 OptiSet 的用途 |
|---|---|---|---|---|---|
| Fun ControlNet Union（v1／2.0） | 本機 | 一支控制影片：Canny、Depth、HED、MLSD、Pose；2.0 加 Scribble、Layout、Gray。可加遮罩與來源影片做局部重繪 [1][2][3] | 5–15 秒；過長截尾，過短停在最後一格 [1] | 24 fps、`17k+5` 格、寬高為 32 的倍數 [1][2] | **深度、骨架的首選** |
| Reference to Video，本機節點 | 本機 | 任意 RGB 參考影片、圖片、聲音 [3][4] | 圖 9、影片 3、聲音 3 [4]；官方規格為每支影片 2–15 秒、合計 15 秒內、混合至多 12 檔 [5] | 同上 | 打光、灰模、色塊、運鏡參考 |
| Reference to Video，Partner Node | API | 同上 [6] | 影片至多 3 支、每支 2–15 秒、合計 15 秒內、23.976–60 fps [6] | H3：768P／2K，4–15 秒；H3 Max：480P／768P，5–15 秒 [6] | 免本機顯示卡的替代路線 |
| H3 Max Camera Control | API | **一張圖**加方位角、仰角、距離，或 `camera_info`；不收影片 [7] | 1–15 秒 [7] | 480P／768P／1080P [7] | 只能指定終點，不適合重現 OptiSet 運鏡 |
| fal H3 Max 3D-to-video | API | 一支 3D 預覽影片，加至多 8 張參考圖與文字說明 [8][9] | 至多 15 秒、32 個鏡頭 [9] | 480P／768P／1080P，長度跟隨來源 [9] | **最貼近 OptiSet 的灰模輸出** |

## 控制素材規格

### 建議 OptiSet 的輸出設定

| 項目 | 建議值 | 依據 |
|---|---|---|
| 幀率 | 固定 24 fps | 模型輸出 24 fps [5]；本機參考節點把輸入一律當成 24 fps，不讀檔案資訊 [4] |
| 格數 | 5 秒 124、10 秒 243、15 秒 362 | `17k+5` 格點，訓練範圍約 124–362 格 [10] |
| 尺寸 | 橫式 1344×768、直式 768×1344；草稿 864×480 | 訓練解析度約 1 百萬像素，超過後變慢且不增細節 [10] |
| 深度 | 灰階、近亮遠暗 | 觀察 2.0 官方範例影片所得 [11]；模型卡只寫 monocular depth map，未明訂方向 |
| 骨架 | 黑底、彩色 DWPose，含手指與臉部點 | 模型卡指定 DWPose [2]；手與臉為官方範例影片所見 [12] |
| Layout | 白底、每個主體一個彩色**外框** | 模型卡 [2] 與官方範例 [13]；不是實心色塊 |
| API 檔案 | MP4／MOV、H.264／H.265、50 MB 以下、邊長 256–5760、長寬比 0.4–2.5 | MiniMax API 文件 [14] |

### 容易出錯的地方

- **240 格會被裁短。** 本機參考節點把影片格數往下取到 `17k+5`，所以 240 格只剩 226 格；ControlNet 節點則會重複最後一格補足 [3]。輸出 243 格可同時避開兩種情況。
- **長寬比不符時處理方式不同。** ControlNet 節點置中裁切，參考節點直接縮放 [3]。1344×768 是 1.75，不是精確的 16:9，所以應直接以目標尺寸算圖。
- **一個 ControlNet 節點只收一支控制影片** [3]。程式碼看來可以串接多個節點，同時使用深度與骨架 **【推論，未測】**。
- **ControlNet 可與參考圖並用。** 官方範本就是把 ControlNet 接在 Reference to Video 節點上 [15]，因此能用深度或骨架控制動作，用圖片控制外觀。
- **2.0 版已有 ComfyUI 格式權重** [16]，節點程式也處理了 2.0 的遮罩差異 [3]。但官方教學與範本仍使用 v1 [1]；支援 2.0 的最低 ComfyUI 版本未證實。

### 打光、色塊與灰模

- 官方參考模式指南允許參考影片只提供動作、運鏡、剪接或節奏 [17]，沒有列出打光或色塊的專用控制。
- 2.0 的 Gray（亮度影片）是最接近打光的控制類型，但它同時綁住整個畫面的明暗與內容 **【推論】**，是否適合只傳達打光需實測。
- 個人實測（非官方）：RTX 5090 上以 Blender 灰模作參考影片，左右位置與前後順序保持正確，但確切距離與小動作會偏移 [18]。另一測試以深度影片作參考，動作大致跟上，手臂角度仍不準，且有一次輸出變黑 [19]。
- fal 端點也聲明幾何、鏡頭路徑與動作只是接近，不保證精確 [8]。

### 運鏡

Camera Control 只指定鏡頭終點，而且是目標值：文件說設定 90 度時，常落在 30–90 度之間 [7]。要重現 OptiSet 的關鍵影格運鏡，應使用逐格算圖的深度影片或 3D-to-video，不要換算成角度參數 **【推論】**。

## 本機可行性與速度

### 檔案大小

[Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3) 的量化檔 [16]：

| 檔案 | 大小 |
|---|---|
| ref2va 主模型 `pruned_w6a8`／`pruned_int8_convrot` | 15.98／20.97 GB |
| 文字編碼器 `nvfp4_awq` | 15.69 GB |
| Fun ControlNet v1／2.0（int8） | 2.30／4.53 GB |
| 影片 VAE（int8）＋聲音 VAE | 2.81＋0.61 GB |

全部加起來遠超過 16GB，必須把權重放在系統記憶體，分批送進顯示卡。

### 16GB 顯示卡實測

都來自 ComfyUI 官方議題 [#16230](https://github.com/Comfy-Org/ComfyUI/issues/16230) 的使用者回報 [20]：

| 顯示卡 | 系統記憶體 | 設定 | 時間 |
|---|---|---|---|
| RTX 5080 Laptop 16GB | 32 GB | 864×480、124 格、20 步、v1 骨架 | 341 秒 |
| RTX 4080 16GB | 64 GB | 官方 ControlNet 範本、20 步 | 477 秒 |

- 兩台都曾在取樣第一步當掉，加上 `--disable-comfy-compiler` 才完成；查證時該議題仍為開啟 [20]。
- **RTX 4060 Ti 16GB 的時間未證實。** 它的運算能力低於上述兩張卡，應預期更慢 **【推論】**。1344×768 或 10 秒片段會再增加時間與記憶體。
- 4 步加速 LoRA 可縮短取樣，但參考內容、聲音與動作品質會下降 [1][10]。
- ControlNet 範本需 ComfyUI 0.35.0 以上；`w6a8` 主模型需 0.38.0 以上 [1][10]。

### 只能走 API

- H3 Max 系列節點（含 Camera Control）為 Partner Node，按點數計費 [21]。
- fal 3D-to-video 由 fal 後訓練並代管 [8]；沒有找到可下載的權重 **【未證實】**。
- 官方 2K 重生成模組與提示詞前處理系統均未開源，只提供 API [5]。

### 費用

| 服務 | 單價 | 試算 |
|---|---|---|
| MiniMax 官方 API，H3 768P | 輸出 $0.08／秒，輸入影片 $0.08／秒 [22] | 10 秒輸出加 10 秒參考＝$1.60 |
| MiniMax 官方 API，H3 2K | 輸出、輸入各 $0.13／秒 [22] | 同上＝$2.60 |
| MiniMax 官方 API，H3 Lite 768P | 輸出、輸入各 $0.04／秒 [22] | 同上＝$0.80 |
| ComfyUI Partner Node，H3 768P | 輸出、參考影片各 27.16 點／秒 [21] | 同上＝543.2 點 |
| ComfyUI Camera Control 768P | 24.14 點／秒 [21] | 5 秒＝120.7 點 |
| fal 3D-to-video 768P | $0.08／秒，最低 5 秒，另加參考 token 費 [9] | fal 自舉例：5 秒約 $1.25 |

fal 兩個官方頁面的計價寫法不一致：介紹頁寫「前 5 秒 $0.90、之後每秒 $0.08」[8]，端點頁寫「每秒 $0.08」加 token 費 [9]。自動生成參考圖的價格也有 $0.04 與 $0.10 兩種。付費前應以端點頁當下顯示為準。

## 授權

以下條號出自 [LICENSE 原文](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)（2026-08-02 版）[23]。Fun ControlNet 2.0 也採用同一份授權 [2]。

| 問題 | 條文內容 | 條號 |
|---|---|---|
| 地區 | 適用全球，但排除歐盟、英國、南韓、美國 | I.3、I.5 |
| 生成影片的地區 | 不得在適用地區以外使用、重製、散布或展示模型**及其輸出** | V.4、附件 A 第 1 項 |
| 營收門檻 | 商業產品與服務年營收超過 2,000 萬美元，須事先取得書面授權 | IV.1 |
| 介面標示 | 使用 H3 的商業產品或服務，**必須**在介面明顯標示「MiniMax H3」 | IV.2 |
| 「Powered by MiniMax H3」 | 屬**鼓勵**，不是強制 | III.3 |
| 散布模型 | 須附授權全文與 NOTICE 檔，標明修改 | III.1、III.2、III.4 |
| 生成影片權利 | MiniMax 不主張權利，使用者自負責任 | VI.4 |
| 公開生成內容 | 須清楚標示為機器生成 | 附件 A 第 12 項 |
| 訓練其他模型 | 不得用模型或輸出改進其他 AI 模型 | V.3 |
| 提供生成服務 | 須約束使用者、建立防護與檢舉機制 | V.2、V.5 |

### 次級部落格說法的查核

- 「排除美國、歐盟、英國、南韓」：**正確**。官方問答也確認，並說明是暫時限制，受限地區可另外申請 [24]。
- 「必須標示 Powered by MiniMax H3」：**不精確**。該句是鼓勵；強制的是商業產品介面要標示「MiniMax H3」。

### 生成影片能否商用

- **本機生成**：在適用地區內、年營收 2,000 萬美元以下可以，且影片也只能在適用地區內使用。ComfyUI 官方的授權說明採相同解讀 [10]。同一頁上方另有一句「本機輸出商用需購買授權」，沒有寫出這項例外；以授權原文與該頁下方的詳細說明為準。
- **Comfy Cloud**：ComfyUI 表示已含商用權 [10]。
- **fal**：fal 表示 3D-to-video 輸出可用於商業專案 [8]。
- **MiniMax 官方 API**：官方問答說 API 全球可用 [24]。但授權原文的「輸出」定義也包含代管服務的結果（I.12），API 服務條款是否排除上述地區限制，本次未能確認 **【未證實】**。

### OptiSet 是否受約束

| 情境 | 判斷 |
|---|---|
| 只輸出自己算圖的深度、骨架、打光影片 | 不含模型、權重或模型輸出，應不受約束 **【推論】** |
| 開發者或使用者在本機執行 H3 | 執行的人受約束；「使用」即視為接受授權（前言） |
| 隨附 ComfyUI 範例工作流程，不含權重 | 風險低，但「基於 H3 的作品」定義寬（I.11），未有明確答案 **【推論】** |
| OptiSet 直接呼叫 ComfyUI 執行 H3 | 可能算「使用 H3 的產品」，觸發介面標示與使用者約束 **【推論】** |
| 內建權重或提供代管生成 | 明確受約束，須履行 III、IV、V 條 |
| 官網展示本機 H3 生成的影片 | 美國、歐盟等地可看到，牴觸 V.4 的風險高 **【推論】** |

## 對規格的影響

1. MVP 的深度與骨架有明確下游用途，應保留。
2. 打光與色塊沒有專用控制，需先以參考影片或 Gray 實測，再決定是否保留。
3. 輸出預設應新增「MiniMax H3」：24 fps、`17k+5` 格、1344×768／768×1344。
4. **需要決定**：公開示範影片用什麼生成。建議不要使用本機 H3 輸出，改用已確認條款的服務或其他模型。
5. **需要決定**：是否讓 OptiSet 直接驅動 ComfyUI。只輸出檔案的授權風險最低。

## 尚未證實

- RTX 4060 Ti 16GB 的實際速度、可用解析度與所需系統記憶體。
- 打光影片與色塊影片對 H3 的實際控制效果。
- 同時串接深度與骨架 ControlNet 的效果。
- MiniMax 官方 API 輸出在排除地區的商用條款。
- fal H3 Max 權重是否公開。

## 來源

1. ComfyUI 文件，Fun ControlNet Union：<https://docs.comfy.org/tutorials/video/minimax/minimax-h3-fun-controlnet>
2. Fun ControlNet Union 2.0 模型卡：<https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0>
3. ComfyUI 節點原始碼：<https://github.com/Comfy-Org/ComfyUI/blob/master/comfy_extras/nodes_minimax_h3.py>
4. ComfyUI 文件，原生工作流程：<https://docs.comfy.org/tutorials/video/minimax/minimax-h3-native>
5. MiniMax H3 模型卡：<https://huggingface.co/MiniMaxAI/MiniMax-H3>；發布公告：<https://www.minimax.io/news/minimax-h3-open-source>
6. ComfyUI 文件，Reference 節點：<https://docs.comfy.org/built-in-nodes/MinimaxHailuo03ReferenceNode>
7. ComfyUI 文件，Camera Control 節點：<https://docs.comfy.org/built-in-nodes/MinimaxHailuo03MaxCameraControlNode>
8. fal 介紹頁：<https://fal.ai/h3-max-3d-to-video>
9. fal 端點頁：<https://fal.ai/models/minimax/h3-max/3d-to-video>
10. ComfyUI 文件，MiniMax H3 總覽：<https://docs.comfy.org/tutorials/video/minimax/minimax-h3>
11. 2.0 深度範例：<https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0/blob/main/asset/depth.mp4>
12. 2.0 骨架範例：<https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0/blob/main/asset/pose.mp4>
13. 2.0 Layout 範例：<https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0/blob/main/asset/layout.mp4>
14. MiniMax 影片生成 API：<https://platform.minimax.io/docs/api-reference/video-generation-v2-create>
15. ComfyUI 範本頁：<https://comfy.org/hub/workflows/minimax-h3-fun-controlnet-union/>
16. ComfyUI 格式權重清單：<https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main>
17. MiniMax 參考模式提示詞指南：<https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_ref_en.md>
18. 個人實測，Blender 灰模：<https://ai-muninn.com/en/blog/blender-blocking-h3-ref2va-rtx5090>
19. 個人實測，深度影片：<https://ai-muninn.com/en/blog/dance-depth-h3-palace-rtx5090>
20. ComfyUI 議題 16230：<https://github.com/Comfy-Org/ComfyUI/issues/16230>
21. ComfyUI Partner Node 價格：<https://docs.comfy.org/tutorials/partner-nodes/pricing>
22. MiniMax API 價格：<https://platform.minimax.io/docs/guides/pricing-paygo>
23. MiniMax H3 LICENSE：<https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE>
24. MiniMax 授權問答：<https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/QA-about-License.md>
