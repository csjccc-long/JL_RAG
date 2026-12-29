/*
 *  Copyright 2026 The InfiniFlow Authors. All Rights Reserved.
 *
 *  Licensed under the Apache License, Version 2.0 (the "License");
 *  you may not use this file except in compliance with the License.
 *  You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 *  Unless required by applicable law or agreed to in writing, software
 *  distributed under the License is distributed on an "AS IS" BASIS,
 *  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *  See the License for the specific language governing permissions and
 *  limitations under the License.
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import '../tailwind.css';
import App from './app';
import './global.less';
import { initLanguage } from './locales/config';

const DevInspector = import.meta.env.DEV
  ? React.lazy(() =>
      import('react-dev-inspector').then((m) => ({ default: m.Inspector })),
    )
  : null;

// 仅在演示构建（VITE_DEMO=1）下动态加载离线数据，生产构建彻底剔除 fixtures.json（~357 KB）
const demoReady =
  import.meta.env.VITE_DEMO === '1'
    ? import('./demo/install').then((m) => m.installDemo())
    : Promise.resolve();

Promise.all([demoReady, initLanguage()]).then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      {DevInspector ? (
        <React.Suspense fallback={null}>
          <DevInspector keys={['alt', 'c']} />
        </React.Suspense>
      ) : null}
      <App />
    </React.StrictMode>,
  );
});
