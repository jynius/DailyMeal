import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Force Next.js to treat the `frontend` folder as the workspace root for
  // output tracing. This avoids warnings when multiple lockfiles exist
  // (monorepo / workspace layouts) and ensures `next start` looks for
  // the `.next` build inside the frontend folder.
  outputFileTracingRoot: path.resolve(__dirname),

  // 배포 시 새 빌드를 별도 폴더에 만든 뒤 .next 와 교체하기 위함 (bin/deploy.sh).
  // 기본값은 .next 이며 next start 는 항상 .next 를 사용한다.
  distDir: process.env.NEXT_BUILD_DIR || '.next',

  experimental: {
    optimizePackageImports: ['lucide-react'],
  },

  images: {
    remotePatterns: [
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '8000',
        pathname: '/uploads/**',
      },
      {
        protocol: 'http',
        hostname: '172.21.114.94',
        port: '8000',
        pathname: '/uploads/**',
      },
      {
        protocol: 'http',
        hostname: 'www.dailymeal.life',
        pathname: '/uploads/**',
      },
      {
        protocol: 'https',
        hostname: 'www.dailymeal.life',
        pathname: '/uploads/**',
      }
    ],
  },
};

export default nextConfig;
