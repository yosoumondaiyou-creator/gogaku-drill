import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // 相対パスで出力し、GitHub Pages のサブパス（/リポジトリ名/）でもそのまま動くようにする
  base: './',
  plugins: [
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/apple-touch-icon.png', 'icons/favicon.svg'],
      manifest: {
        name: '語学ランダム出題',
        short_name: '語学出題',
        description: 'テキストの写真から文を取り込み、日本語を見て原文を書く練習をするアプリ',
        lang: 'ja',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f6f5f1',
        theme_color: '#2b5d8a',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // アプリ本体を全てプリキャッシュし、オフラインで出題・一覧管理ができるようにする
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}'],
        navigateFallback: 'index.html',
        // 別オリジンの Claude API への通信はキャッシュの対象にしない（ランタイムキャッシュを設定しない）
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
