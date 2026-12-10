import type { Metadata } from 'next';
import { GuideEditor } from '@/components/guide-editor';
import { loadGuide } from '@/lib/guide';

export const metadata: Metadata = { title: 'Labeling guide' };

export default async function GuidePage() {
  const guide = await loadGuide();
  return <GuideEditor initial={guide} />;
}
