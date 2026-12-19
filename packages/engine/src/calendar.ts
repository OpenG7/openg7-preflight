import { calendarContextSchema, calendarSelectionSchema } from '../../contracts/src/calendar.js';
import { AiProviderError } from '../../ai/src/index.js';

/** Select the first permitted instant per feed from Funding's immutable snapshot.
 * Never consult the task clock: a retry must make the same selection. */
export function calendarProviderData(raw: unknown) {
  const context = calendarContextSchema.parse(raw);
  const items = context.items.map(({id, options, cadence}) => {
    if (!cadence) return {id, options};
    const earliest = Math.max(
      Date.parse(cadence.notBefore),
      cadence.lastPublishedAt === null ? 0 : Date.parse(cadence.lastPublishedAt) + cadence.intervalMinutes * 60_000
    );
    const next = options.filter(o => Date.parse(o.startsAt) >= earliest)
      .sort((a,b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
    if (!next || options.some(o => o.feedId !== next.feedId))
      throw new AiProviderError('calendar_no_available_slot');
    return {id, options: [next]};
  });
  return { calendarContext: { items } };
}

export function checkCalendarSelection(data: ReturnType<typeof calendarProviderData>, body: string) {
  try {
    const { selections } = calendarSelectionSchema.parse(JSON.parse(body));
    const items = data.calendarContext.items;
    if (selections.length === items.length && new Set(selections.map(s => s.itemId)).size === items.length &&
        items.every(item => selections.some(s => s.itemId === item.id && item.options.some(o => o.id === s.optionId))))
      return;
  } catch {
    // Never propagate provider text.
  }
  throw new AiProviderError('provider_output_invalid');
}
