# 柔光箱以 RectAreaLight 加上 PCSS 陰影實作，程式碼改寫自尚未合併的 three.js PR

three.js 的 `RectAreaLight` 沒有陰影，但柔光箱的柔和陰影是這個產品的重點。我們把 Ben Houston 提交的兩個 PR（#35798 柔和陰影、#35941 面光源陰影，MIT）改寫成 `src/studio/softShadow.ts`，透過 three.js 公開的 `shadow.filterNode` 掛上，不修改 three.js 本身。

## Considered Options

- **以聚光燈模擬柔光箱**：簡單，但反光形狀與亮度分布不對，長條燈無法表現。保留為 WebGL 出問題時的退路，目前不需要。
- **路徑追蹤**：最真實，但一格要數秒，無法即時調燈，243 格也太久。

## Consequences

- 取樣圖樣刻意固定，不逐格變動，否則輸出影片會閃爍。
- 陰影圖從燈的中心拍攝，因此很大的柔光箱貼近物體時，陰影形狀是近似值。
- 若 three.js 正式合併這些 PR，應改用官方版本並刪除此檔。
