import { Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { Detail, Proposal, Result } from '../../core/models';
import type { QualityEvaluation, QualityEvaluationInput } from '../../../../../../packages/contracts/src/quality';

@Component({selector: 'app-quality-evaluation', standalone: true, imports: [FormsModule], templateUrl: './quality-evaluation.component.html'})
export class QualityEvaluationComponent {
  readonly proposal = input.required<Proposal>();
  readonly api = inject(ApiService);
  readonly opened = signal(false); readonly loading = signal(false); readonly busy = signal(false);
  readonly saved = signal<QualityEvaluation | null>(null); readonly draft = signal<Result | null>(null);
  readonly error = signal('');
  readonly criteria = [
    {key: 'accuracy', label: 'Exactitude des faits'}, {key: 'relevance', label: 'Pertinence'},
    {key: 'writing', label: 'Qualité rédactionnelle'}, {key: 'usefulness', label: 'Utilité'},
    {key: 'satisfaction', label: 'Satisfaction globale'},
  ] as const;
  readonly issueOptions = [
    {key: 'invented_facts', label: 'Faits inventés'}, {key: 'missing_information', label: 'Informations manquantes'},
    {key: 'tone', label: 'Ton inadapté'}, {key: 'clarity', label: 'Manque de clarté'},
    {key: 'format', label: 'Format inadapté'}, {key: 'other', label: 'Autre problème'},
  ] as const;
  ratings: Record<typeof this.criteria[number]['key'], number | null> = {accuracy: null, relevance: null, writing: null, usefulness: null, satisfaction: null};
  issues: QualityEvaluationInput['issues'] = [];
  outcome: QualityEvaluationInput['outcome'] | '' = '';
  comment = '';
  pending: QualityEvaluationInput | null = null;
  outcomeLabel(value: QualityEvaluationInput['outcome']): string {
    return {as_is:'Utilisable tel quel',minor_edits:'Retouches mineures',major_rewrite:'Réécriture importante',unusable:'Inutilisable'}[value];
  }
  text(key: string): string { return String((this.draft()?.output as Record<string, unknown> | undefined)?.[key] ?? ''); }
  warnings(): string[] { return ((this.draft()?.output as {warnings?: string[]} | undefined)?.warnings ?? []); }
  async open(): Promise<void> {
    this.opened.set(true); this.loading.set(true); this.error.set('');
    try {
      const proposal = this.proposal();
      const [feedback, detail] = await Promise.all([
        this.api.get<{evaluation: QualityEvaluation | null}>(`/proposals/${proposal.id}/quality`),
        this.api.get<Detail>(`/missions/${encodeURIComponent(proposal.missionId)}`),
      ]);
      this.saved.set(feedback.evaluation);
      this.draft.set(detail.results.find(result => result.id === proposal['draftResultId']) ?? null);
      if (!this.draft()) throw new Error('Le brouillon associé est indisponible. Actualisez la liste.');
    } catch (error) { this.error.set(this.api.message(error)); }
    finally { this.loading.set(false); }
  }
  toggleIssue(key: QualityEvaluationInput['issues'][number]): void {
    this.issues = this.issues.includes(key) ? this.issues.filter(value => value !== key) : [...this.issues, key];
  }
  async save(): Promise<void> {
    if (this.busy() || this.saved() || !this.draft()) return;
    if (!this.pending) {
      if (!this.outcome || Object.values(this.ratings).some(value => value === null)) { this.error.set('Renseignez les cinq notes et le niveau de retouches.'); return; }
      const proposal = this.proposal();
      this.pending = {schemaVersion: '1.0', requestId: crypto.randomUUID(), proposalVersion: Number(proposal['version']),
        sourceVersion: proposal.source!.version, ratings: {...this.ratings} as QualityEvaluationInput['ratings'],
        outcome: this.outcome, issues: [...this.issues], comment: this.comment};
    }
    this.busy.set(true); this.error.set('');
    try {
      const result = await this.api.post<{evaluation: QualityEvaluation}>(`/proposals/${this.proposal().id}/quality`, this.pending);
      this.saved.set(result.evaluation); this.api.refresh();
    } catch (error) { this.error.set(this.api.message(error)); }
    finally { this.busy.set(false); }
  }
}
