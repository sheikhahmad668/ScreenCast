'use client';
import { useQuery } from '@tanstack/react-query';
import { Film } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/utils';
import { Badge, Card, Empty, PageHeader, Skeleton } from '@/components/ui';

export default function VideosPage() {
  const q = useQuery({ queryKey: ['videos'], queryFn: () => api('/videos?pageSize=100') });
  return (
    <>
      <PageHeader title="Video Sources" description="Validated links used in broadcasts. Only metadata is stored; video files are never downloaded or re-hosted." />
      {q.isLoading ? <Skeleton className="h-48" /> : !q.data?.items.length ? <Card><Empty icon={<Film className="size-8" />} title="No video sources yet">They are added automatically when you create a broadcast.</Empty></Card> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.items.map((v: any) => (
            <Card key={v.id} className="p-3">
              {v.thumbnailUrl && <img src={v.thumbnailUrl} alt="" className="mb-3 aspect-video w-full rounded-lg object-cover" loading="lazy" />}
              <p className="line-clamp-2 font-medium">{v.title ?? v.canonicalUrl}</p>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone="blue">{v.provider}</Badge>{v.authorName}{v.isLive && <Badge tone="red">Live</Badge>}</p>
              <p className="mt-2 text-xs text-muted">Validated {fmtDate(v.validatedAt)}</p>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
