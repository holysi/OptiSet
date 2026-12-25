# Wan 2.2 能接受的控制輸入

對應票券：[#3](https://github.com/holysi/OptiSet/issues/3)。查證日期：2026-12-26。
方法：讀官方模型卡、原始碼與 ComfyUI 文件，並檢視官方範例影片的畫面。**沒有下載模型權重，也沒有在本機實際生成影片**；凡是需要實測才能確認的，都標為「未驗證」。

## 結論

1. **OptiSet 的深度與骨架，Wan 2.2 都能直接吃。** 首選是 Wan2.2-Fun-A14B-Control：ComfyUI 有內建節點與官方範例流程，Apache 2.0 可商用。
2. **打光畫面沒有對應的控制輸入。** 查到的 2.2 變體都沒有列出「打光」這種控制條件。
3. **實心角色色塊不是 Wan 2.2 官方列出的控制類型。** 唯一明確吃「每人一色」遮罩的是 SCAIL-2，它建立在 Wan **2.1** 上，並需要搭配動作影片。
4. **VACE 沒有官方 2.2 版。** 現有的 Wan2.2-VACE-Fun-A14B 是阿里 PAI 團隊以 VACE 方案訓練的 Fun 變體，不是 VACE 原團隊或 Wan 官方發布。
5. **輸出規格：** 幀數必須是 4n+1、寬高必須是 16 的倍數。14B Fun 系列以 81 幀、16 fps 訓練，約 5 秒，所以 10 秒片段超出訓練長度，應規劃分段。
6. **多人是主要風險。** Wan-Animate 官方流程以單人為前提；Fun Control 沒有多人說明。骨架加深度能否撐住 4 人，需要原型實測。
7. **RTX 4060 Ti 16GB：** Fun 維護者表示 16GB 可跑 480P、81 幀，但需逐層卸載到主記憶體。本機速度與品質未驗證。

## 各變體比較

| 變體 | 發布者 | 控制輸入 | 訓練或預設規格 | 授權 | 對 OptiSet 的意義 |
|---|---|---|---|---|---|
| [Fun-A14B-Control](https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control) | 阿里 PAI | Canny、深度、骨架、MLSD、軌跡，加參考圖 | 512／768／1024；81 幀、16 fps | Apache 2.0 | **首選** |
| [Fun-5B-Control](https://huggingface.co/alibaba-pai/Wan2.2-Fun-5B-Control) | 阿里 PAI | 同上 | 121 幀、24 fps | Apache 2.0 | 較輕，但官方範例自註品質多半不佳 |
| [VACE-Fun-A14B](https://huggingface.co/alibaba-pai/Wan2.2-VACE-Fun-A14B) | 阿里 PAI（非 VACE 原團隊） | Canny、深度、骨架、MLSD、軌跡，加主體參考圖；節點另收遮罩 | 512／768／1024；81 幀、16 fps | Apache 2.0 | 備選；檔案較大 |
| [Fun-A14B-Control-Camera](https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control-Camera) | 阿里 PAI | 起始圖加相機參數，**不吃控制影片** | 81 幀、16 fps | Apache 2.0 | 與 Fun Control 不能合用 |
| [Animate-14B](https://huggingface.co/Wan-AI/Wan2.2-Animate-14B) | Wan 官方 | 角色圖、骨架影片、臉部影片；替換模式再加背景與遮罩 | 77 幀；官方設定 30 fps | Apache 2.0 | 單人專用 |
| [Animate-2-14B](https://huggingface.co/Wan-AI/Wan2.2-Animate-2-14B)（2026-08） | Wan 官方 | 角色圖加**原始動作影片**，不需骨架 | ComfyUI 範例 81 幀、24 fps | Apache 2.0 | 可試餵假人彩色算圖；未驗證 |
| [S2V-14B](https://huggingface.co/Wan-AI/Wan2.2-S2V-14B) | Wan 官方 | 圖片、聲音，可加骨架影片 | 480P／720P | Apache 2.0 | 以聲音驅動，非 MVP 重點 |
| [SCAIL-2](https://huggingface.co/zai-org/SCAIL-2)（**Wan 2.1 系**） | zai-org | 角色圖、動作影片、每人一色的遮罩影片 | 81 幀；寬高為 32 的倍數 | MIT | 唯一用到色塊且主打多人 |

來源：
- Fun 系列的控制類型、解析度與幀率見 [VACE-Fun 模型卡](https://huggingface.co/alibaba-pai/Wan2.2-VACE-Fun-A14B/blob/main/README_en.md)與 [5B 模型卡](https://huggingface.co/alibaba-pai/Wan2.2-Fun-5B-Control)。5B 的品質註記見 [ComfyUI 範例流程](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/video_wan2_2_5B_fun_control.json)。
- Animate 的 77 幀與 30 fps 見 [官方設定檔](https://github.com/Wan-Video/Wan2.2/blob/1ea34ff48f87168174e12956e200b1d908b1c5ff/wan/configs/wan_animate_14B.py)。
- Animate-2 的規格見 [ComfyUI 文件](https://docs.comfy.org/tutorials/video/wan/wan-animate-2)。
- S2V 的骨架參數見 [Wan2.2 README](https://github.com/Wan-Video/Wan2.2#run-speech-to-video-generation)。
- SCAIL-2 建立在 Wan 2.1 上，見 [ComfyUI 文件](https://docs.comfy.org/tutorials/video/zai/scail2)。

一般的 T2V、I2V 與 TI2V-5B 只接受文字與圖片，不接受控制影片（[模型列表](https://github.com/Wan-Video/Wan2.2#model-download)）。

## VACE 2.2 是不是官方版

不是。
- VACE 原團隊的[模型列表](https://github.com/ali-vilab/VACE#-models)只有 Wan 2.1 與 LTX 版本。
- 查詢時，[Wan-AI](https://huggingface.co/Wan-AI) 與 [ali-vilab](https://huggingface.co/ali-vilab) 帳號下的 VACE 模型也沒有 2.2 版；詢問 2.2 支援的 [VACE #113](https://github.com/ali-vilab/VACE/issues/113) 仍未關閉。
- PAI 的模型卡寫明是「以 VACE 方案訓練」，底模為 Wan2.2-T2V-A14B（[模型卡](https://huggingface.co/alibaba-pai/Wan2.2-VACE-Fun-A14B/blob/main/README_en.md)）。

ComfyUI 可以載入它：Comfy-Org 有重新封裝的 [`wan2.2_fun_vace_*` 權重](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/tree/main/split_files/diffusion_models)，搭配 `WanVaceToVideo` 節點。但 [範例流程索引](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/index.json)中的 VACE 範例都是 2.1，沒有 2.2 專用範例。

## 畫面格式細節

### 骨架

基本格式是 DWPose／OpenPose 的 18 點、黑底彩色骨架。骨頭寬度半徑 4 像素、亮度乘 0.6，關節點為全亮圓點（[VACE 繪圖程式](https://github.com/ali-vilab/VACE/blob/48eb44f1c4be87cc65a98bff985a26976841e9f3/vace/annotators/dwpose/util.py)）。各家有差異：

| 目標 | 顏色順序 | 手 | 臉 | 腳掌 |
|---|---|---|---|---|
| Fun Control | 標準 RGB：右肩紅、軀幹右側綠 | 官方範例有畫 | 白色點 | 無 |
| 官方 VACE 2.1 | **紅藍對調**：肩膀呈藍色 | 預設不畫 | 白色點 | 無 |
| Wan-Animate | 標準 RGB | 有畫 | 另外輸入臉部影片 | **多兩段腳掌** |

- Fun 的依據是直接檢視 [PAI 範例骨架影片](https://pai-aigc-photog.oss-cn-hangzhou.aliyuncs.com/wan_fun/asset_Wan2_2/v1.0/pose.mp4)與 [ComfyUI 範例骨架影片](https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main/input/video_wan2_2_14B_fun_control_start_image_control_video.mp4)。
- VACE 的紅藍對調來自[前處理程式](https://github.com/ali-vilab/VACE/blob/48eb44f1c4be87cc65a98bff985a26976841e9f3/vace/annotators/pose.py)輸出前的通道反轉，[官方評測範例影片](https://huggingface.co/datasets/ali-vilab/VACE-Benchmark/blob/main/assets/examples/pose/src_video.mp4)的畫面也是如此。預設的骨架任務使用不含手的 [`PoseBodyFaceVideoAnnotator`](https://github.com/ali-vilab/VACE/blob/48eb44f1c4be87cc65a98bff985a26976841e9f3/vace/configs/video_preproccess.py)。
- Wan-Animate 的腳掌與線寬見[繪圖程式](https://github.com/Wan-Video/Wan2.2/blob/1ea34ff48f87168174e12956e200b1d908b1c5ff/wan/modules/animate/preprocess/human_visualization.py)：線寬隨短邊縮放，約為短邊的 1/200 再減 1。
- **矛盾之處：** Fun 維護者曾在 [VideoX-Fun #392](https://github.com/aigc-apps/VideoX-Fun/issues/392) 對一位使用者說骨架影片可能要反轉 RGB，並稱「理論上是訓練用的」。這與他們自己的範例畫面不一致。VACE-Fun-A14B 該用哪種順序也沒有文件。**兩者都未驗證。**

建議骨架輸出保留「RGB／紅藍對調」與「畫不畫手」兩個開關，用原型比較。

### 深度

灰階、**近白遠黑**，三個通道同值。PAI 的[範例深度影片](https://pai-aigc-photog.oss-cn-hangzhou.aliyuncs.com/wan_fun/asset_Wan2_2/v1.0/depth.mp4)與 [ZoeDepth 節點](https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/comfyui/annotator/nodes.py)都是如此，並以百分位數正規化。VACE 用 [MiDaS](https://github.com/ali-vilab/VACE/blob/48eb44f1c4be87cc65a98bff985a26976841e9f3/vace/annotators/depth.py)，每幀各自拉到 0–255。

這些深度圖都是由影像估測出來的相對深度。OptiSet 直接從 3D 算出的線性深度分布不同，最佳的遠近範圍**未驗證**。

### 色塊

- 官方 VACE 2.1 的 [layout 控制](https://github.com/ali-vilab/VACE/blob/48eb44f1c4be87cc65a98bff985a26976841e9f3/vace/annotators/layout.py)是**白底加彩色外框線**，不是實心色塊。VACE-Fun 2.2 的模型卡也沒有列出 layout。
- SCAIL-2 的 ComfyUI 程式依序使用純藍、紅、綠、洋紅、青、黃，並註明模型以這些確切顏色訓練，偏離會降低多人品質；動畫模式為黑底，替換模式為白底（[nodes_scail.py](https://github.com/comfyanonymous/ComfyUI/blob/9d14e3326bcb3e7ada2afbd12ec6d19cd92c9935/comfy_extras/nodes_scail.py)）。OptiSet 上限 4 人，在 6 色之內。
- SCAIL-2 的參考圖也需要同色對應的遮罩，因此 OptiSet 的色塊影片只是所需素材之一。

### 運鏡

- ComfyUI 內建的 `WanCameraEmbedding` 只有靜止、四向平移、推近、拉遠、順逆時針旋轉共 9 種，加上速度與內參；沒有環繞，也不能匯入自訂軌跡（[nodes_camera_trajectory.py](https://github.com/comfyanonymous/ComfyUI/blob/9d14e3326bcb3e7ada2afbd12ec6d19cd92c9935/comfy_extras/nodes_camera_trajectory.py)）。
- 維護者表示 Control 與 Control-Camera 目前不宜合併；同一討論串有使用者回報，只用骨架時背景不會跟著鏡頭移動（[VideoX-Fun #351](https://github.com/aigc-apps/VideoX-Fun/issues/351)）。
- 推論：OptiSet 的運鏡應靠**深度影片**帶入，不能只輸出骨架。未驗證。

## 解析度、幀率與幀數

以下節點限制來自 [nodes_wan.py](https://github.com/comfyanonymous/ComfyUI/blob/9d14e3326bcb3e7ada2afbd12ec6d19cd92c9935/comfy_extras/nodes_wan.py)：

- **寬高步進 16**；SCAIL-2 步進 32。
- **長度從 1 起、步進 4，即 4n+1。** Fun 與 VACE 預設 81，Animate 預設 77。
- 控制影片尺寸不符時，會縮放並**置中裁切**；超過長度的幀直接捨棄。
- 節點不讀取來源幀率，只逐格使用。因此幀率必須在匯出時就對，否則動作會變快或變慢。

| 秒數 | 16 fps（A14B Fun） | 24 fps（5B、Animate-2） |
|---|---|---|
| 約 5 秒 | 81 幀 | 121 幀 |
| 10 秒 | 161 幀 | 241 幀 |

- 官方基礎模型標示支援 480P 與 720P（[README](https://github.com/Wan-Video/Wan2.2#model-download)），Fun 系列訓練最高檔為 1024。**1080p 不在官方標示範圍**，且 1080 不是 16 的倍數。建議提供 832×480 與 1280×720 及其直式版本。
- 節點允許超過 81 幀，但那超出 A14B Fun 的訓練長度，品質未驗證。Animate 系列有正式的接續輸入，`Wan22FunControlToVideo` 沒有。

## 多人場景

- **Fun Control、VACE-Fun：** 模型卡沒有提到多人能力或上限。官方 VACE 2.1 的骨架評測範例確實含多人，代表輸入格式允許，**不代表身分不會混淆**。骨架顏色按肢體分配，每個人都一樣，本身無法區分角色。
- **Wan-Animate：** 遮罩擷取「只為單人影片設計」，多人需自行處理（[UserGuider](https://github.com/Wan-Video/Wan2.2/blob/1ea34ff48f87168174e12956e200b1d908b1c5ff/wan/modules/animate/preprocess/UserGuider.md)）。線上服務會拒絕多人圖，維護者表示試過多人但難以維持效果（[Wan2.2 #150](https://github.com/Wan-Video/Wan2.2/issues/150)）。
- **Animate-2：** 查閱的模型卡、ComfyUI 文件與[論文](https://arxiv.org/abs/2608.06009)都沒有找到多人支援的說明。
- **SCAIL-2：** 模型卡明說支援多角色，節點以顏色對應身分。4 人時的品質未驗證。

## RTX 4060 Ti 16GB

| 模型 | ComfyUI 量化檔 | 大小 |
|---|---|---|
| Fun-A14B-Control | fp8，高噪與低噪各一 | 各 14.3 GB |
| VACE-Fun-A14B | fp8，高噪與低噪各一 | 各 17.35 GB |
| Fun-5B-Control | bf16 | 10.0 GB |
| Animate-14B | int8 | 18.4 GB |
| Animate-2 | int8 | 16.65 GB |
| SCAIL-2 | int8 | 16.65 GB |

檔案大小取自 [Wan 2.2 封裝庫](https://huggingface.co/Comfy-Org/Wan_2.2_ComfyUI_Repackaged/tree/main/split_files/diffusion_models)、[Animate-2](https://huggingface.co/Comfy-Org/Wan-Animate-2/tree/main/diffusion_models)與 [SCAIL-2](https://huggingface.co/Comfy-Org/SCAIL-2/tree/main/diffusion_models)。高噪與低噪模型分階段使用，不必同時放進顯示記憶體。另需約 6.7 GB 的文字編碼器，因此主記憶體也要充足。

- Fun 維護者表示，使用逐層卸載時 16GB 足以生成 480P、81 幀（[HF 討論 #1](https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control/discussions/1)）。
- ComfyUI 官方在 **RTX 4090D 24GB** 上以 640×640、81 幀測得：fp8 約 520 秒，加 4 步 LoRA 後第二次約 79 秒，但動態會減弱（[文件](https://docs.comfy.org/tutorials/video/wan/wan2-2-fun-control)）。4060 Ti 會更慢，幅度未驗證。
- 社群 GGUF 可再縮小，例如 Fun Control 的 [Q4_K_M 為 9.66 GB](https://huggingface.co/QuantStack/Wan2.2-Fun-A14B-Control-GGUF)，但 GGUF 不是官方發布。
- 判斷：Fun Control fp8 或 GGUF 在 480P 可行性最高；VACE-Fun 與 Animate 系列的 fp8／int8 檔已大於 16GB，必須部分卸載。

## 授權

表中 Wan 2.2 變體的模型卡都標示 Apache 2.0，SCAIL-2 標示 MIT；兩者都允許商用。ComfyUI 文件也明說 [Fun Control 可商用](https://docs.comfy.org/tutorials/video/wan/wan2-2-fun-control)。Wan 官方聲明對生成內容不主張權利，但使用者須自行負責合法使用（[授權說明](https://github.com/Wan-Video/Wan2.2#license-agreement)）。

[Wan2.2-Lightning](https://huggingface.co/lightx2v/Wan2.2-Lightning) 加速 LoRA 也是 Apache 2.0。Wan-Animate 的進階骨架校正會另外用到 FLUX.1-Kontext-dev，其授權未在本次查證，商用前需另查。以上不是法律意見。

## 對 OptiSet 的建議

1. MVP 保留**深度**與**骨架**，以 Fun-A14B-Control 為 Wan 2.2 的驗證對象。
2. 匯出預設 16 fps、81 幀、832×480，並強制 4n+1 與 16 的倍數；另提供 24 fps。
3. 10 秒片段預設切段輸出，並允許重疊幀。
4. 打光畫面不要當成 Wan 2.2 的控制影片。可測試把打光算圖當作參考圖或 Animate-2 的動作影片。
5. 色塊是否留在 MVP，取決於要不要把 SCAIL-2 納入下游驗證。

## 尚未驗證

- Fun Control 與 VACE-Fun 在 2 至 4 人時的身分穩定度。
- 骨架顏色順序對 Fun Control、VACE-Fun 的實際影響。
- OptiSet 線性深度的最佳正規化方式。
- 深度與骨架能否混合成單一控制影片；節點每次只有一個控制影片輸入。
- 假人彩色算圖直接餵給 Animate-2 或 SCAIL-2 的效果。
- RTX 4060 Ti 16GB 的實際速度、主記憶體需求與 720P 可行性。
- 超過 81 幀的品質。
