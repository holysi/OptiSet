import { MOTION_LIBRARY } from '../motion/library';
import { Dialog } from './fields';
import { setUi } from './uiStore';

const ROCKETBOX_LICENSE = `MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

const names = (source: string) => MOTION_LIBRARY.filter((m) => m.source === source).map((m) => m.name).join('、');
const Link = ({ href, children }: { href: string; children: string }) => (
  <a className="text-key underline" href={href} target="_blank" rel="noreferrer">{children}</a>
);

export function CreditsDialog() {
  const close = () => setUi({ dialog: null });
  return (
    <Dialog title="素材與授權" wide onClose={close}>
      <div className="space-y-4 leading-relaxed">
        <section>
          <h3 className="font-medium text-ink-300">Mesh2Motion：假人與動作</h3>
          <p>
            女性與男性假人，以及動作：{names('mesh2motion')}。專案方以 <Link href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</Link> 釋出，來源為{' '}
            <Link href="https://github.com/Mesh2Motion/mesh2motion-app">Mesh2Motion</Link>。部分動作源自 Quaternius 的 CC0 動作庫。
          </p>
        </section>
        <section>
          <h3 className="font-medium text-ink-300">Microsoft Rocketbox：自由舞</h3>
          <p>
            {names('rocketbox')}。以 MIT 授權釋出，來源為 <Link href="https://github.com/microsoft/Microsoft-Rocketbox">Microsoft Rocketbox</Link>；已轉換格式並重新對應到 OptiSet 的骨架。
          </p>
          <pre className="mt-2 max-h-40 overflow-y-auto rounded bg-ink-950 p-3 text-xs whitespace-pre-wrap text-ink-300">{ROCKETBOX_LICENSE}</pre>
        </section>
        <section>
          <h3 className="font-medium text-ink-300">程式元件</h3>
          <p>
            Three.js、React、Zustand、fflate（MIT）；Mediabunny（MPL-2.0）。柔和陰影改寫自 Ben Houston 提交給 Three.js 的程式碼（MIT）。
          </p>
        </section>
        <p className="text-ink-400">動作檔的授權不一定涵蓋編舞權利。匯入自己的動作前，請確認你有權使用。</p>
      </div>
      <div className="mt-4 flex justify-end">
        <button className="btn-line" onClick={close}>關閉</button>
      </div>
    </Dialog>
  );
}
