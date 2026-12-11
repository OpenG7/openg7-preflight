import { Component, effect, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import type { QualityReport } from '../../../../../../packages/contracts/src/quality';

@Component({selector: 'app-quality', standalone: true, imports: [FormsModule, DecimalPipe], templateUrl: './quality.component.html'})
export class QualityComponent {
  readonly api = inject(ApiService);
  readonly report = signal<QualityReport | null>(null); readonly loading = signal(false); readonly error = signal('');
  readonly criteria = [{key:'accuracy',label:'Exactitude'},{key:'relevance',label:'Pertinence'},{key:'writing',label:'Rédaction'},{key:'usefulness',label:'Utilité'},{key:'satisfaction',label:'Satisfaction'}] as const;
  readonly issues = [{key:'invented_facts',label:'Faits inventés'},{key:'missing_information',label:'Informations manquantes'},{key:'tone',label:'Ton'},{key:'clarity',label:'Clarté'},{key:'format',label:'Format'},{key:'other',label:'Autre'}] as const;
  since = this.localDate(-30); until = this.localDate(1); application = ''; model = '';
  private request = 0;
  constructor() { effect(() => { this.api.revision(); void this.load(); }); }
  private localDate(offset: number): string {
    const date = new Date(); date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }
  async load(): Promise<void> {
    const request = ++this.request; this.loading.set(true); this.error.set('');
    try {
      const report = await this.api.get<QualityReport>('/quality/report', {
        since: new Date(`${this.since}T00:00:00`).toISOString(), until: new Date(`${this.until}T00:00:00`).toISOString(),
        application: this.application, model: this.model.trim(),
      });
      if (request === this.request) this.report.set(report);
    } catch (error) { if (request === this.request) { this.report.set(null); this.error.set(this.api.message(error)); } }
    finally { if (request === this.request) this.loading.set(false); }
  }
}
