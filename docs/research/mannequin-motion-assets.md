# 可商用並可隨產品散布的假人與動作素材

- 對應票券：[holysi/OptiSet#4](https://github.com/holysi/OptiSet/issues/4)
- 查證日期：2026-12-26
- 本文是授權條款的研究整理，**不是法律意見**。公開或收費前，請由律師確認最後選用的檔案。
- 本次沒有下載素材包、沒有接受條款，也沒有實際播放動作。凡標「未驗證」者，都還沒有第一手證據。

## 結論

**有可用的組合，但現成的舞蹈動作很少，撐不起「群舞」這個主要用途。**

| 用途 | 建議 | 授權 |
|---|---|---|
| 假人 | Quaternius **Universal Base Characters**（男女各三種體型） | CC0 |
| 基本動作 | Quaternius **Universal Animation Library 1、2** 免費版 | CC0 |
| 舞蹈（第一批） | **Mesh2Motion** 的 5 段人形舞蹈 GLB | CC0（專案方聲明） |
| 舞蹈（補充） | **Microsoft Rocketbox** 的 10 段舞蹈 FBX，需轉檔並重新對應骨架 | MIT |
| 自訂體型（備案） | **MPFB／MakeHuman** 內建素材輸出的假人 | CC0 |

1. CC0 與 MIT 都允許重製、修改與再散布，所以可以把 GLB 放在公開或收費網頁上，讓瀏覽器下載。
2. **不要內建 Mixamo。** Adobe 允許商業作品使用，但禁止散布原始角色與動作檔。Three.js 網頁必須把檔案送到使用者的瀏覽器，正好落在 Adobe 沒有明確回答的地帶。
3. 可散布的舞蹈合計約 **15 段**。其中 Mesh2Motion 的 5 段只有 1.2 到 6.4 秒，僅 2 段標示為循環。它們足以驗證 MVP 流程，不足以當成正式的舞蹈庫。
4. 要有像樣的群舞，建議**自行委託編舞與動作捕捉**，合約中取得編舞、表演與動作資料的散布權；在那之前，以使用者匯入自己的動作檔補足。

## 「可商用」不等於「可放上網頁」

| 問題 | 說明 |
|---|---|
| 能用在商業作品嗎？ | 例如輸出影片或圖片後拿去賣。多數素材都允許。 |
| 能散布原始檔嗎？ | 例如伺服器把 GLB／FBX／BVH 傳給每位訪客。**許多「免版稅」素材不允許，或沒有寫清楚。** |

純前端的 OptiSet 一定會碰到第二個問題：瀏覽器要先取得模型與動作資料才能繪圖，訪客也能從開發者工具存下檔案。改成自訂格式或加密只會增加擷取難度，不會讓原本沒有的散布權出現（這是本文的推論，不是任何授權方的說法）。

因此本文的內建門檻是：**授權文字本身就允許再散布原始檔，或另有書面授權。**

## 比較表

「可放上網頁」指可否把原始檔提供給公開或收費網頁的訪客。

| 來源 | 授權 | 商業作品 | 可放上網頁 | 骨架與手指 | 面數 | 格式 | 舞蹈動作 | 判定 |
|---|---|---|---|---|---|---|---|---|
| Quaternius Universal Base Characters | CC0 | 可 | **可** | 人形骨架；手指見下方說明 | 平均約 13k 三角面 | FBX、glTF | 無（只有角色） | **採用** |
| Quaternius Universal Animation Library 1／2 | CC0 | 可 | **可** | 通用人形骨架 | 不適用 | FBX、GLB | 第 1 版免費包至少 1 段；第 2 版未驗證 | **採用** |
| Mesh2Motion（人形） | 素材 CC0、程式 MIT | 可 | **可**，須避開例外模型 | 人形骨架 | 未驗證 | GLB、Blend | 5 段 | **採用** |
| Microsoft Rocketbox | MIT | 可 | **可**，須附版權與授權聲明 | 論文稱 56 根身體骨骼（圖說寫 53）；手指未驗證 | 約 10k／5k／2.5k／0.5k 四級 | FBX | 10 段 | **補充** |
| MakeHuman／MPFB 內建素材 | 素材 CC0；程式 AGPL／GPLv3 | 可 | **可** | game_engine 骨架 53 根，含手指 | 身體 13,380 個頂點；可用代理網格 | 匯出 FBX、OBJ 等 | 無 | **備案** |
| KayKit Character Animations | CC0 | 可 | **可**，但作者有額外期望 | 兩種骨架；無手指 | 未驗證 | FBX、glTF | 頁面未列出 | 不需要 |
| Kenney Animated Characters 3 | CC0 | 可 | **可** | 有骨架；手指未驗證 | 未驗證 | 未列明 | 無（待機、跳、跑） | 不需要 |
| CMU 動作資料庫 | 自訂條款 | 可 | 條款文字看似可；禁止直接轉售 | 依版本而定 | 不適用 | 有第三方轉成 FBX、glTF | 數量未驗證 | 暫緩 |
| ACCAD Open Motion | CC BY 3.0 | 可 | **可**，須標示來源 | 依檔案而定 | 不適用 | 舞蹈為 C3D、TXT 等 | 2 段 | 處理成本高 |
| DeepDance（奧斯陸大學） | CC BY 4.0 | 可 | **可**，須標示來源 | 標記點資料，非現成骨架 | 不適用 | TSV | 162 檔即興舞蹈 | 處理成本高 |
| 100STYLE | CC BY 4.0 | 可 | **可**，須標示來源 | BVH 骨架 | 不適用 | BVH | 以行走風格為主，未提到舞蹈 | 不符需求 |
| Mixamo | Adobe 條款 | 可 | **不可預設為可** | 雙足人形；MPFB 的相容骨架為 52 根 | 依角色而定 | 未在本次查證 | 數量未驗證 | **不內建** |
| Rokoko Motion Library | Rokoko 條款，可能逐件不同 | 免費素材可 | **沒有授權依據** | 未驗證 | 不適用 | 未驗證 | 有舞蹈包，數量未驗證 | **不內建** |
| MoCap Online | 商業授權 | 可 | 不可散布原始檔 | 未驗證 | 不適用 | 未在本次查證 | 有付費舞蹈包 | **不採用**，另禁 AI 用途 |
| Ready Player Me | 非商用為預設 | 須登記為開發者 | 未驗證 | 未驗證 | 未驗證 | GLB | 不適用 | **排除**，服務已終止 |

## 建議採用的來源

### Quaternius

- Universal Base Characters 標示為 CC0，可用於個人、教育與商業專案；共六個基礎模型，平均約 13k 三角面，提供 FBX 與 glTF。[官方頁面](https://quaternius.com/packs/universalbasecharacters.html)
- Universal Animation Library 標示為 CC0，全套 120 段以上，提供 FBX 與 GLB，並有含根位移與不含根位移兩種版本。[官方頁面](https://quaternius.com/packs/universalanimationlibrary.html)。免費版為 45 段。[作者 itch.io 頁面](https://quaternius.itch.io/universal-animation-library)
- 第 2 版同為 CC0，全套 130 段以上，免費版 42 段。[作者 itch.io 頁面](https://quaternius.itch.io/universal-animation-library-2)
- **舞蹈**：官方頁面沒有寫出舞蹈。不過 ozz-animation 專案收錄的 `Rig_Dance_Loop.ozz` 來自免費版，[該專案說明](https://github.com/guillaumeblanc/ozz-animation/blob/master/media/fbx/quaternius/README.md)確認來源與 CC0。[Defold 範例](https://github.com/defold/examples/blob/master/model/skinning/main/instancing.script)也使用 `Dance_Loop`。因此可確認至少 1 段；付費版是否有更多，未驗證。
- **手指**：同作者另一套 CC0 服裝包的 [glTF 檔](https://github.com/Mesh2Motion/mesh2motion-assets/tree/main/CC0-packs/Quaternius)有 65 個關節，五指齊全。Universal Base Characters 是否為同一骨架，仍需開檔確認。
- **注意**：Quaternius 並非全部素材都是 CC0。[官方 FAQ](https://quaternius.com/faq.html) 說每套素材使用 CC0 或 QAL。[QAL](https://quaternius.com/license.html) 禁止把素材單獨再散布，只允許放在完成的產品裡。**只選明確標示 CC0 的素材包，並保存包內授權檔。**

### Mesh2Motion

- [README](https://github.com/Mesh2Motion/mesh2motion-app/blob/main/README.md) 聲明程式為 MIT，3D 模型、骨架與動作為 CC0；素材庫也附 [CC0 全文](https://github.com/Mesh2Motion/mesh2motion-assets/blob/main/LICENSE)。
- [manifest](https://github.com/Mesh2Motion/mesh2motion-app/blob/main/static/assets/manifest.json) 列出 5 段人形舞蹈：

| 動作 | 秒數 | 標示循環 |
|---|---|---|
| Dance_Arm_Pump | 1.96 | 是 |
| Dance Body Roll | 6.42 | 否 |
| Dance Charleston | 2.25 | 否 |
| Dance Reach Hip | 2.50 | 否 |
| Dance_Simple | 1.21 | 是 |

- Dance_Simple 帶有 `quaternius` 標籤，很可能與 Quaternius 的 Dance_Loop 重複，所以總數不應相加計算。
- 五段都沒有根位移，隊形移動須由 OptiSet 另外處理。
- **不要整庫複製。** 素材庫另有 [CC-SA 資料夾](https://github.com/Mesh2Motion/mesh2motion-assets/tree/main/3d-models/CC-SA)，含 bunny、carrot、jay、sintel、sophia，與「全部 CC0」的概括聲明不一致。假人改用 Quaternius 即可避開。
- 其餘 4 段的個別作者與動作來源沒有逐檔記錄，未驗證。發布前建議向維護者確認。

### Microsoft Rocketbox

- [授權檔](https://github.com/microsoft/Microsoft-Rocketbox/blob/master/LICENSE.md)是 MIT，允許使用、修改、發布、散布、再授權與販售，條件是保留版權與授權聲明。
- [README](https://github.com/microsoft/Microsoft-Rocketbox/blob/master/README.md) 說明共 115 個角色；2020 年改採 MIT，2022 年加入 417 段動作。較早的[論文](https://www.frontiersin.org/articles/10.3389/frvir.2020.561558/full)仍寫「供研究與學術使用」，應以目前的授權檔為準。
- [動作資料夾](https://github.com/microsoft/Microsoft-Rocketbox/tree/master/Assets/Animations)有 10 個檔名含 `dancing` 的 FBX：女性 5 段（affective、aggressive、cool、neutral、silly），男性 5 段（aggressive、cool、neutral、silly、sexy）。
- 每個舞蹈 FBX 約 4 到 6 MB，單張主要貼圖約 12.6 MB，不能原樣上網，須轉成精簡 GLB。
- 長度、品質、能否循環，以及重新對應到 Quaternius 骨架的效果，都未驗證。README 也沒有說明動作的捕捉來源。

### MakeHuman／MPFB

- [MakeHuman 授權](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md)：程式為 AGPL，內建素材為 CC0；專案方對匯出的 FBX、OBJ 等檔案不主張權利。
- [MPFB 授權](https://github.com/makehumancommunity/mpfb2/blob/master/LICENSE.md)：程式為 GPLv3，內建網格、骨架、姿勢為 CC0，匯出檔同樣不主張權利。
- 只要離線製作假人再匯出，就不必把 AGPL／GPL 程式放進 OptiSet。
- **例外**：社群下載的第三方服裝或素材另有各自授權，不能一概視為 CC0。
- [game_engine 骨架](https://github.com/makehumancommunity/mpfb2/blob/master/src/mpfb/data/rigs/standard/rig.game_engine.json)有 53 根骨骼並含手指，另有 [mixamo 與 openpose 骨架](https://github.com/makehumancommunity/mpfb2/tree/master/src/mpfb/data/rigs/standard)。後者可能對骨架控制圖有幫助。
- 身體網格的頂點編號為 0 到 13379。[官方文件](https://static.makehumancommunity.org/mpfb/docs/assets/basemesh_and_helpers.html)（取自搜尋摘要）

## 不建議內建的來源

### Mixamo

- Adobe 發布的[授權 FAQ](https://community.adobe.com/t5/mixamo-discussions/mixamo-faq-licensing-royalties-ownership-eula-and-tos/td-p/13234775) 允許各類商業創作，但禁止散布原始角色與動作檔，也禁止交給客戶或團隊外的人。同一篇也禁止用來訓練機器學習模型。
- [Adobe 說明中心 FAQ](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html) 說可免版稅用於個人、商業與非營利專案。該頁拒絕自動讀取，此處只看到搜尋摘要。
- 網頁是否可行，**沒有找到 Adobe 的正式答覆**。2026 年 11 月有人詢問[商業網頁應用](https://community.adobe.com/questions-696/using-mixamo-animations-for-various-chatbot-avatars-in-a-commercial-web-app-embedded-not-distributed-as-files-1656361)，回覆只指向既有 FAQ。12 月另有人詢問[瀏覽器影片編輯器內建動作](https://community.adobe.com/questions-696/mixamo-licence-animations-in-a-published-app-1660866)，可見內容中也沒有 Adobe 人員回答。
- 使用者匯入自己下載的 Mixamo 檔，且檔案只留在本機，OptiSet 就沒有代為散布；使用者仍須自行遵守 Adobe 條款（本文推論）。

### Rokoko

- 官方[夜店動作包](https://www.rokoko.com/resources/club-motion-asset-pack)寫明免費素材可用於動畫、特效、遊戲或 3D 專案，包括商業用途，但沒有提到散布原始檔。
- [Rokoko Vision 條款](https://support.rokoko.com/hc/en-us/articles/29449288418065-Rokoko-Vision-Terms-of-Use)的搜尋摘要指出，除非個別素材授權另有規定，不得重製、散布或再授權 Rokoko 素材；素材也可能屬於第三方。該頁拒絕自動讀取，全文及是否適用整個 Motion Library，未驗證。
- 要內建必須取得書面授權。

### MoCap Online

- [授權頁](https://mocaponline.com/pages/licensing)禁止轉售或再散布原始動作檔。
- 同頁寫明標準版與商業版都**禁止 AI 用途**，須另購許可並逐案審核。OptiSet 的輸出就是 AI 影片控制素材，因此不採用。

### CMU 動作資料庫

- 官網本次連線逾時，無法讀到原文。[第三方轉檔頁面](https://rancidmilk.itch.io/free-character-animations)引述官方 FAQ：可複製、修改、再散布，也可放進販售的產品，但不得直接轉售資料，轉換格式後也一樣。
- 若屬實，收費產品可以內建，但不能把動作包當商品賣。**原文未驗證前先不採用。**
- 別人轉好的版本可能另加限制。上述轉檔者就要求沿用不得販售動作的規則。

### Ready Player Me

- 服務已於 2026-01-31 停止。[TechCrunch](https://techcrunch.com/2025/12/19/netflix-acquires-gaming-avatar-maker-ready-player-me/)、[官方論壇公告](https://forum.readyplayer.me/t/an-important-update-from-ready-player-me/3706)（皆取自搜尋摘要，官方文件網域已無法連線）
- [原官方文件](https://docs.readyplayer.me/ready-player-me/support/terms-of-use)的搜尋摘要顯示，預設為非商用，商業使用須先登記為開發者。現在已無法依此流程取得權利。

### 其他 CC0 與 CC BY 來源

- [KayKit](https://kaylousberg.itch.io/kaykit-character-animations) 為 CC0。[Mesh2Motion 維護者轉述](https://github.com/Mesh2Motion/mesh2motion-app/issues/119)，作者不樂見工具類產品打包整套素材；同一討論也指出動作沒有手指。這是作者的期望，不是 CC0 條件，但沒有必要冒犯。
- [Kenney Animated Characters 3](https://kenney-assets.itch.io/animated-characters-3) 為 CC0，只有待機、跳、跑。
- [ACCAD](https://accad.osu.edu/research/motion-lab/system-data) 為 CC BY 3.0，只有 Break Dancer 1 與 Dance Motion 1 兩段舞蹈，且未提供現成的 FBX／BVH。
- [DeepDance](https://zenodo.org/record/5838179) 為 CC BY 4.0，9 位舞者共 162 檔即興舞蹈。資料是標記點座標，須先求解成骨架；錄音也有各自作者，只應考慮動作。這是**最值得評估的大量舞蹈來源**，但需要專門處理。
- [100STYLE](https://zenodo.org/records/8127870) 為 CC BY 4.0，以行走風格為主。
- CC BY 要求標示作者、授權與修改，且不得對收受者施加會限制授權權利的條款；人格權不在授權範圍內。[CC BY 4.0 全文](https://creativecommons.org/licenses/by/4.0/legalcode.en)

## 排除：只限非商用或條款衝突

| 來源 | 原因 |
|---|---|
| SMPL | [授權](https://smpl.is.tue.mpg.de/modellicense.html)限非商用，禁止商業使用與散布。 |
| AIST Dance DB | [條款](https://aistdancedb.ongaaccel.jp/terms_of_use/)要求商業使用先簽約，並禁止擅自再散布；資料庫的產出也受限。 |
| AIST++ | [Google 的標註](https://google.github.io/aistplusplus_dataset/factsfigures.html)本身是 **CC BY 4.0，不是非商用**。但它衍生自上列 AIST 影片，也使用 SMPL；兩者條款更嚴，權利是否完整不明，因此仍排除。 |
| 賽普勒斯大學 DanceDB | [授權](https://dancedb.cs.ucy.ac.cy/main/faq)限非商用並禁止散布；同頁 FAQ 卻有較寬鬆的文字，互相衝突。商業使用須聯絡校方。 |
| Bandai Namco Research 動作資料集 | [兩套都是 CC BY-NC 4.0](https://github.com/BandaiNamcoResearchInc/Bandai-Namco-Research-Motiondataset#license)，雖然內容包含舞蹈。 |
| Ubisoft LaFAN1 | [CC BY-NC-ND 4.0](https://github.com/ubisoft/ubisoft-laforge-animation-dataset/blob/master/license.txt)，禁商用與散布修改版。 |

## 編舞權利

動作檔的授權，不一定涵蓋檔案中那支舞的編舞權利。

- **台灣**：[著作權法第 5 條](https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0070017)把「戲劇、舞蹈著作」列為著作類型；第 7 條之 1 另保護表演。
- **美國**：著作權局 [Circular 52](https://www.copyright.gov/circs/circ52.pdf) 說，單一舞步、只有少數動作的短舞句、社交舞與簡單套路不能登記；有完整編排的編舞可受保護。
- **短片段仍有風險**：[Hanagami v. Epic Games](https://cdn.ca9.uscourts.gov/datastore/opinions/2023/11/01/22-55890.pdf)（第九巡迴上訴法院，2023）撤銷了駁回原告的裁定。案件涉及遊戲動作與一段四拍編舞；法院認為不能只因片段短就否定請求。這不是最終侵權判決。
- **CC0 不能清除第三人權利**：[CC0 全文第 4(c) 條](https://creativecommons.org/publicdomain/zero/1.0/legalcode.en)表明，授權人不負責清理他人權利。

實務做法：

1. 內建動作只選通用舞步，不收錄可辨識的流行編舞，也不以歌曲、藝人或挑戰命名。
2. 委託製作時，由編舞者與舞者書面授權或讓與：編舞、表演、動作資料，並涵蓋商用、修改、網頁散布與 AI 控制素材用途。
3. 匯入功能提示使用者確認自己有權使用動作檔與編舞。

## 建議的落地順序

1. 以 Quaternius 假人為內建標準骨架，先開檔確認骨骼、手指、面數與包內授權。
2. 用 Quaternius Dance_Loop 與 Mesh2Motion 的舞蹈驗證四人群舞、錯開與循環。
3. 挑一段 Rocketbox 舞蹈試做轉檔與重新對應，通過後再處理其餘檔案。
4. 為每個內建檔案保存來源網址、版本、下載日期、授權檔與修改紀錄；CC0 也建議列出作者。
5. 公開前委託一批自有舞蹈動作，或決定只靠匯入補足。

## 尚未驗證

- Quaternius 假人與動作包是否共用同一骨架、實際手指與面數。
- Quaternius 付費版的舞蹈數量。
- 所有舞蹈片段的實際觀感、腳步滑動與循環品質。
- Mesh2Motion 其餘 4 段舞蹈與 Rocketbox 舞蹈的原始作者或捕捉來源。
- CMU 官方條款原文與舞蹈數量。
- Rokoko Motion Library 的完整現行條款。
- Adobe 對瀏覽器載入 Mixamo 動作的正式立場。

## 需要另外決定的事

- **舞蹈來源**：MVP 是否接受約 15 段通用短舞，加上使用者匯入？公開版是否編列預算委託動作捕捉？
- **專案檔內容**：使用者匯入的動作，要嵌入可分享的專案檔，還是只記錄檔案參照？嵌入後分享專案，可能等於再散布 Mixamo 等受限素材。
