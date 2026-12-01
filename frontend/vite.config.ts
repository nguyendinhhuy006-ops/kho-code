import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { API_PREFIX, DEFAULT_DOTNET_API_URL, DEFAULT_NODE_API_PORT } from './api.config.ts';

const dotnetApiUrl = process.env.VANBAN_API_URL ?? DEFAULT_DOTNET_API_URL;
const nodeApiUrl = `http://127.0.0.1:${process.env.API_PORT ?? DEFAULT_NODE_API_PORT}`;
const parsedDotnetApiUrl = new URL(dotnetApiUrl);
const isLocalHttps = parsedDotnetApiUrl.protocol === 'https:' &&
  ['localhost', '127.0.0.1', '[::1]'].includes(parsedDotnetApiUrl.hostname);
const dotnetProxy = {
  target: dotnetApiUrl,
  // Giữ Host của Vite để ASP.NET Core đối chiếu Origin của trình duyệt.
  changeOrigin: false,
  secure: !isLocalHttps,
};

// Bộ kiểm thử đối chiếu cũ vẫn có thể trỏ riêng đến Node.
const proxy = {
  [API_PREFIX]: process.env.VANBAN_API_MODE === 'node' ? { target: nodeApiUrl } : dotnetProxy,
};
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy,
    fs: {
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        '**/.data/**',
        '**/.npm-cache/**',
        '**/server/**',
        '**/artifacts/**',
      ],
    },
  },
  preview: { proxy },
});
