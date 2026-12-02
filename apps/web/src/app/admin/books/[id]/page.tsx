'use client';

import { useParams } from 'next/navigation';
import { BookEditorForm } from '../../../../components/admin/BookEditorForm';

export default function AdminEditBookPage() {
  const params = useParams<{ id: string }>();
  return <BookEditorForm bookId={params?.id} />;
}
