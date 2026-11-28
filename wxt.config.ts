import path from 'node:path';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  extensionApi: 'chrome',
  srcDir: '.',
  entrypointsDir: 'entrypoints',
  publicDir: 'public',
  alias: {
    '@': path.resolve(__dirname, 'src'),
  },
  manifest: ({ browser }) => ({
    name: 'Facebook Fanpage Assistant',
    short_name: 'FB Fanpage Assist',
    description:
      'Hỗ trợ tìm kiếm, lọc và xác nhận tương tác bài viết trên Facebook Fanpage theo khoảng thời gian một cách an toàn.',
    version: '1.0.0',
    minimum_chrome_version: browser === 'edge' ? undefined : '116',
    permissions: ['storage', 'sidePanel', 'scripting', 'activeTab', 'tabs'],
    host_permissions: [
      'https://www.facebook.com/*',
      'https://m.facebook.com/*',
      'https://web.facebook.com/*',
    ],
    action: {
      default_title: 'Mở Facebook Fanpage Assistant',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
        48: 'icons/icon-48.png',
        128: 'icons/icon-128.png',
      },
    },
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    side_panel: {
      default_path: 'sidepanel.html',
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
  }),
});
