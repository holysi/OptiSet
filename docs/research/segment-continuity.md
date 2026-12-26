# 長鏡頭段分段生成時如何銜接

查證日期：2026-12-26。對應票券：[#37](https://github.com/holysi/OptiSet/issues/37)。
前置資料：[H3 輸入規格](https://github.com/holysi/OptiSet/blob/research/minimax-h3-inputs/docs/research/minimax-h3-inputs.md)、[Wan 2.2 輸入規格](https://github.com/holysi/OptiSet/blob/research/wan-22-inputs/docs/research/wan-22-inputs.md)。

方法：讀官方文件、模型卡、訓練程式與 ComfyUI 原始碼（commit `42fcf29`，最新正式版為 v0.50.0）。**沒有下載權重，也沒有實際生成。**

標示：沒有標記的句子有來源明載。**【推論】** 由程式或文件推得，來源沒有明講。**【非官方】** 個人或社群實測。**【未證實】** 找不到可靠來源。

用詞：**機位**是一台相機；**切換**是機位之間的硬切；**連續段**是兩次切換之間、同一機位的一段（本文暫用，尚未進 `CONTEXT.md`）。

## 結論

1. **H3 支援續接，Wan 2.2 Fun Control 在 ComfyUI 內建節點上不支援。** H3 可把上一段的尾端影格釘在下一段開頭。Wan 的模型有首格輸入，但內建節點沒有開放，要改用 VideoX-Fun 的節點。
2. **只把控制素材切開、各自生成，接點不會相符。** 控制素材只約束動作與構圖，外觀由每次生成的雜訊決定。使用者必須依序生成，並把上一段結果帶進下一段。
3. **同一連續段內要重疊：H3 22 格、Wan 5 格。** 官方沒有替這兩條控制路線規定重疊格數，這是依各自格點與範例選的值。
4. **切換處一律斷檔，不重疊。** H3 官方支援一次生成多個鏡頭，但 Fun ControlNet 與 Wan Fun Control 都沒有說明能否處理控制素材中的硬切。
5. **過短的片段延長算圖到安全長度，生成後再裁掉。** H3 至少 124 格，Wan 固定 81 格。不要停格，也不要跨過切換去湊格數。

## 1. 續接能力

### MiniMax H3

| 方式 | 格數與限制 | ComfyUI 做法 | 能否與控制素材並用 |
|---|---|---|---|
| 首格圖、尾格圖 | 各 1 張 | `MiniMaxH3ImageToVideo` 的 `first_frame`、`last_frame` [1] | 使用 `fl2va` 模型；此節點不收參考影片 |
| **釘住一段影格** | 1 格，或 `17k+5` 格（5、22、39…），可放在任意位置 | `MiniMaxH3AddGuide` [1][2] | 與參考影片：**可以**，文件明說可接 R2V 節點 [2]。與 Fun ControlNet：**【推論】** 可以，兩者作用於不同位置，但沒有官方範例 |
| 參考影片當續接來源 | 至多 3 支、每支 2–15 秒、合計 15 秒內 [3] | R2V 節點，提示詞標為 `video continuation` [4] | 會占用控制素材的參考影片額度；屬軟性引導 |
| 遮罩續寫 | 遮罩 0 保留、1 重生 | 潛在空間雜訊遮罩 [2] | **【推論】** 可以 |
| 情境視窗 | 視窗預設 124、重疊預設 39，皆為 `17k+5` | `MiniMaxH3ContextWindows`，需 0.44.0 以上 [2] | 見下方「不切檔的替代路線」 |

重點：

- 官方的續接範例是取上一段的 **22 格**，釘在下一段的第 0 格 [2][5]。
- 釘住的影格是條件，不是複製：取樣仍從空白開始 [2]。所以新檔開頭的重疊格應丟掉，改用上一段的畫面 **【推論】**。
- 文件明說：分開生成的片段不共享場景，「第二段不會接續第一段，接點在時間軸上對不起來」，應把上一段的最後幾格釘在第 0 格 [2]。
- 誤差會累積，臉部紋理最先劣化，加速 LoRA 更快出現。官方建議用較短的連續鏡頭，在劣化明顯前切換 [6]。
- **【非官方】** 有人用 22 格加 22 格的潛在尾端續接，把 8 段接成 39 秒；多數接縫看不出來，但有一處手部瞬移 [7]。另一份防劣化 LoRA 的測試以 39 格續接 10 段、約 37 秒；不用該 LoRA 時，四種加速模型的臉部紋理變化平均為 +25% 到 +261% [8]。兩者都沒有使用控制素材。

### Wan 2.2 Fun Control 14B

| 方式 | 官方程式（VideoX-Fun） | ComfyUI 內建節點 |
|---|---|---|
| 首格圖、尾格圖 | 支援。推論參數有 `start_image`、`end_image`，可與控制影片並用 [9][10] | **沒有開放。** `Wan22FunControlToVideo` 只有 `ref_image` 與 `control_video`。程式內有 `start_image` 的處理，但輸入在加入節點時就被註解掉 [11][12] |
| 多格起始片段 | 節點收多張 `start_image`，會依張數保留開頭影格 [10][13] | 沒有 |
| 參考圖 | 支援 | 支援 1 張 |
| 重疊格、續接影片 | 沒有專用功能或說明 | 沒有 |
| 情境視窗 | 沒有 | `Wan Context Windows`，預設視窗 81、重疊 30 [14] |

重點：

- 公開的訓練程式會隨機保留開頭 **1–4 格**，要求模型補完其餘影格；選中「只保留開頭」的機率為 15%，「頭尾都保留」為 10% [15]。官方訓練指令也開啟這個選項 [16]。因此架構與訓練都考慮了「首格加控制影片」。**【未證實】** 已發布的權重是否就用這組設定訓練。
- `ref_image` 不等於首格。訓練時，參考圖若剛好是第一格，會停用參考圖通道、改走首格通道 [17]。所以把上一段的尾格接到 `ref_image`，只能帶入外觀，不保證接點對齊 **【推論】**。ComfyUI 範本把起始圖接在 `ref_image`，也屬於這種用法 [18]。
- 不要改用舊的 `WanFunControlToVideo` 來取得 `start_image`。它不送出遮罩，而 2.2 版模型有 52 個輸入通道，遮罩排在控制與首格之間，通道會錯位 **【推論，依原始碼】** [11][19]。
- 同系列的先例：Wan-Animate 官方程式以 77 格為一段，重疊格數「建議為 1 或 5」[20]；ComfyUI 的 Animate 節點預設取上一段 5 格 [11]。VACE 官方建議長影片以 5 秒逐段生成，再用 `firstclip` 延伸維持連貫 [21]。
- 內建節點的替代方案是 Wan2.2-VACE-Fun：`WanVaceToVideo` 收控制影片與逐格遮罩，可在開頭放上一段的真實影格、其餘放控制素材。**【推論】** 官方沒有 2.2 版的這種範例。

### 不切檔的替代路線：情境視窗

兩者都能讓 ComfyUI 在一次生成中，用重疊視窗處理長片，因此理論上可以吃一整支長控制素材。但不應當成預設：

- **H3 Fun ControlNet 會用錯格。** 控制程式每次都從控制影片的第 0 格取用，沒有讀取視窗位置，所以每個視窗都會拿到第一個視窗的控制畫面 **【推論，依原始碼】** [1]。沒有找到官方說明或議題。
- **H3 參考影片會正確切片**，條件是參考影片與目標等長；此功能自 v0.48.0 起才有 [22][23]。但 2 分鐘的參考影片遠超過官方的 15 秒上限 [3]，效果**未證實**。
- H3 文件說：鏡頭移動或人物走過背景時，視窗接合處會變形，這類片段應「生成較短的片段再接起來」[2]。這正是 OptiSet 的常見用途。每個視窗也會收到完整提示詞，所以切換時間對不上 [2]。
- Wan 的控制影片會跟著視窗切片 **【推論，依原始碼】** [14][19]，但沒有官方的 Fun Control 長片範例。

## 2. 重疊幾格

| | H3 | Wan 2.2 Fun Control |
|---|---|---|
| 建議重疊 | **22 格**（0.92 秒） | **5 格**（0.31 秒） |
| 依據 | 必須是 `17k+5`；22 是官方續接範例的長度 | 同系列 Animate 使用 1 或 5；公開訓練程式保留 1–4 格 |
| 每檔最大格數 | 243 | 81 |
| 每檔淨增 | 221 格 | 76 格 |
| 2 分鐘不切換所需檔數 | 13 | 26 |

- 重疊再短會失去動作速度的資訊：單一影格無法表示移動方向 **【推論】**。更長則增加生成量；H3 若接縫明顯，可改用 39 格（2 分鐘 14 檔）。
- 節點限制的是「釘住的長度」，不是「檔案間的重疊長度」。重疊可以更長，只要取其中 22 格來釘即可。這讓最後一檔可以往前拉。
- Wan 重疊 5 格時，使用者只用 1 格首格圖也適用：取上一檔中與新檔第 0 格**同一時間**的影格，不是最後一格。

### 接合方式

設新檔的起點比上一檔晚 `s` 格，釘住 `g` 格（H3 為 22；Wan 為 1–4，或試驗 5）：

1. 從上一段**生成結果**取第 `s` 到 `s+g-1` 格，作為新檔的起始影格。
2. 用新檔的控制素材生成。
3. 接合時，上一段用到第 `s+g-1` 格，之後改用新檔的第 `g` 格起。

接點要緊跟在釘住的影格之後。兩段在那之後各自生成，即使控制素材相同，畫面也會逐漸不同 **【推論】**。

## 3. 控制素材中間含有切換

| 路線 | 來源怎麼說 | 判斷 |
|---|---|---|
| H3 提示詞 | 官方支援多鏡頭，格式為 `[Shot 2] At 00:03.500, the camera cuts to...` [24] | 模型能生成切換 |
| H3 參考影片 | 官方指南說參考影片可提供「運鏡、**切換**、節奏或時間結構」[4] | 有文件支持，但屬軟性引導，不保證切在同一格 |
| H3 Fun ControlNet Union（v1、2.0） | 模型卡、教學與訓練說明都沒提到切換 [25][26][27] | **未證實** |
| H3 情境視窗 | 切換時間會對不上，應寫成單一連續場景 [2] | 不適用 |
| Wan 2.2 Fun Control | 模型卡與訓練說明都沒提到切換 [28][16] | **未證實**；風險較高 |

補充：

- 阿里 PAI 的資料前處理工具用 PySceneDetect 偵測場景變化，並在該處把影片切開 [29]。該文件是替 EasyAnimate 寫的，不能證明 Fun Control 用同樣的資料；但它顯示單鏡頭片段是此團隊的慣用做法。
- 兩個模型都把數格壓成一個時間單位：Wan 為首格加每 4 格一組，H3 為每 17 格分成 1、4、4、4、4 [1][30]。切換若落在一組中間，前後兩個機位會被壓在一起，可能出現混合畫面 **【推論】**。
- **【非官方】** 一份 412 支影片的測試中，H3 用 `At` 格式寫切換，在 6 秒片段誤差為 0.01–0.13 秒 [31]。另一份實測發現，參考影片中的切換是很強的時間提示，但不到一秒的鏡頭可能消失；其作法是在切換處分段 [32]。

因此**預設在每個切換處斷檔**。好處是新檔的第一格就是切換後的第一格，不依賴模型理解硬切；代價是檔案變多，角色外觀要靠參考圖維持。

切換後**不要**釘上一段的尾格，因為那是另一個機位的構圖，會把畫面拉回舊視角 **【推論】**。應使用同一組角色參考圖與相同的外觀描述。切換也讓續接誤差重新開始計算，所以是長片的天然斷點 **【推論】**。

## 4. 過短的片段

| | 節點可接受的最短值 | 訓練或官方範圍 | 建議最短檔案 |
|---|---|---|---|
| H3 | 5 格 [1] | 訓練約 124–362 格 [2]；官方規格 4–15 秒 [3] | **124 格** |
| H3 參考影片 | 5 格，否則報錯 [1] | 每支 2–15 秒 [3] | 同上 |
| Wan 2.2 Fun Control | 1 格 [11] | 81 格 [28] | **81 格** |

官方沒有「短片段該怎麼處理」的建議。工具本身的行為如下：

- ComfyUI 的 H3 ControlNet：控制影片太短時，停在最後一格 [25]。
- ComfyUI 的 H3 參考影片：往下裁到 `17k+5` 格 [1]。
- VideoX-Fun 的 H3 控制流程：依控制影片長度往下裁，從不補格 [27]。
- ComfyUI 的 Wan Fun Control：控制影片太短時，其餘部分留空，等於後段沒有控制 **【推論，依原始碼】** [11]。

所以 OptiSet 應自己輸出合法且足夠長的檔案，不要交給下游補。OptiSet 是 3D 算圖，可以**讓同一機位繼續拍過切換點**，得到真實的動作與畫面，生成後再裁掉。這比停格好，因為停格會要求模型生成突然靜止的人物 **【推論】**。

不建議的作法：

- **停格或重播補滿**：動作不自然。
- **直接輸出 5–107 格**：節點能跑，但低於 H3 訓練範圍，品質未證實。
- **把幾個短片段併成一檔**：等於在檔案中放入切換。若切換很密，日後可替 H3 參考影片另開選項，並附上切換時間的提示詞。

## 5. 建議的切檔規則

常數：

| | fps | 合法格數 | 最大 `L` | 最小 `M` | 重疊 `O` |
|---|---|---|---|---|---|
| H3 | 24 | `17k+5` | 243 | 124 | 22 |
| Wan | 16 | `4n+1` | 81 | 81 | 5 |

1. 先在每個切換處切開，得到數個連續段，彼此不重疊。
2. 連續段長 `D ≤ L`：輸出一檔，格數為不小於 `max(D, M)` 的最小合法值。多出的格數由同一機位延長算圖，並標示為「可裁掉」。
3. 連續段長 `D > L`：第 `i` 檔從 `i × (L − O)` 開始，每檔 `L` 格。
4. 最後一檔的格數取不小於 `max(剩餘格數含重疊, M)` 的最小合法值，並**把起點往前拉**，讓結尾剛好落在連續段結尾。重疊因此會大於 `O`，但不必延長。ComfyUI 的固定視窗也用同樣方式處理結尾 [14]。

例子：

| 連續段 | 檔案（連續段內的格號，含頭尾） |
|---|---|
| H3 60 格 | 0–123；60 之後可裁掉 |
| H3 300 格 | 0–242、176–299（重疊 67） |
| H3 600 格 | 0–242、221–463、442–599 需 158 格，取合法值 158，剛好不必往前拉（重疊 22） |
| Wan 100 格 | 0–80、19–99（重疊 62） |

`L` 應可調小。官方文件指出長片會先耗盡顯示記憶體 [6]；本專案在 RTX 4060 Ti 16GB 實測過的是 124 格，不是 243 格。另有未解決的回報指出，近期版本生成 243 格時出現網格雜紋，124 格正常 [33]。以 124 格切 2 分鐘不切換的鏡頭段需 29 檔。

## 6. 對後續決定的影響

1. **「超過上限時不自動切段」的決策要改。** `docs/decisions.md` 目前是讓使用者選起始格。
2. **深度範圍要跨檔一致。** 目前依該次輸出的影格計算遠近範圍。若每檔各算一次，同一時間的重疊格會有不同灰階，接點會跳。應以整個連續段計算一次；不同機位是否共用，可另行決定。
3. **Wan 的取樣時間要用整個鏡頭段的 16 fps 格點。** 切換後的檔案從切換後第一個 16 fps 時間點開始，不要每檔重新起算，否則多次切換會累積時間誤差。
4. **所有畫面類型共用同一份切檔表**，才能維持逐格對齊。
5. **需要一份接合清單**，至少記錄每檔的機位、起訖格、與上一檔的位移、該釘的影格範圍、接合格，以及可裁掉的範圍。檔名應帶順序與機位。
6. **輸出視窗要說明必須依序生成**，並提醒 Wan 內建節點沒有首格輸入。否則使用者會以為有重疊就能自動接上。
7. **生成量很大。** 依本專案實測，Wan 每檔 81 格約 4–12 分鐘，26 檔約 1.7–5.2 小時，且只算一種畫面類型、一次成功。H3 124 格每檔約 7–11 分鐘，29 檔約 3.4–5.3 小時。
8. **外觀參考圖變重要。** 跨機位的一致性主要靠它，OptiSet 只能提供控制素材。
9. **延長算圖需要定義機位在切換點之後的行為**：運鏡關鍵影格用完後停在最後鏡位，假人動作照常繼續。

## 7. 未證實與建議實測

- H3：Fun ControlNet 與 `MiniMaxH3AddGuide` 並用的效果，以及釘住 22 格能否壓過控制素材或參考影片的差異。
- H3：釘 5、22、39 格的接縫差異；串接 13 段後的劣化程度。
- H3：同一檔含切換時，深度與骨架控制能否切在正確影格。
- Wan：VideoX-Fun 節點以 1、4、5 格起始加控制影片的效果，以及它能否在 16GB 顯示卡執行。
- Wan：只用相同 `ref_image`、不釘首格時，接縫有多明顯。
- Wan：情境視窗搭配完整長控制素材的效果。
- 兩者：低於建議最短格數時，品質實際下降多少。
- 已發布的 Fun Control 與 Fun ControlNet 權重，訓練資料是否排除含切換的影片。

**最值得先做的實測**：取一段約 15 秒、有運鏡的單一機位素材，切成兩檔。H3 比較「不釘」與「釘 22 格」；Wan 比較「只用 `ref_image`」與「VideoX-Fun 首格」。這能直接驗證重疊值是否足夠。

## 來源

1. ComfyUI，H3 節點原始碼：<https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy_extras/nodes_minimax_h3.py>；時間分組見 <https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy/ldm/minimax/model.py>
2. ComfyUI 文件，H3 原生工作流程（含 Add Guide、情境視窗）：<https://docs.comfy.org/tutorials/video/minimax/minimax-h3-native>
3. MiniMax H3 模型卡：<https://huggingface.co/MiniMaxAI/MiniMax-H3>
4. MiniMax 參考模式提示詞指南：<https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_ref_en.md>
5. ComfyUI PR 15439，Add Guide：<https://github.com/Comfy-Org/ComfyUI/pull/15439>
6. ComfyUI 文件，H3 總覽（Chaining clips）：<https://docs.comfy.org/tutorials/video/minimax/minimax-h3>
7. 【非官方】39 秒續接實測：<https://civitai.com/models/3038677>
8. 【非官方】H3 Anti-Burn LoRA：<https://huggingface.co/Imagineer13/H3-Anti-Burn-LoRA>
9. VideoX-Fun，Fun Control 推論範例：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/examples/wan2.2_fun/predict_v2v_control_ref.py>
10. VideoX-Fun，ComfyUI 節點：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/comfyui/wan2_2_fun/nodes.py>
11. ComfyUI，Wan 節點原始碼：<https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy_extras/nodes_wan.py>
12. ComfyUI，加入 2.2 Fun Control 的提交：<https://github.com/Comfy-Org/ComfyUI/commit/560d38f34>
13. VideoX-Fun，起始影格處理：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/videox_fun/utils/utils.py>
14. ComfyUI，情境視窗節點與排程：<https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy_extras/nodes_context_windows.py>、<https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy/context_windows.py>
15. VideoX-Fun，`get_random_mask`：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/videox_fun/data/utils.py>
16. VideoX-Fun，Fun Control 訓練說明：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/scripts/wan2.2_fun/README_TRAIN_CONTROL.md>
17. VideoX-Fun，Fun Control 訓練程式：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/scripts/wan2.2_fun/train_control.py>
18. ComfyUI 範本，Wan 2.2 Fun Control：<https://github.com/Comfy-Org/workflow_templates/blob/0b7d926a3ea5e40a26e930dae06813d79c572b45/templates/video_wan2_2_14B_fun_control.json>
19. ComfyUI，模型條件處理：<https://github.com/Comfy-Org/ComfyUI/blob/42fcf290e59d10fc02f0ffeda9a2be8232402b88/comfy/model_base.py>；52 通道見 <https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control/blob/main/high_noise_model/config.json>
20. Wan 官方，Animate 推論程式：<https://github.com/Wan-Video/Wan2.2/blob/main/wan/animate.py>
21. VACE 使用指南：<https://github.com/ali-vilab/VACE/blob/main/UserGuide.md>
22. ComfyUI PR 17989，情境視窗切分參考影片：<https://github.com/Comfy-Org/ComfyUI/pull/17989>
23. ComfyUI v0.48.0：<https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.48.0>
24. MiniMax 基本模式提示詞指南：<https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md>
25. ComfyUI 文件，H3 Fun ControlNet：<https://docs.comfy.org/tutorials/video/minimax/minimax-h3-fun-controlnet>
26. H3 Fun ControlNet Union 2.0 模型卡：<https://huggingface.co/alibaba-pai/MiniMax-H3-Fun-Controlnet-Union-2.0>
27. VideoX-Fun，H3 控制訓練與推論說明：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/scripts/minimax_h3_fun/README_TRAIN.md>
28. Wan2.2-Fun-A14B-Control 模型卡：<https://huggingface.co/alibaba-pai/Wan2.2-Fun-A14B-Control>
29. VideoX-Fun，影片前處理說明：<https://github.com/aigc-apps/VideoX-Fun/blob/dca3c6db1c70bf3fda48064534695d6a4c6d11f7/videox_fun/video_caption/README.md>
30. Wan 技術報告：<https://arxiv.org/abs/2503.20314>
31. 【非官方】H3 時間格式測試：<https://huggingface.co/MiniMaxAI/MiniMax-H3/discussions/132>
32. 【非官方】H3 Ref2VA 實測筆記：<https://github.com/Klimentios/Klimentios/blob/main/writing/minimax-h3-field-notes.md>
33. ComfyUI 議題 18455，243 格網格雜紋：<https://github.com/Comfy-Org/ComfyUI/issues/18455>
