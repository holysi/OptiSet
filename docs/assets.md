# 素材來源與授權

產品內的「素材與授權」頁必須與本表一致。查證日期：2026-12-26。

| 素材 | 來源與固定版本 | 授權 | 義務 |
|---|---|---|---|
| 女性、男性假人；18 段動作（站立 4、移動 6、舞蹈 6、拍手、坐姿） | [Mesh2Motion/mesh2motion-app](https://github.com/Mesh2Motion/mesh2motion-app) @ `342da14956893dab0d2a4687588c2ce09f423e01`，`static/assets/human/` | CC0 1.0（該專案 `LICENSE-CC0.MD` 聲明模型、骨架與動作為 CC0） | 無；仍列出來源 |
| 10 段自由舞（21–35 秒） | [microsoft/Microsoft-Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) @ `0943055db6ec570bcef9f2c8b41c9e5467c808f9`，`Assets/Animations/**/{f,m}_dancing_*.max.fbx` | MIT，Copyright (c) Microsoft Corporation | 附上著作權聲明與授權全文（已在授權頁） |
| 測試用 `tests/fixtures/rocketbox-turn-to-walk.fbx` | 同上，`m_turn_left_60_to_walk.max.fbx` | MIT | 同上 |

- 動作由 `scripts/build-motions.ts` 轉成 OptiSet 格式；Rocketbox 動作另外重新對應骨架。
- 排除：Mixamo、Rokoko、MoCap Online。條款不允許把原始動作檔放在公開網頁中散布。使用者可自行匯入，責任在使用者。
- 授權只涵蓋動作檔，不保證編舞本身的權利。
- 女假人由 Mesh2Motion 聲明為 CC0；沒有另外查到原作者的獨立聲明，公開收費前建議再確認一次。
