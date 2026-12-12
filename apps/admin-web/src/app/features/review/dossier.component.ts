import { Component, computed, effect, inject, input, signal } from '@angular/core';
import type {} from '@angular/localize';
import { ApiService } from '../../core/api.service';
import { Detail, Mission, Proposal, json, label } from '../../core/models';
import { IconComponent } from '../../core/icon.component';

export function dossierTitle(item: Proposal | Mission): string {
  if (typeof item['title'] === 'string' && item['title']) return item['title'];
  const input = 'input' in item && item.input && typeof item.input === 'object' ? item.input as Record<string, unknown> : undefined;
  const title = input?.['title'] || input?.['topic'];
  if (typeof title === 'string' && title.trim()) return title;
  const workflow = 'workflow' in item && item['workflow'] && typeof item['workflow'] === 'object' ? item['workflow'] as {type?: string} : undefined;
  if (workflow?.type === 'editorial-brief-preparation-v1') return $localize`Préparation d’un brief éditorial`;
  if (workflow?.type === 'sponsorship-preparation-v1') return $localize`Préparation d’une commandite`;
  return $localize`Préparation · ${item.source?.subjectType || item.source?.application || 'dossier'}`;
}
const names: Record<string,string> = {completeness:$localize`Complétude du dossier`, 'preparation-policy':$localize`Politique de préparation`, 'output-check':$localize`Vérification du résultat`, draft:$localize`Analyse IA`};
@Component({selector:'app-dossier', standalone:true, imports:[IconComponent], templateUrl:'./dossier.component.html'})
export class DossierComponent {
  readonly item = input.required<Proposal | Mission>();
  readonly evidence = input<Detail | null | undefined>(undefined);
  readonly sourceIcon = computed(() => this.item().source?.application === 'openg7-social' ? 'social' : this.item().source?.application === 'funding-platform' ? 'funding' : 'folder');
  readonly api = inject(ApiService);
  readonly detail = signal<Detail | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly copied = signal(false);
  readonly copyError = signal(false);
  readonly json = json; readonly label = label;
  readonly title = computed(() => dossierTitle(this.detail()?.mission ?? this.item()));
  readonly draft = computed(() => this.detail()?.results.find(r => r.kind === 'draft' && !r.obsolete)?.output as Record<string,unknown> | undefined);
  readonly proposal = computed(() => this.item().missionId ? this.detail()?.proposals.find(p => p.id === this.item().id) ?? this.item() as Proposal : this.detail()?.proposals.find(p => p.status === 'prepared') ?? null);
  readonly checks = computed(() => this.proposal()?.['checks'] !== undefined ? this.records(this.proposal()?.['checks']) : (this.detail()?.results ?? []).filter(r => !r.obsolete && ['completeness','preparation-policy','output-check'].includes(r.kind || '')).map(r => ({kind:r.kind, resultId:r.id, passed:r.output && typeof r.output === 'object' ? (r.output as Record<string,unknown>)['passed'] : undefined})));
  readonly passed = computed(() => this.checks().filter(c => c['passed'] === true).length);
  readonly anomalies = computed(() => this.strings(this.proposal()?.anomalies));
  readonly conditions = computed(() => this.strings(this.proposal()?.['blockingConditions']));
  readonly provenance = computed(() => this.proposal()?.['provenance'] as Record<string,unknown> | undefined ?? this.detail()?.results.find(r => r.kind === 'draft' && !r.obsolete)?.provenance);
  readonly summary = computed(() => this.strings(this.proposal()?.['explanations']).join(' ') || this.proposal()?.explanation || 'Consultez les étapes documentées de cette préparation.');
  readonly steps = computed(() => [
    {title:$localize`Mission reçue`, state:this.detail() ? 'succeeded' : 'unknown'},
    {title:$localize`Analyse IA`, state:this.taskState(['draft'])},
    {title:$localize`Contrôles`, state:this.taskState(['completeness','preparation-policy','output-check'])},
    {title:$localize`Exceptions`, state:this.anomalies().length ? 'attention' : Array.isArray(this.proposal()?.anomalies) ? 'succeeded' : 'unknown'},
    {title:$localize`Revue humaine`, state:'external'},
  ]);
  private request = 0;
  constructor() { effect(() => { this.api.revision(); const item = this.item(); const evidence = this.evidence(); if (evidence !== undefined) { ++this.request; this.detail.set(evidence); this.loading.set(false); this.error.set(''); } else void this.load(item); }); }
  async load(item = this.item()): Promise<void> {
    const request = ++this.request; this.detail.set(null); this.loading.set(true); this.error.set(''); this.copied.set(false);
    try { const detail = await this.api.get<Detail>(`/missions/${encodeURIComponent(item.missionId || item.id)}`); if(request === this.request) this.detail.set(detail); }
    catch(error) { if(request === this.request) this.error.set(this.api.message(error)); }
    finally { if(request === this.request) this.loading.set(false); }
  }
  records(value: unknown): Record<string,unknown>[] { return Array.isArray(value) ? value.filter((v): v is Record<string,unknown> => !!v && typeof v === 'object') : []; }
  strings(value: unknown): string[] { return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []; }
  checkName(value: unknown): string { return names[String(value)] || String(value || 'Contrôle'); }
  taskState(kinds: string[]): string {
    const tasks = this.detail()?.tasks.filter(t => kinds.includes(t.kind || '')) ?? [];
    if(tasks.some(t => ['failed','quarantined'].includes(t.status))) return 'failed';
    if(tasks.some(t => ['waiting_input','waiting_dependency'].includes(t.status))) return 'attention';
    if(tasks.some(t => t.status === 'running')) return 'running';
    if(tasks.length === kinds.length && tasks.every(t => t.status === 'succeeded')) return 'succeeded';
    return tasks.length ? 'pending' : 'unknown';
  }
  stateLabel(state: string): string { return ({unknown:'Non documentée',external:'Dans l’application source',attention:'Attention requise',pending:'Non commencée'} as Record<string,string>)[state] || label(state); }
  async copy(): Promise<void> { try { await navigator.clipboard.writeText(json({item:this.item(),detail:this.detail()})); this.copied.set(true); this.copyError.set(false); } catch { this.copyError.set(true); } }
}
