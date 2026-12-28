/** @type {import('next').NextConfig} */
const nextConfig = {
  // Static export so Tauri v2 can bundle ./out into a native .exe / .msi installer
  output: 'export',
  trailingSlash: true,
  images: {
    unoptimized: true,
  },
  reactStrictMode: true,
};

export default nextConfig;
