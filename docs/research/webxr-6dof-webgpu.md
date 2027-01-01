# Android WebXR 6DoF 與 Three.js (`three/webgpu`) 相容性及降級偵測研究

- **對應 Ticket**: [holysi/OptiSet#55](https://github.com/holysi/OptiSet/issues/55)
- **目標地圖**: [holysi/OptiSet#54](https://github.com/holysi/OptiSet/issues/54)
- **基準版本**: `three@0.188.0`（`package.json`）、`src/studio/studio.ts`（`WebGPURenderer` + TSL `MeshStandardNodeMaterial` / `MeshBasicNodeMaterial`）

---

## 結論摘要

1. **`three/webgpu` (`WebGPURenderer`) 與 WebXR 相容性**：Three.js `0.188.0` 的 `XRManager` 已支援 WebGPU 與 WebGL2 雙後端，但 **Android Chrome 穩定版尚未全面預設開放 WebXR/WebGPU Binding (`XRGPUBinding` / `'webgpu'` session feature)**。若 `WebGPURenderer` 以原生 `WebGPUBackend` 啟動卻沒有 `'webgpu'` XR feature，`XRManager.setSession()` 會直接拋錯且無法退回 `XRWebGLLayer`。**實務解**：保留 `three/webgpu` 與 TSL 材質，在手機 WebXR 模式改以 `new WebGPURenderer({ ..., forceWebGL: true })` 走 `WebGLBackend` + `XRWebGLBinding` / `XRProjectionLayer`，可零改寫保留現有著色器並穩定取得 `immersive-ar` 6DoF。
2. **Android Chrome `immersive-ar` + 不透明棚景 + `dom-overlay`**：需在 **HTTPS** 下由**使用者點擊手勢**同步觸發 `requestSession`，首次會彈出相機權限並依賴 Google Play Services for AR (ARCore)。因目標是「不透明 3D 棚景覆蓋實景」，維持 `scene.background = new Color('#2a2d33')`（alpha = 1）即可完全遮蔽相機畫面；`dom-overlay` 建議放進 `optionalFeatures`。
3. **6DoF 偵測與 3DoF 降級**：`navigator.xr.isSessionSupported('immersive-ar')` 僅代表瀏覽器支援該 API，**不保證 ARCore 就緒或具備 6DoF**。必須採「`isSessionSupported` 預檢 → 手勢內 `requestSession({ requiredFeatures: ['local-floor'] })` 實測 → `try/catch` 失敗自動降級至 `DeviceOrientationEvent` (3DoF) + 螢幕搖桿」的三層漏斗；iOS 13+ Safari 需於同一點擊手勢呼叫 `DeviceOrientationEvent.requestPermission()`，若在未實作 `WKUIDelegate` 的 `WKWebView` 則會被拒，應再退回純螢幕搖桿。

---

## 1. `three/webgpu` (`WebGPURenderer`) 與 WebXR `immersive-ar` 相容性 (`three@0.188.0`)

透過直接檢視 `node_modules/three/src/renderers/common/XRManager.js` 與 `WebGPUBackend.js`（`0.188.0`）：

### 1.1 `XRManager` 的雙後端分支
`WebGPURenderer` 透過 `XRManager`（`renderer.xr`）管理 WebXR Session，依底層 `renderer.backend` 分為兩條路徑：

1. **原生 `WebGPUBackend` 路徑**（`forceWebGL: false` 且瀏覽器支援 WebGPU）：
   - `WebGPUBackend.init()` 呼叫 `navigator.gpu.requestAdapter({ powerPreference, featureLevel: 'compatibility', xrCompatible: renderer.xr.enabled })`（`WebGPUBackend.js:216`）。因此若要在原生 WebGPU 後端啟用 XR，**必須在 `await renderer.init()` 之前先設定 `renderer.xr.enabled = true`**。
   - `XRManager._validateWebGPUSession()`（`XRManager.js:747-757`）強制檢查 `this._session.enabledFeatures.includes('webgpu')`，否則直接拋錯：
     > `THREE.XRManager: WebGPU XR sessions require the "webgpu" session feature. Use VRButtonGPU/XRButton with "webgpu" enabled or use a WebGL backend.`
   - `XRManager._initWebGPUSession()`（`XRManager.js:767-835`）依賴全域 `globalThis.XRGPUBinding` 建立 `XRProjectionLayer`，並明確警告 `WebGPU XR does not support multiview yet`（強制關閉 multiview）。
2. **`WebGLBackend` 降級路徑**（`new WebGPURenderer({ forceWebGL: true })` 或無 WebGPU 時自動降級）：
   - `_validateWebGPUSession()` 直接 return，不要求 `'webgpu'` feature。
   - `XRManager.setSession()`（`XRManager.js:1286-1399`）呼叫 `await renderer.backend.makeXRCompatible()`（底層執行 `gl.makeXRCompatible()`），優先使用 `XRWebGLBinding.createProjectionLayer`（若不支援 Layers 則降級至 `XRWebGLLayer`）。

### 1.2 Android Chrome 現況與 OptiSet 建議
- **卡點**：Android 12+ Chrome 雖已預設支援一般 WebGPU，但 W3C **WebXR/WebGPU Binding (`XRGPUBinding` / `'webgpu'` session feature)** 在 Android Chrome 仍屬實驗性追蹤項目（Chrome Platform Status: *WebXR/WebGPU integration*），多數行動裝置穩定版環境尚未預設暴露 `XRGPUBinding`。
- **陷阱**：OptiSet 在 `src/studio/studio.ts` 使用 `new WebGPURenderer({ canvas, antialias: true, forceWebGL, powerPreference: 'high-performance' })`。若手機端以 `forceWebGL: false` 成功取得 `WebGPUBackend`，但該裝置不支援 `'webgpu'` WebXR feature，`XRManager.setSession()` 會直接失敗，且因已綁定 WebGPU 後端而無法回頭使用 `XRWebGLLayer`。
- **建議策略**：手機端進入 6DoF WebXR 運鏡模式時，直接以 **`forceWebGL: true`** 初始化 `WebGPURenderer`（或於偵測到 `typeof globalThis.XRGPUBinding === 'undefined'` 時強制 `forceWebGL: true`）。`WebGPURenderer` 會將既有的 `three/webgpu` TSL 節點材質與 `softShadow.ts` 編譯為 GLSL 在 WebGL2 執行，無須維護兩套材質程式碼。

---

## 2. Android Chrome `immersive-ar` + 不透明 3D 棚景 + `dom-overlay` 實務限制

| 項目 | 規格與平台行為 | OptiSet 實作注意點 |
| :--- | :--- | :--- |
| **安全來源 (HTTPS)** | `navigator.xr` 僅在 HTTPS（或 `localhost`）暴露 | 實機手機測試必須使用 HTTPS（如反向代理／mkcert／部署預覽） |
| **手勢觸發 (User Gesture)** | `navigator.xr.requestSession()` 必須在 `click` / `touchend` 等瞬態使用者啟動 (Transient User Activation) 同步堆疊內呼叫，否則拋 `SecurityError` | 不可在頁面載入時自動進入 XR，也不可在 `requestSession` 前先執行非同步 `await` 導致手勢過期 |
| **權限與 ARCore** | 首次進入會跳出「相機／AR」系統權限；底層依賴 **Google Play Services for AR (ARCore)**，未安裝時會觸發系統安裝提示 | 拒絕權限或取消安裝 ARCore 會導致 `requestSession` reject，需由 `try/catch` 接住並降級 |
| **不透明 3D 棚景覆蓋** | Android Chrome `immersive-ar` 的 `environmentBlendMode` 為 `'alpha-blend'`；一般 AR 需設 `scene.background = null` 讓實景穿透 | OptiSet 要以虛擬棚景完全遮蔽實景，**維持 `scene.background = new Color('#2a2d33')`（alpha = 1）** 即可，無需額外處理相機穿透 |
| **`dom-overlay`** | 允許在 WebXR 合成層上方顯示 HTML/CSS 控制項（退出鈕、錄製鈕、HUD）；需搭配 `beforexrselect` 避免觸控穿透 | 將 `'dom-overlay'` 置於 `optionalFeatures`（`domOverlay: { root }`）避免部分裝置不支援而整組失敗；保持 overlay DOM 扁平以降低主執行緒重排延遲 |
| **效能與熱節流** | 手機 WebXR 目標為 60 fps 合成；高倍超取樣與軟陰影在行動 GPU 負擔大 | 手機端需調降 DPR / `LIT_SUPERSAMPLE` 與 `softShadow` 取樣數（列為 #54 後續待決議項） |

---

## 3. 6DoF 可靠偵測與 3DoF 降級流程

### 3.1 為何不能只靠 `isSessionSupported('immersive-ar')`
根據 W3C WebXR Device API 與 Chromium 實作，`navigator.xr.isSessionSupported('immersive-ar')` 僅檢查瀏覽器是否具備 WebXR AR 模組與基本能力，**不會**檢查 Google Play Services for AR 是否已安裝、相機權限是否允許、或裝置是否真能提供 6DoF 追蹤。僅具 3DoF 感測器的受限環境也可能讓 `isSessionSupported` 回傳 `true`，直到 `requestSession` 才失敗。

### 3.2 建議的三層偵測與降級流程

```ts
// 1. 靜態預檢（決定按鈕文案與能力提示，不可作為 6DoF 保證）
const canTryWebXR =
  typeof navigator !== 'undefined' &&
  'xr' in navigator &&
  (await navigator.xr!.isSessionSupported('immersive-ar').catch(() => false));

// 2. 於使用者點擊手勢內嘗試啟動 6DoF WebXR
if (canTryWebXR) {
  try {
    const session = await navigator.xr!.requestSession('immersive-ar', {
      // 要求 local-floor（或 local）以確保具備空間位移追蹤，排除僅支援 viewer (3DoF) 的環境
      requiredFeatures: ['local-floor'],
      optionalFeatures: ['dom-overlay', 'local'],
      domOverlay: { root: overlayEl },
    });
    // 成功取得 6DoF XRSession -> 交給 WebGPURenderer (forceWebGL: true)
    await renderer.xr.setSession(session);
    return 'webxr-6dof';
  } catch {
    // 使用者拒絕權限、取消 ARCore 安裝、或裝置不支援 local-floor -> 無縫降級
  }
}

// 3. 降級至 3DoF DeviceOrientationEvent + 螢幕搖桿（須仍在同一點擊手勢內呼叫 requestPermission）
if (
  typeof DeviceOrientationEvent !== 'undefined' &&
  typeof (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<PermissionState> })
    .requestPermission === 'function'
) {
  const state = await (
    DeviceOrientationEvent as unknown as { requestPermission: () => Promise<PermissionState> }
  ).requestPermission().catch(() => 'denied' as const);

  if (state === 'granted') {
    // iOS 13+ Safari 授權成功 -> 啟用陀螺儀 3DoF + 螢幕搖桿位移
    return 'gyro-3dof';
  }
  // iOS 拒絕授權，或處於未實作 WKUIDelegate 的 WKWebView（如 LINE/IG 內嵌瀏覽器）
  return 'joystick-only';
}

// 非 iOS 且不支援 WebXR 的裝置（無須 requestPermission，但仍需確認是否有收到有效事件）
return 'gyro-3dof-or-joystick';
```

### 3.3 iOS Safari / `WKWebView` 關鍵邊界條件
- **iOS 13+ Safari**：`navigator.xr` 不存在，必須於**使用者點擊手勢**內同步觸發 `DeviceOrientationEvent.requestPermission()`（且必須為 HTTPS）。
- **iOS 15+ `WKWebView`（第三方 App 內嵌瀏覽器）**：若原生宿主 App 未實作 `WKUIDelegate.webView(_:requestDeviceOrientationAndMotionPermissionFor:initiatedByFrame:decisionHandler:)`，WebKit 會直接拒絕並回傳 `'denied'`。此時應明確提示使用者「請改用 Safari 開啟」或直接退回純螢幕雙搖桿模式。
- **無陀螺儀之桌機／低階手機**：監聽 `deviceorientation` 後若逾時未收到非 `null` 的 `alpha/beta/gamma`，應自動切換為純螢幕觸控拖曳旋轉＋搖桿位移。

---

## Primary Sources

1. **Three.js `0.188.0` 原始碼（本地安裝套件）**:
   - `node_modules/three/src/renderers/common/XRManager.js`（`_validateWebGPUSession`, `_initWebGPUSession`, `_supportsWebGPUBinding`, `setSession`）
   - `node_modules/three/src/renderers/webgpu/WebGPUBackend.js`（`xrCompatible: renderer.xr.enabled`）
   - `node_modules/three/src/renderers/webgl-fallback/WebGLBackend.js`（`makeXRCompatible`）
2. **Three.js 官方文件與 Repo**:
   - Three.js `XRManager` / `WebGPURenderer` 文件：https://threejs.org/docs/#api/en/renderers/WebGPURenderer
   - Three.js GitHub WebGPU on WebXR (`#32858`, `#28968`)：https://github.com/mrdoob/three.js/issues/32858
3. **W3C / Immersive Web 規格**:
   - WebXR Device API (`isSessionSupported`, `requestSession`, `environmentBlendMode`, `XRReferenceSpaceType`)：https://www.w3.org/TR/webxr/
   - WebXR/WebGPU Binding Module Level 1 (`XRGPUBinding`, `'webgpu'` feature)：https://immersive-web.github.io/webxr-webgpu-binding/
   - WebXR DOM Overlays Module (`dom-overlay`, `beforexrselect`)：https://immersive-web.github.io/dom-overlays/
4. **Chrome / MDN / Apple 平台文件**:
   - Chrome Platform Status — *WebXR/WebGPU integration*：https://chromestatus.com/
   - MDN `XRSystem.isSessionSupported()` / `XRSession.environmentBlendMode`：https://developer.mozilla.org/en-US/docs/Web/API/XRSystem
   - MDN `DeviceOrientationEvent.requestPermission()`：https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission
