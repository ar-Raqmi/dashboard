import { Icon } from '@/components/Icon';
import { timeZone } from '@/lib/timezone';
import { useNow } from '@/lib/useNow';
import { EventList } from '@/features/calendar/EventList';
import { useWidgetVisible } from '@/features/overview/OverviewPage';
import { hijriLabel, PrayerTimes } from '@/features/spiritual/PrayerTimes';
import { Verse } from '@/features/spiritual/Verse';
import { useStore, type EventView } from '@/store';
import type { Page } from './pages';

interface ContextRailProps {
  page: Page;
  onOpenEvent: (event: EventView) => void;
  onOpenCalendar: () => void;
}

export function ContextRail({ page, onOpenEvent, onOpenCalendar }: ContextRailProps) {
  const widgetVisible = useWidgetVisible();
  const prayer = useStore(s => s.prayer);
  const settings = useStore(s => s.settings);
  const now = useNow(30_000);
  const hijri = hijriLabel(prayer, settings, now);

  return <aside className="context-rail" aria-label="Daily context">
    <div className="rail-date"><span><Icon name="sun" size={15}/>A {timeZone.format(now, { weekday: 'long' })} in {timeZone.format(now, { month: 'long' })}</span>{hijri && <small title={`Calendar: ${prayer?.hijri?.source}`}>{hijri}</small>}</div>
    {page !== 'Spiritual' && widgetVisible('prayerTimes') && <PrayerTimes/>}
    {widgetVisible('calendar') && <EventList onEvent={onOpenEvent} onCalendar={onOpenCalendar}/>}
    {page !== 'Spiritual' && page !== 'Overview' && widgetVisible('verse') && <Verse/>}
    <div className="rail-bottom-note"><span className="tiny-dot"/>A little progress, every day.</div>
  </aside>;
}
