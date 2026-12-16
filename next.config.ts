import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    const frontendUrl =
      process.env.FRONTEND_URL?.trim() || "https://ultrajaya.vercel.app";

    return [
      {
        source: "/api/:path*",
        headers: [
          {
            key: "Access-Control-Allow-Origin",
            value: frontendUrl.replace(/\/+$/, ""),
          },
          {
            key: "Access-Control-Allow-Credentials",
            value: "true",
          },
          {
            key: "Access-Control-Allow-Methods",
            value: "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          },
          {
            key: "Access-Control-Allow-Headers",
            value: "Content-Type, Authorization",
          },
        ],
      },
    ];
  },
};

export default nextConfig;