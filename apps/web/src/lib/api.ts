export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') || '/api/v1';

export interface ApiErrorShape {
  code: string;
  message: string;
  details?: Array<{ field: string; messages: string[] }> | Record<string, unknown>;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiErrorShape['details'];

  constructor(status: number, payload: ApiErrorShape) {
    super(payload.message);
    this.status = status;
    this.code = payload.code;
    this.details = payload.details;
  }
}

let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export async function silentRefreshSession(): Promise<{
  accessToken: string;
  user: UserProfile;
} | null> {
  try {
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'x-csrf-protection': '1',
      },
    });
    if (!res.ok) {
      inMemoryAccessToken = null;
      return null;
    }
    const data = (await res.json()) as { accessToken: string; user: UserProfile };
    inMemoryAccessToken = data.accessToken;
    return data;
  } catch {
    return null;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuthRefresh?: boolean } = {},
): Promise<T> {
  const url = path.startsWith('http') ? path : `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(options.headers);

  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  if (inMemoryAccessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAccessToken}`);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(503, {
      code: 'NETWORK_ERROR',
      message: 'Unable to connect to the IweHub server. Please ensure the server is running and try again.',
    });
  }

  if (res.status === 401 && !options.skipAuthRefresh && !path.includes('/auth/')) {
    if (!refreshPromise) {
      refreshPromise = silentRefreshSession()
        .then((r) => r?.accessToken ?? null)
        .finally(() => {
          refreshPromise = null;
        });
    }
    const nextToken = await refreshPromise;
    if (nextToken) {
      headers.set('Authorization', `Bearer ${nextToken}`);
      res = await fetch(url, {
        ...options,
        headers,
        credentials: 'include',
      });
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const body = await res.json().catch(() => null);

  if (!res.ok) {
    const errPayload: ApiErrorShape = body?.error ?? {
      code: 'HTTP_ERROR',
      message: `Request failed with status ${res.status}`,
    };
    throw new ApiClientError(res.status, errPayload);
  }

  return body as T;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  role: 'member' | 'admin';
  isActive: boolean;
  emailVerifiedAt: string | null;
  createdAt: string;
}

export interface CoverUrls {
  sm: string;
  md: string;
  lg: string;
}

export interface BookCardItem {
  id: string;
  title: string;
  subtitle: string | null;
  authors: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; slug: string }>;
  coverUrls: CoverUrls | null;
  shortDescription: string | null;
  format: 'epub' | 'pdf' | 'audio';
  accessType: 'open' | 'borrow' | 'download';
  available: boolean;
  avgRating: number;
  ratingCount: number;
  publishedYear: number | null;
  language: string;
}

export interface BookDetail extends Omit<BookCardItem, 'shortDescription'> {
  description: string | null;
  isbn: string | null;
  publisher: string | null;
  pageCount: number | null;
  copiesAvailable?: number;
  copiesTotal?: number;
  createdAt: string;
}

export interface CategoryNode {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  sortOrder: number;
  bookCount: number;
  children: CategoryNode[];
}
