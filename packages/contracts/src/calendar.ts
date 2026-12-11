import { z } from 'zod';
export const calendarContextSchema = z.object({
  items: z.array(z.object({
    id: z.string().uuid(),
    options: z.array(z.object({ id:z.string().min(1).max(80), startsAt:z.iso.datetime(), feedId:z.enum(['openg7:facebook','openg7:linkedin','openg20:facebook','openg20:linkedin']), timezone:z.string().min(1).max(64) }).strict()).min(1).max(4)
  }).strict()).min(1).max(20)
}).strict();
export const calendarSelectionSchema = z.object({
  selections:z.array(z.object({itemId:z.string().uuid(),optionId:z.string().min(1).max(80),reason:z.string().min(1).max(500)}).strict()).min(1).max(20)
}).strict();
