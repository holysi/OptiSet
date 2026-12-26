# 以網頁與 three.js 的 WebGPURenderer 建置，不使用 Unity

MVP 是純前端網頁，直接使用 `three/webgpu`（不透過 React Three Fiber），WebGPU 不可用時退回 WebGL 2。Unity 的打光較強，但使用者需要安裝，且逐格輸出與介面都要另做；網頁免安裝，瀏覽器的 WebCodecs 已能逐格編碼 H.264。沒有用 React Three Fiber，因為輸出必須由我們決定每一格何時算圖，交給 React 的更新迴圈反而難以保證。

## Consequences

- three.js 版本固定在 0.188.0。輸出時使用了一個私有欄位（見 `Studio.advanceFrame`），升級前需重新確認。
- 正式支援桌面版 Chrome 與 Edge。
