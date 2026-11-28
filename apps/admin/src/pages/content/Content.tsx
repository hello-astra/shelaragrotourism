import { useSearchParams } from 'react-router';
import { PageHeader, Tabs } from '@/components/ui';
import { EnquiriesInbox, FeedbackInbox } from './Inbox';
import MediaLibrary from './MediaLibrary';
import Posts from './Posts';
import SiteEditor from './SiteEditor';
import { Faqs, Testimonials } from './SortableLists';

type Tab = 'site' | 'blog' | 'testimonials' | 'faqs' | 'feedback' | 'enquiries' | 'media';

export default function Content() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) ?? 'site';
  return (
    <div>
      <PageHeader title="Website content" description="Everything guests see on the website. Site content is edited as a draft and published when ready." />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={[
          { value: 'site', label: 'Site & home page' },
          { value: 'blog', label: 'Blog' },
          { value: 'testimonials', label: 'Testimonials' },
          { value: 'faqs', label: 'FAQs' },
          { value: 'feedback', label: 'Feedback' },
          { value: 'enquiries', label: 'Enquiries' },
          { value: 'media', label: 'Media' },
        ]}
      />
      {tab === 'site' ? <SiteEditor /> : null}
      {tab === 'blog' ? <Posts /> : null}
      {tab === 'testimonials' ? <Testimonials /> : null}
      {tab === 'faqs' ? <Faqs /> : null}
      {tab === 'feedback' ? <FeedbackInbox /> : null}
      {tab === 'enquiries' ? <EnquiriesInbox /> : null}
      {tab === 'media' ? <MediaLibrary /> : null}
    </div>
  );
}
