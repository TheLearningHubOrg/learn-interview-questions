import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getAllTracks, getTrackBySlug, LEGACY_SLUG_MAP } from '@/lib/tracks';
import { SITE_URL, withBasePath } from '@/lib/site-config';
import { TrackRedirect } from './TrackRedirect';

interface TrackPageProps {
  params: Promise<{
    slug: string;
  }>;
}

export const dynamicParams = false;

export async function generateStaticParams() {
  const tracks = await getAllTracks();
  return [
    ...tracks.map((t) => ({ slug: t.slug })),
    ...Object.keys(LEGACY_SLUG_MAP).map((slug) => ({ slug })),
  ];
}

export async function generateMetadata({ params }: TrackPageProps): Promise<Metadata> {
  const { slug } = await params;
  const track = await getTrackBySlug(slug);
  if (!track) return { title: 'Track Not Found' };
  return {
    title: track.title,
    alternates: {
      canonical: `${SITE_URL}/sections/${track.slug}/1`,
    },
  };
}

export default async function TrackPage({ params }: TrackPageProps) {
  const { slug } = await params;
  const track = await getTrackBySlug(slug);
  if (!track) {
    notFound();
  }

  const targetPath = `/sections/${track.slug}/1`;
  const refreshUrl = withBasePath(`${targetPath}/`);

  return (
    <>
      <meta httpEquiv="refresh" content={`0;url=${refreshUrl}`} />
      <TrackRedirect targetPath={targetPath} trackTitle={track.title} />
    </>
  );
}
