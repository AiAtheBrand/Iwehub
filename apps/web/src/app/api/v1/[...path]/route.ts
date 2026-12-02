import { dispatchToNestServerless } from '@iwehub/api';
import { NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
  'host',
]);

async function handleApiV1(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const subPath = path.join('/');
  const search = request.nextUrl.search || '';
  const targetRelativeUrl = `/api/v1/${subPath}${search}`;

  const rawBodyBuffer =
    request.method !== 'GET' && request.method !== 'HEAD'
      ? Buffer.from(await request.arrayBuffer())
      : undefined;

  // 1. Try forwarding to standalone NestJS API server when configured or running locally
  const backendOrigin = process.env.API_BACKEND_URL?.replace(/\/+$/, '') || 'http://127.0.0.1:4000';
  const shouldTryStandalone =
    Boolean(process.env.API_BACKEND_URL) || process.env.NODE_ENV === 'development';

  if (shouldTryStandalone) {
    try {
      const forwardHeaders = new Headers();
      request.headers.forEach((value, key) => {
        if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
          forwardHeaders.set(key, value);
        }
      });

      const upstreamRes = await fetch(`${backendOrigin}${targetRelativeUrl}`, {
        method: request.method,
        headers: forwardHeaders,
        body: rawBodyBuffer && rawBodyBuffer.byteLength > 0 ? new Uint8Array(rawBodyBuffer) : undefined,
        redirect: 'manual',
      });

      const responseHeaders = new Headers();
      upstreamRes.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'set-cookie' && !HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
          responseHeaders.set(key, value);
        }
      });

      const setCookies =
        typeof upstreamRes.headers.getSetCookie === 'function'
          ? upstreamRes.headers.getSetCookie()
          : [];
      for (const cookie of setCookies) {
        responseHeaders.append('set-cookie', cookie);
      }

      const upstreamBody = await upstreamRes.arrayBuffer();
      return new Response(upstreamRes.status === 204 ? null : upstreamBody, {
        status: upstreamRes.status,
        headers: responseHeaders,
      });
    } catch {
      // Standalone API on :4000 is not reachable — seamlessly fall back to embedded NestJS handler
    }
  }

  // 2. Embedded in-process NestJS AppModule handler (powers serverless Netlify/Vercel & single-process runs)
  const plainHeaders: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    plainHeaders[key.toLowerCase()] = value;
  });

  const result = await dispatchToNestServerless({
    method: request.method,
    url: targetRelativeUrl,
    headers: plainHeaders,
    body: rawBodyBuffer,
  });

  const outHeaders = new Headers();
  for (const [key, value] of Object.entries(result.headers)) {
    if (HOP_BY_HOP_HEADERS.has(key.toLowerCase())) continue;
    if (Array.isArray(value)) {
      for (const item of value) outHeaders.append(key, item);
    } else {
      outHeaders.set(key, value);
    }
  }

  return new Response(result.status === 204 ? null : new Uint8Array(result.body), {
    status: result.status,
    headers: outHeaders,
  });
}

export const GET = handleApiV1;
export const POST = handleApiV1;
export const PUT = handleApiV1;
export const PATCH = handleApiV1;
export const DELETE = handleApiV1;
export const OPTIONS = handleApiV1;
