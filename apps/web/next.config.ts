import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: path.join(__dirname, '../../'),
  serverExternalPackages: [
    '@iwehub/api',
    '@nestjs/common',
    '@nestjs/core',
    '@nestjs/platform-express',
    '@nestjs/jwt',
    '@nestjs/swagger',
    '@nestjs/throttler',
    '@nestjs/bullmq',
    '@nestjs/schedule',
    '@prisma/client',
    'argon2',
    'sharp',
    'bullmq',
    'ioredis',
    'helmet',
    'cookie-parser',
  ],
  images: {
    remotePatterns: [
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '9000',
      },
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
};

export default nextConfig;
