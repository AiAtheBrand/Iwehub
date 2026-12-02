'use client';

import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Plus,
  UploadCloud,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import { apiFetch, ApiClientError, CategoryNode, CoverUrls } from '../../lib/api';

interface AdminBookDto {
  id: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  isbn: string | null;
  publisher: string | null;
  publishedYear: number | null;
  language: string;
  pageCount: number | null;
  format: 'epub' | 'pdf' | 'audio';
  accessType: 'open' | 'borrow' | 'download';
  copiesTotal: number;
  status: 'draft' | 'published';
  fileStatus: 'pending' | 'uploading' | 'scanning' | 'ready' | 'failed';
  fileError: string | null;
  hasFile: boolean;
  coverUrls: CoverUrls | null;
  authors: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; slug: string }>;
}

export function BookEditorForm({ bookId }: { bookId?: string }) {
  const router = useRouter();
  const [activeId, setActiveId] = useState<string | undefined>(bookId);

  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [isbn, setIsbn] = useState('');
  const [publisher, setPublisher] = useState('');
  const [publishedYear, setPublishedYear] = useState('');
  const [language, setLanguage] = useState('en');
  const [pageCount, setPageCount] = useState('');
  const [format, setFormat] = useState<'epub' | 'pdf'>('epub');
  const [accessType, setAccessType] = useState<'open' | 'borrow' | 'download'>('open');
  const [copiesTotal, setCopiesTotal] = useState('1');

  const [selectedAuthors, setSelectedAuthors] = useState<Array<{ id: string; name: string }>>([]);
  const [authorSearch, setAuthorSearch] = useState('');
  const [authorOptions, setAuthorOptions] = useState<Array<{ id: string; name: string }>>([]);

  const [allCategories, setAllCategories] = useState<CategoryNode[]>([]);
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<Set<string>>(new Set());

  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [fileStatus, setFileStatus] = useState<AdminBookDto['fileStatus']>('pending');
  const [fileError, setFileError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);

  const [coverUrls, setCoverUrls] = useState<CoverUrls | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);

  const [duplicateWarnings, setDuplicateWarnings] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Load categories & authors
  useEffect(() => {
    apiFetch<{ data: CategoryNode[] }>('/admin/categories')
      .then((res) => setAllCategories(res.data))
      .catch(() => undefined);

    apiFetch<{ data: Array<{ id: string; name: string }> }>('/admin/authors?limit=50')
      .then((res) => setAuthorOptions(res.data))
      .catch(() => undefined);
  }, []);

  // Load existing book if editing
  useEffect(() => {
    if (!bookId) return;
    apiFetch<AdminBookDto>(`/admin/books/${bookId}`)
      .then((b) => {
        setActiveId(b.id);
        setTitle(b.title);
        setSubtitle(b.subtitle ?? '');
        setDescription(b.description ?? '');
        setIsbn(b.isbn ?? '');
        setPublisher(b.publisher ?? '');
        setPublishedYear(b.publishedYear ? String(b.publishedYear) : '');
        setLanguage(b.language);
        setPageCount(b.pageCount ? String(b.pageCount) : '');
        if (b.format === 'epub' || b.format === 'pdf') setFormat(b.format);
        setAccessType(b.accessType);
        setCopiesTotal(String(b.copiesTotal));
        setSelectedAuthors(b.authors);
        setSelectedCategoryIds(new Set(b.categories.map((c) => c.id)));
        setStatus(b.status);
        setFileStatus(b.fileStatus);
        setFileError(b.fileError);
        setCoverUrls(b.coverUrls);
      })
      .catch((err: unknown) => {
        setBannerError(err instanceof Error ? err.message : 'Unable to load book');
      });
  }, [bookId]);

  // Poll fileStatus while scanning in background worker
  useEffect(() => {
    if (!activeId || fileStatus !== 'scanning') return;
    const timer = window.setInterval(() => {
      apiFetch<AdminBookDto>(`/admin/books/${activeId}`)
        .then((b) => {
          setFileStatus(b.fileStatus);
          setFileError(b.fileError);
          if (b.pageCount && !pageCount) setPageCount(String(b.pageCount));
        })
        .catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [activeId, fileStatus, pageCount]);

  // Warn about duplicate ISBN or title+author before saving
  useEffect(() => {
    const trimmedTitle = title.trim();
    const trimmedIsbn = isbn.trim();
    if (!trimmedTitle && !trimmedIsbn) {
      setDuplicateWarnings([]);
      return;
    }

    const timer = window.setTimeout(() => {
      const params = new URLSearchParams();
      if (trimmedIsbn) params.set('isbn', trimmedIsbn);
      if (trimmedTitle) params.set('title', trimmedTitle);
      if (selectedAuthors[0]?.name) params.set('authorName', selectedAuthors[0].name);
      if (activeId) params.set('excludeId', activeId);

      apiFetch<{
        hasDuplicates: boolean;
        warnings: Array<{ type: string; title: string }>;
      }>(`/admin/books/check-duplicate?${params.toString()}`)
        .then((res) => {
          setDuplicateWarnings(
            res.warnings.map((w) =>
              w.type === 'isbn'
                ? `Duplicate ISBN matches existing catalog book "${w.title}".`
                : `Similar title & author already exists: "${w.title}".`,
            ),
          );
        })
        .catch(() => undefined);
    }, 400);

    return () => window.clearTimeout(timer);
  }, [title, isbn, selectedAuthors, activeId]);

  async function handleCreateAuthorOnFly() {
    const name = authorSearch.trim();
    if (!name) return;
    try {
      const created = await apiFetch<{ id: string; name: string }>('/admin/authors', {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
      if (!selectedAuthors.some((a) => a.id === created.id)) {
        setSelectedAuthors((prev) => [...prev, created]);
      }
      if (!authorOptions.some((a) => a.id === created.id)) {
        setAuthorOptions((prev) => [...prev, created]);
      }
      setAuthorSearch('');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to create author');
    }
  }

  async function handleSaveMetadata(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setBannerError(null);
    setBannerSuccess(null);
    setFieldErrors({});

    if (!title.trim()) {
      setFieldErrors({ title: 'Book title is required.' });
      setSaving(false);
      return;
    }

    const payload = {
      title: title.trim(),
      subtitle: subtitle.trim() || undefined,
      description: description.trim() || undefined,
      isbn: isbn.trim() || undefined,
      publisher: publisher.trim() || undefined,
      publishedYear: publishedYear ? Number(publishedYear) : undefined,
      language,
      pageCount: pageCount ? Number(pageCount) : undefined,
      format,
      accessType,
      copiesTotal: Number(copiesTotal) || 1,
      authorIds: selectedAuthors.map((a) => a.id),
      categoryIds: Array.from(selectedCategoryIds),
    };

    try {
      if (!activeId) {
        const created = await apiFetch<AdminBookDto>('/admin/books', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setActiveId(created.id);
        setBannerSuccess('Draft created! You can now upload the cover image and book file below.');
        router.replace(`/admin/books/${created.id}`);
      } else {
        const updated = await apiFetch<AdminBookDto>(`/admin/books/${activeId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setStatus(updated.status);
        setFileStatus(updated.fileStatus);
        setBannerSuccess('Book metadata saved.');
      }
    } catch (err) {
      if (err instanceof ApiClientError && Array.isArray(err.details)) {
        const map: Record<string, string> = {};
        for (const d of err.details) {
          map[d.field] = d.messages.join(', ');
        }
        setFieldErrors(map);
      }
      setBannerError(err instanceof Error ? err.message : 'Unable to save book');
    } finally {
      setSaving(false);
    }
  }

  async function handleCoverUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeId) return;
    setBannerError(null);

    const localPreview = URL.createObjectURL(file);
    setCoverPreviewUrl(localPreview);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const updated = await apiFetch<AdminBookDto>(`/admin/books/${activeId}/cover`, {
        method: 'POST',
        body: formData,
      });
      setCoverUrls(updated.coverUrls);
      setBannerSuccess('Cover uploaded and re-encoded into 200/400/800 WebP thumbnails.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Cover upload failed');
    }
  }

  async function handleBookFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !activeId) return;
    setBannerError(null);
    setFileError(null);

    const ext = file.name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'epub';
    const contentType = ext === 'pdf' ? 'application/pdf' : 'application/epub+zip';

    try {
      setFileStatus('uploading');
      setUploadProgress(5);

      // 1. Request 5-minute presigned PUT URL
      const presigned = await apiFetch<{
        uploadUrl: string;
        uploadToken: string;
      }>(`/admin/books/${activeId}/files/presign`, {
        method: 'POST',
        body: JSON.stringify({
          extension: ext,
          contentType,
          sizeBytes: file.size,
        }),
      });

      // 2. Upload directly to object storage with progress tracking
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', presigned.uploadUrl);
        xhr.setRequestHeader('Content-Type', contentType);
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error(`Storage upload failed (${xhr.status})`));
        };
        xhr.onerror = () => reject(new Error('Network error uploading to object storage'));
        xhr.send(file);
      });

      // 3. Confirm upload to queue ClamAV + magic-byte + structure inspection
      setFileStatus('scanning');
      const confirmed = await apiFetch<{ status: AdminBookDto['fileStatus']; error?: string }>(
        `/admin/books/${activeId}/files/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({ uploadToken: presigned.uploadToken }),
        },
      );
      setFileStatus(confirmed.status);
      if (confirmed.error) setFileError(confirmed.error);
    } catch (err) {
      setFileStatus('failed');
      setFileError(err instanceof Error ? err.message : 'File upload failed');
    }
  }

  async function handlePublishToggle() {
    if (!activeId) return;
    setBannerError(null);
    try {
      const action = status === 'published' ? 'unpublish' : 'publish';
      const updated = await apiFetch<AdminBookDto>(`/admin/books/${activeId}/${action}`, {
        method: 'POST',
      });
      setStatus(updated.status);
      setBannerSuccess(
        updated.status === 'published'
          ? 'Book is now published in the public catalog.'
          : 'Book moved back to draft.',
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Could not change publication status');
    }
  }

  const canPublish =
    Boolean(activeId) &&
    fileStatus === 'ready' &&
    Boolean(title.trim()) &&
    selectedAuthors.length > 0 &&
    selectedCategoryIds.size > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/admin/books"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Books
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            {activeId ? 'Edit Book' : 'Create New Book'}
          </h1>
        </div>

        {activeId && (
          <div className="flex items-center gap-3">
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${
                status === 'published'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {status}
            </span>
            <button
              type="button"
              disabled={status === 'draft' && !canPublish}
              onClick={handlePublishToggle}
              className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {status === 'published' ? 'Unpublish to Draft' : 'Publish Book'}
            </button>
          </div>
        )}
      </div>

      {activeId && status === 'draft' && !canPublish && (
        <p className="rounded-xl border border-slate-200 bg-slate-100 px-4 py-2.5 text-xs text-slate-700">
          Publishing requires: a saved title, at least one author, at least one category, and a verified{' '}
          <strong>ready</strong> book file.
        </p>
      )}

      {duplicateWarnings.length > 0 && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            Potential Duplicate Detected
          </div>
          <ul className="mt-1 list-inside list-disc text-xs">
            {duplicateWarnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {bannerError && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          Error: {bannerError}
        </div>
      )}

      {bannerSuccess && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          {bannerSuccess}
        </div>
      )}

      {/* Metadata Form */}
      <form onSubmit={handleSaveMetadata} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="book-title" className="block text-sm font-semibold text-slate-700">
              Title *
            </label>
            <input
              id="book-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
            {fieldErrors.title && (
              <p className="mt-1 text-xs font-medium text-red-700">{fieldErrors.title}</p>
            )}
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="book-subtitle" className="block text-sm font-semibold text-slate-700">
              Subtitle
            </label>
            <input
              id="book-subtitle"
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="book-isbn" className="block text-sm font-semibold text-slate-700">
              ISBN (hyphens stripped automatically)
            </label>
            <input
              id="book-isbn"
              type="text"
              value={isbn}
              onChange={(e) => setIsbn(e.target.value)}
              placeholder="978-0-14-143951-8"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="book-publisher" className="block text-sm font-semibold text-slate-700">
              Publisher
            </label>
            <input
              id="book-publisher"
              type="text"
              value={publisher}
              onChange={(e) => setPublisher(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="book-year" className="block text-sm font-semibold text-slate-700">
              Published Year
            </label>
            <input
              id="book-year"
              type="number"
              min={0}
              max={2100}
              value={publishedYear}
              onChange={(e) => setPublishedYear(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="book-pages" className="block text-sm font-semibold text-slate-700">
              Page Count
            </label>
            <input
              id="book-pages"
              type="number"
              min={1}
              value={pageCount}
              onChange={(e) => setPageCount(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="book-lang" className="block text-sm font-semibold text-slate-700">
              Language Code
            </label>
            <input
              id="book-lang"
              type="text"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="book-access" className="block text-sm font-semibold text-slate-700">
              Reader Access Policy
            </label>
            <select
              id="book-access"
              value={accessType}
              onChange={(e) => setAccessType(e.target.value as 'open' | 'borrow' | 'download')}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            >
              <option value="open">Open — Read in Browser</option>
              <option value="download">Download — Read + File Download</option>
              <option value="borrow">Borrow — Copy-Limited Loan</option>
            </select>
          </div>

          {accessType === 'borrow' && (
            <div>
              <label htmlFor="book-copies" className="block text-sm font-semibold text-slate-700">
                Total Lendable Copies
              </label>
              <input
                id="book-copies"
                type="number"
                min={1}
                value={copiesTotal}
                onChange={(e) => setCopiesTotal(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
              />
            </div>
          )}

          <div className="sm:col-span-2">
            <label htmlFor="book-desc" className="block text-sm font-semibold text-slate-700">
              Description
            </label>
            <textarea
              id="book-desc"
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
            />
          </div>
        </div>

        {/* Author Picker with Create on the Fly */}
        <div>
          <span className="block text-sm font-semibold text-slate-700">Authors *</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {selectedAuthors.map((a) => (
              <span
                key={a.id}
                className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-900"
              >
                {a.name}
                <button
                  type="button"
                  onClick={() =>
                    setSelectedAuthors((prev) => prev.filter((item) => item.id !== a.id))
                  }
                  aria-label={`Remove author ${a.name}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>

          <div className="mt-2 flex flex-wrap gap-2">
            <select
              aria-label="Pick existing author"
              value=""
              onChange={(e) => {
                const found = authorOptions.find((a) => a.id === e.target.value);
                if (found && !selectedAuthors.some((s) => s.id === found.id)) {
                  setSelectedAuthors((prev) => [...prev, found]);
                }
              }}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">+ Select existing author...</option>
              {authorOptions.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <div className="flex gap-1.5">
              <input
                type="text"
                value={authorSearch}
                onChange={(e) => setAuthorSearch(e.target.value)}
                placeholder="Or type new author name..."
                aria-label="New author name"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={handleCreateAuthorOnFly}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Author
              </button>
            </div>
          </div>
        </div>

        {/* Multi-Category Picker */}
        <div>
          <span className="block text-sm font-semibold text-slate-700">Categories *</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {allCategories.map((cat) => {
              const checked = selectedCategoryIds.has(cat.id);
              return (
                <label
                  key={cat.id}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                    checked
                      ? 'border-blue-800 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => {
                      const next = new Set(selectedCategoryIds);
                      if (e.target.checked) next.add(cat.id);
                      else next.delete(cat.id);
                      setSelectedCategoryIds(next);
                    }}
                  />
                  {cat.name}
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-blue-900 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {saving ? 'Saving...' : activeId ? 'Save Metadata' : 'Create Draft & Continue'}
          </button>
        </div>
      </form>

      {/* Cover & File Uploaders (unlocked once book ID exists) */}
      {activeId && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Cover Uploader with Crop Preview */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-bold text-slate-900">Cover Artwork</h2>
            <p className="mt-1 text-xs text-slate-500">
              JPG, PNG, or WebP up to 5 MB. Automatically stripped of EXIF metadata and resized to 200/400/800 WebP.
            </p>

            <div className="mt-4 flex items-center gap-5">
              <div className="aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                {coverPreviewUrl || coverUrls?.md ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={coverPreviewUrl || coverUrls?.md}
                    alt="Cover crop preview (2:3 aspect)"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    2:3 Crop
                  </div>
                )}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-100">
                <ImagePlus className="h-4 w-4" />
                Choose Cover Image
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleCoverUpload}
                  className="sr-only"
                />
              </label>
            </div>
          </section>

          {/* Private Book File Presigned Uploader */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-bold text-slate-900">Private Book File (EPUB / PDF)</h2>
            <p className="mt-1 text-xs text-slate-500">
              Direct presigned upload to private storage, followed by magic-byte inspection, ClamAV scan, and SHA-256 verification.
            </p>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Processing Status:</span>
                <span className="inline-flex items-center gap-1.5 uppercase">
                  {(fileStatus === 'uploading' || fileStatus === 'scanning') && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
                  )}
                  {fileStatus === 'ready' && (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  )}
                  {fileStatus}
                </span>
              </div>

              {fileStatus === 'uploading' && (
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full bg-blue-800 transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              )}

              {fileError && (
                <p className="mt-2 text-xs font-medium text-red-700">{fileError}</p>
              )}
            </div>

            <div className="mt-4">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-blue-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800">
                <UploadCloud className="h-4 w-4" />
                Upload EPUB or PDF
                <input
                  type="file"
                  accept=".epub,.pdf,application/epub+zip,application/pdf"
                  onChange={handleBookFileUpload}
                  className="sr-only"
                />
              </label>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
