import { Component, computed, input } from '@angular/core';

const paths: Record<string, string> = {
  tools: 'm14 6 4-4 4 4-4 4M3 21l10-10M3 3l6 6m-6-6 4 1 1 3m9 10 4 4m-6-4 2-2 4 4-2 2z',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  folder: 'M9 5H3v16h18V7H11zM7 11h10M7 15h7',
  batch: 'M7 3h14v14M3 7h14v14H3zM7 12h6M7 16h6',
  star: 'm12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1z',
  gear: 'm9 3 1-2h4l1 2 3 1 2 1 2 4-1 2v3l1 2-2 4-3 1-2 2h-4l-2-2-3-1-2-4 1-2v-3L1 9l2-4 3-1zM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  modules: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  shield: 'm12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6',
  social: 'm3 9 14-5v16L3 15zM3 9v6M6 16l2 5h4l-2-4M21 8l2-2M21 12h3M21 16l2 2',
  funding: 'M20 5c0 2-16 2-16 0s16-2 16 0v14c0 3-16 3-16 0V5M4 10c0 3 16 3 16 0M4 15c0 3 16 3 16 0',
  check: 'm5 12 4 4L19 6M22 12a10 10 0 1 1-5-9',
  warning: 'm12 3 10 18H2zM12 9v5M12 17v1',
  radar: 'M22 12a10 10 0 1 1-10-10M18 12a6 6 0 1 1-6-6M12 12 22 2M12 1v3M1 12h3M12 20v3M20 12h3',
};
@Component({
  selector: 'app-icon', standalone: true,
  host: { 'aria-hidden': 'true' },
  template: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path [attr.d]="path()"/></svg>',
  styles: [':host{display:inline-flex;width:1.8rem;height:1.8rem;flex:none}svg{width:100%;height:100%;overflow:visible}'],
})
export class IconComponent {
  readonly name = input('folder');
  readonly path = computed(() => paths[this.name()] ?? paths['folder']);
}
