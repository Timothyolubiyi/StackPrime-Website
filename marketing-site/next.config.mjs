/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  images: {
    formats: ["image/webp"],
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
  async redirects() {
    return [
      {
        source: "/bootcamp/training-academy.html",
        destination: "/bootcamp/training-academy",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: "/bootcamp/training-academy",
        destination: "/bootcamp/training-academy.html",
      },
    ];
  },
};

export default nextConfig;
